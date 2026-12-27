/**
 * Run an auction draft to the end without waiting on its clocks: lot by lot, through the engine.
 * PURE orchestration: every read and every write is an injected dependency, so the rules that apply
 * are the engine's own (`nominatePlayer`, `placeBid`, `resolveAuctionWin`): minimum raise, the $1
 * reserve for every other open spot, roster limits, keepers already on the roster, and the draft's
 * player pool (a rookie draft's rookies-only rule included). No model call, no randomness.
 *
 * Used where an auction must finish and nobody is there to run it: a dynasty rookie auction still open
 * when week 1 arrives (lib/redraft/offseason/finishRookieDraftAtKickoff.ts). For each lot:
 *
 *   1. NOMINATE. The team on the clock names a player: its own draft queue first, else the Chimmy
 *      nomination rule (./chimmyAuctionBidding.ts `chooseChimmyNomination`) as that team's manager
 *      identity: the identity Chimmy plays it as, or a neutral one for a team a person runs. A team with
 *      no open spot (or not $1 to spend) cannot win its own lot, so it names a player the neediest team
 *      that can still buy has room for, and the lot is not wasted.
 *   2. BID. Every team answers by the pure Chimmy bid rule (`planChimmyBidRound`) as its identity, in
 *      repeated rounds until nobody raises (./chimmyBidSettle.ts), so the team that values the player
 *      most wins it at about one raise over the runner-up.
 *   3. CLOSE. The lot is closed at once (`force`) to the high bid. Nobody bid: the nominator's own
 *      opening $1 bid wins it, the engine's existing rule, which is how the last empty spots fill.
 *
 * The engine completes the draft itself when the last spot sells. Work is bounded by `deadlineAt`; a
 * run that does not finish returns where it stopped and the next run carries on from the room's state.
 */
import { marketPrices } from '@/lib/draft-helper/auctionAdvice'
import type { AuctionNomination, SlotOrderEntry } from '@/lib/live-draft-engine/types'
import {
  chooseChimmyNomination,
  marketTier,
  maxLegalBid,
  planChimmyBidRound,
  teamRoomFor,
  type AuctionRosterSlot,
  type ChimmyAuctionProfile,
  type ChimmyAuctionTeam,
} from './chimmyAuctionBidding'
import { settleChimmyBidding } from './chimmyBidSettle'
import { auctionMarketOrder, auctionPlayersToOffer, auctionSideOf, auctionSideRoom, auctionSidesToNominate, type AuctionSeatSides, type AuctionSide } from './auctionSeatSides'

export type AutoCompleteRoom = {
  status: string
  rounds: number
  slotOrder: readonly SlotOrderEntry[]
  /** The team whose turn it is to nominate; null when the order cannot be read. */
  nominatorRosterId: string | null
  /** Identifies the turn (e.g. nomination index), for the bid loop's lot key. */
  turn: number
  lot: AuctionNomination | null
  currentBid: number
  currentBidderRosterId: string | null
  /** Epoch ms; null when the lot has no running clock. */
  timerEndAt: number | null
  budgets: Readonly<Record<string, number>>
  picks: ReadonlyArray<{ rosterId: string; playerName: string; position: string; assetType?: string | null }>
  /** Roster spots each team's auction keepers fill, and their positions. */
  keeperSpots: Readonly<Record<string, number>>
  keeperPositions: Readonly<Record<string, readonly string[]>>
  minBid: number
  minIncrement: number
}

export type AuctionAutoCompleteDeps = {
  readRoom: () => Promise<AutoCompleteRoom | null>
  /** The league's draftable roster seats; null when the roster template cannot be read. */
  slots: readonly AuctionRosterSlot[] | null
  /** A Devy or C2C startup: each team's pro spots and college seats, and the roster seats of each side. */
  sides?: (AuctionSeatSides & { slots: Record<AuctionSide, readonly AuctionRosterSlot[]> }) | null
  /** The draft's player pool in market (ADP) order. Drafted players are removed here. */
  marketPool: () => Promise<readonly AuctionNomination[]>
  /** The same availability and pool checks a nomination passes (rostered, rookies-only, ...). */
  eligible: (player: AuctionNomination) => boolean
  /** The league's position limits, for a team already holding `held`. Absent: none set. */
  withinLimits?: (held: readonly string[], position: string) => boolean
  /** The team's saved draft queue, in its order. */
  queueFor: (rosterId: string) => Promise<readonly AuctionNomination[]>
  /** The identity the team plays as: its Chimmy identity, or a neutral one. */
  profileFor: (rosterId: string) => ChimmyAuctionProfile
  nominate: (player: AuctionNomination, rosterId: string) => Promise<{ success: boolean; error?: string }>
  bid: (rosterId: string, amount: number) => Promise<{ success: boolean; error?: string }>
  /** Close the open lot now, to the high bid. */
  close: () => Promise<{ success: boolean; sold?: boolean; winnerRosterId?: string; amount?: number; error?: string }>
  now: () => number
}

export type AuctionAutoCompleteStop =
  | 'completed'
  | 'time_budget'
  | 'no_session'
  | 'not_running'
  | 'no_roster_slots'
  | 'no_players'
  | 'no_buyer'
  | 'rosters_full'
  | 'nominate_refused'
  | 'close_refused'
  | 'no_sale'

export type AuctionAutoCompleteResult = {
  completed: boolean
  /** Lots closed this run, and how many of them sold. */
  lots: number
  sold: number
  /** Roster spots filled (picks + keepers) and the total, after this run. */
  filled: number
  total: number
  stopped: AuctionAutoCompleteStop
  detail?: string
}

/** How far down the market a nomination looks. */
const NOMINATION_LOOKAHEAD = 80
/** Consecutive refused nominations before the run gives up for now. */
const MAX_REFUSED_NOMINATIONS = 8

const norm = (s: string) => s.trim().toLowerCase()

function uniqueRosterIds(room: AutoCompleteRoom): string[] {
  return [...new Set(room.slotOrder.map((e) => e.rosterId))]
}

function openSpots(room: AutoCompleteRoom, rosterId: string): number {
  const picks = room.picks.filter((p) => p.rosterId === rosterId && p.playerName.trim()).length
  return Math.max(0, room.rounds - picks - (room.keeperSpots[rosterId] ?? 0))
}

/** `side`: only the players the team already has there, in a Devy or C2C startup. */
function teamOf(
  room: AutoCompleteRoom,
  rosterId: string,
  profile: ChimmyAuctionProfile,
  withinLimits: AuctionAutoCompleteDeps['withinLimits'],
  side: AuctionSide | null,
): ChimmyAuctionTeam {
  const ownPositions = [
    ...room.picks.filter((p) => p.rosterId === rosterId && p.playerName.trim() && (!side || auctionSideOf(p) === side)).map((p) => p.position),
    ...(side === 'college' ? [] : room.keeperPositions[rosterId] ?? []),
  ]
  return {
    rosterId,
    budget: Number(room.budgets[rosterId] ?? 0),
    openSpots: openSpots(room, rosterId),
    ownPositions,
    ...(withinLimits ? { withinLimits: (position: string) => withinLimits(ownPositions, position) } : {}),
    profile,
    enabled: true,
  }
}

function filledAndTotal(room: AutoCompleteRoom): { filled: number; total: number } {
  const ids = uniqueRosterIds(room)
  const total = ids.length * room.rounds
  const filled = ids.reduce((n, id) => n + (room.rounds - openSpots(room, id)), 0)
  return { filled, total }
}

function priceRoom(room: AutoCompleteRoom, pool: readonly AuctionNomination[]) {
  const ranks = new Map<string, number>()
  const order: Array<{ name: string }> = []
  for (const p of pool) {
    const name = norm(p.playerName)
    if (!name || ranks.has(name)) continue
    ranks.set(name, order.length)
    order.push({ name })
  }
  const prices = marketPrices(order, {
    minBid: room.minBid,
    teams: uniqueRosterIds(room).map((id) => ({ budget: Number(room.budgets[id] ?? 0), openSlots: openSpots(room, id) })),
  })
  const teams = room.slotOrder.length
  return {
    value: (name: string) => prices.get(norm(name)) ?? room.minBid,
    tier: (name: string) => marketTier(ranks.get(norm(name)) ?? null, teams),
  }
}

export async function runAuctionToCompletion(
  deps: AuctionAutoCompleteDeps,
  opts: { deadlineAt: number; maxBidRounds?: number },
): Promise<AuctionAutoCompleteResult> {
  let lots = 0
  let sold = 0
  let refusedInARow = 0
  let unsoldInARow = 0
  const refused = new Set<string>()
  let last: AutoCompleteRoom | null = null
  const done = (stopped: AuctionAutoCompleteStop, detail?: string): AuctionAutoCompleteResult => {
    const counts = last ? filledAndTotal(last) : { filled: 0, total: 0 }
    return { completed: stopped === 'completed', lots, sold, ...counts, stopped, ...(detail ? { detail } : {}) }
  }

  const slots = deps.slots
  if (!slots || slots.length === 0) return done('no_roster_slots')
  const sides = deps.sides ?? null
  const sideOf = (player: AuctionNomination) => (sides ? auctionSideOf(player) : null)
  const slotsFor = (player: AuctionNomination) => sides?.slots[auctionSideOf(player)] ?? slots

  for (;;) {
    const room = await deps.readRoom()
    if (!room) return done('no_session')
    last = room
    if (room.status === 'completed') return done('completed')
    if (room.status !== 'in_progress') return done('not_running', room.status)
    if (deps.now() >= opts.deadlineAt) return done('time_budget')

    const minBid = Math.max(1, Math.floor(room.minBid) || 1)
    const ids = uniqueRosterIds(room)
    const buyers = ids.filter((id) => openSpots(room, id) > 0 && maxLegalBid(Number(room.budgets[id] ?? 0), openSpots(room, id), minBid) >= minBid)
    if (ids.every((id) => openSpots(room, id) === 0)) return done('rosters_full')
    if (buyers.length === 0) return done('no_buyer')
    if (unsoldInARow >= Math.max(4, ids.length * 2)) return done('no_sale')

    const drafted = new Set(room.picks.map((p) => norm(p.playerName)))
    const pool = (await deps.marketPool()).filter((p) => !drafted.has(norm(p.playerName)) && deps.eligible(p))
    const market = priceRoom(room, sides ? auctionMarketOrder(sides, room, ids, pool) : pool)

    if (!room.lot) {
      const nominator = room.nominatorRosterId
      if (!nominator) return done('not_running', 'no_nominator')
      const mayOffer = sides ? auctionSidesToNominate(sides, room, ids, nominator) : null
      const notRefused = pool.filter((p) => !refused.has(norm(p.playerName)))
      const open = mayOffer ? auctionPlayersToOffer(mayOffer, notRefused) : notRefused
      if (open.length === 0) return done('no_players')
      // A nominator who can still buy names its own player; one who cannot names one for the neediest buyer.
      const canOpen = buyers.includes(nominator)
      const forRosterId = canOpen
        ? nominator
        : [...buyers].sort((a, b) => openSpots(room, b) - openSpots(room, a) || ids.indexOf(a) - ids.indexOf(b))[0]!
      const teamFor = (player: AuctionNomination) => teamOf(room, forRosterId, deps.profileFor(forRosterId), deps.withinLimits, sideOf(player))
      let choice: AuctionNomination | null = null
      if (canOpen) {
        const queue = await deps.queueFor(nominator)
        choice =
          queue.find(
            (q) => !drafted.has(norm(q.playerName)) && !refused.has(norm(q.playerName)) && deps.eligible(q) &&
              (!mayOffer || mayOffer.includes(auctionSideOf(q))) && teamRoomFor(teamFor(q), q.position, slotsFor(q)) !== 'none',
          ) ?? null
      }
      if (!choice) {
        choice =
          chooseChimmyNomination({
            team: teamFor(open[0]!),
            slots: slotsFor(open[0]!),
            minBid,
            candidates: open.slice(0, NOMINATION_LOOKAHEAD).map((player) => ({
              player,
              position: player.position,
              value: market.value(player.playerName),
              tier: market.tier(player.playerName),
            })),
          })?.player ?? null
      }
      if (!choice) return done('no_players')
      const nominated = await deps.nominate(choice, nominator)
      if (!nominated.success) {
        refused.add(norm(choice.playerName))
        refusedInARow += 1
        if (refusedInARow >= MAX_REFUSED_NOMINATIONS) return done('nominate_refused', nominated.error)
        continue
      }
      refusedInARow = 0
      continue // re-read: the lot is open now
    }

    // A lot is open: every team answers as its identity, round after round, until nobody raises.
    const lot = room.lot
    const lotKey = `${norm(lot.playerName)}|${room.turn}`
    await settleChimmyBidding<{ key: string; timerEndAt: number | null; room: AutoCompleteRoom }>({
      read: async () => {
        const r = await deps.readRoom()
        if (!r || r.status !== 'in_progress' || !r.lot) return null
        return { key: `${norm(r.lot.playerName)}|${r.turn}`, timerEndAt: r.timerEndAt, room: r }
      },
      round: async ({ room: r }) => {
        if (`${norm(r.lot!.playerName)}|${r.turn}` !== lotKey) return 0
        const side = sideOf(r.lot!)
        const plan = planChimmyBidRound({
          teams: uniqueRosterIds(r)
            .filter((id) => id !== r.currentBidderRosterId && (!sides || !side || auctionSideRoom(sides, r, id)[side] > 0))
            .map((id) => teamOf(r, id, deps.profileFor(id), deps.withinLimits, side)),
          lot: {
            playerName: r.lot!.playerName,
            position: r.lot!.position,
            value: market.value(r.lot!.playerName),
            tier: market.tier(r.lot!.playerName),
            unavailable: drafted.has(norm(r.lot!.playerName)),
          },
          slots: slotsFor(r.lot!),
          currentBid: r.currentBid,
          currentBidderRosterId: r.currentBidderRosterId,
          minBid,
          minIncrement: Math.max(1, Math.floor(r.minIncrement) || 1),
        })
        let placed = 0
        for (const b of plan) {
          const res = await deps.bid(b.rosterId, b.amount)
          if (!res.success) break
          placed += 1
        }
        return placed
      },
      now: deps.now,
      maxRounds: opts.maxBidRounds,
      // The run's own deadline bounds the whole loop; a lot gets whatever is left of it.
      budgetMs: Math.max(0, opts.deadlineAt - deps.now()),
    })

    const closed = await deps.close()
    if (!closed.success) return done('close_refused', closed.error)
    lots += 1
    if (closed.sold) {
      sold += 1
      unsoldInARow = 0
    } else {
      unsoldInARow += 1
    }
  }
}
