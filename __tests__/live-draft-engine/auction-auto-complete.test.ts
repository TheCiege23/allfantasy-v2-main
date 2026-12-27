/**
 * Two things an unattended auction now does, run against an in-memory auction that applies the bid
 * engine's own rules (minimum raise, $1 kept for every other open spot, roster limit, nominator opens at
 * $1, an unbid lot goes to its nominator, the draft completes when every spot not held by a keeper is
 * sold):
 *
 *   1. settleChimmyBidding: Chimmy bid rounds repeat on one lot until no Chimmy team raises, so the lot
 *      ends with the highest ceiling holding it at about one raise over the runner-up's ceiling. It
 *      stops before the lot's clock runs out, and a manager's bid is answered like any bid.
 *   2. runAuctionToCompletion: a whole auction (a dynasty rookie auction at kickoff) run lot by lot.
 */
import { describe, expect, it } from 'vitest'

import { canPlaceAuctionBid } from '@/lib/mock-draft/draft-engine'
import { resolveManagerProfile } from '@/lib/inactive-manager/managerProfile'
import type { NpcDraftPersonalityId } from '@/lib/live-draft-engine/npcDraftPersonalityTypes'
import type { AuctionNomination, SlotOrderEntry } from '@/lib/live-draft-engine/types'
import {
  auctionRosterSlots,
  bidCeiling,
  planChimmyBidRound,
  type AuctionLot,
  type ChimmyAuctionTeam,
} from '@/lib/live-draft-engine/auction/chimmyAuctionBidding'
import { settleChimmyBidding } from '@/lib/live-draft-engine/auction/chimmyBidSettle'
import { runAuctionToCompletion, type AuctionAutoCompleteDeps, type AutoCompleteRoom } from '@/lib/live-draft-engine/auction/auctionAutoComplete'

const MIN = 1
const BID_CLOCK_MS = 30_000

/** A fake clock that moves a little on every read, like a real run. */
function clock(start = 1_000_000, step = 5) {
  let t = start
  return { now: () => (t += step), advance: (ms: number) => { t += ms }, peek: () => t }
}

type Pick = { rosterId: string; playerName: string; position: string; amount: number; assetType?: string | null }
type Side = 'pro' | 'college'

/** An in-memory auction with the bid engine's rules. */
function fakeAuction(args: {
  teams: string[]
  rounds: number
  budgets: Record<string, number>
  keepers?: Record<string, string[]>
  now: () => number
  /** A bid does not reset the clock (a fixed-deadline lot), to test the clock stop. */
  fixedClock?: boolean
  eligible?: (p: AuctionNomination) => boolean
  /** A Devy or C2C startup: the most players a team may win on each side. */
  limits?: Record<Side, number>
}) {
  const sideOf = (p: { assetType?: string | null }): Side => (p.assetType === 'devy_pick' ? 'college' : 'pro')
  /** Whether the engine would let this team win this player, by its two sides. */
  const hasSeat = (id: string, p: AuctionNomination) =>
    !args.limits || picks.filter((x) => x.rosterId === id && sideOf(x) === sideOf(p)).length < args.limits[sideOf(p)]
  const slotOrder: SlotOrderEntry[] = args.teams.map((rosterId, i) => ({ slot: i + 1, rosterId, displayName: rosterId }))
  const budgets = { ...args.budgets }
  const keepers = args.keepers ?? {}
  const picks: Pick[] = []
  const bidLog: Array<{ rosterId: string; amount: number }> = []
  let index = 0
  let lot: AuctionNomination | null = null
  let bid = 0
  let holder: string | null = null
  let timerEndAt: number | null = null
  let status = 'in_progress'
  const spots = (id: string) => Math.max(0, args.rounds - picks.filter((p) => p.rosterId === id).length - (keepers[id]?.length ?? 0))
  const lotsToComplete = args.rounds * args.teams.length - args.teams.reduce((n, id) => n + Math.min(args.rounds, keepers[id]?.length ?? 0), 0)
  const nominator = () => slotOrder[index % slotOrder.length]!.rosterId
  const can = (id: string, amount: number) => canPlaceAuctionBid({ budget: budgets[id] ?? 0, bid: amount, rosterSlotsRemaining: spots(id), minimumBid: MIN })

  const room = (): AutoCompleteRoom => ({
    status,
    rounds: args.rounds,
    slotOrder,
    nominatorRosterId: nominator(),
    turn: index,
    lot,
    currentBid: bid,
    currentBidderRosterId: holder,
    timerEndAt,
    budgets: { ...budgets },
    picks: picks.map(({ rosterId, playerName, position, assetType }) => ({ rosterId, playerName, position, assetType })),
    keeperSpots: Object.fromEntries(Object.entries(keepers).map(([id, list]) => [id, list.length])),
    keeperPositions: keepers,
    minBid: MIN,
    minIncrement: 1,
  })

  return {
    slotOrder,
    picks,
    budgets,
    bidLog,
    spots,
    room,
    state: () => ({ lot, bid, holder, timerEndAt, status }),
    open(player: AuctionNomination, opener: string | null, amount = MIN) {
      lot = player
      bid = opener ? amount : 0
      holder = opener
      timerEndAt = args.now() + BID_CLOCK_MS
    },
    setTimer(at: number) { timerEndAt = at },
    async nominate(player: AuctionNomination, rosterId: string) {
      if (status !== 'in_progress') return { success: false, error: 'Draft is not in progress' }
      if (rosterId !== nominator()) return { success: false, error: 'You are not the current nominator' }
      if (lot) return { success: false, error: 'A player is already on the block' }
      if (picks.some((p) => p.playerName === player.playerName)) return { success: false, error: 'Player already drafted' }
      if (args.eligible && !args.eligible(player)) return { success: false, error: 'That player is not eligible for this draft pool.' }
      if (spots(rosterId) > 0 ? !hasSeat(rosterId, player) : !args.teams.some((id) => spots(id) > 0 && hasSeat(id, player))) return { success: false, error: 'side full' }
      const opens = can(rosterId, MIN)
      lot = player
      bid = opens ? MIN : 0
      holder = opens ? rosterId : null
      timerEndAt = args.now() + BID_CLOCK_MS
      return { success: true }
    },
    async bid(rosterId: string, amount: number) {
      if (!lot) return { success: false, error: 'No player currently on the block' }
      if (timerEndAt !== null && timerEndAt <= args.now()) return { success: false, error: 'Bidding window expired' }
      if (spots(rosterId) <= 0) return { success: false, error: 'Roster is full' }
      const minNext = bid > 0 ? bid + 1 : MIN
      if (amount < minNext) return { success: false, error: `Minimum bid is $${minNext}` }
      if (!hasSeat(rosterId, lot)) return { success: false, error: 'side full' }
      if (!can(rosterId, amount)) return { success: false, error: 'Bid exceeds remaining budget or invalid' }
      bid = amount
      holder = rosterId
      bidLog.push({ rosterId, amount })
      if (!args.fixedClock) timerEndAt = args.now() + BID_CLOCK_MS
      return { success: true }
    },
    async close() {
      if (!lot) return { success: false, error: 'No player on the block' }
      let winner = holder && bid > 0 && can(holder, bid) && hasSeat(holder, lot) ? holder : null
      let amount = winner ? bid : 0
      if (!winner && can(nominator(), MIN) && hasSeat(nominator(), lot)) {
        winner = nominator()
        amount = MIN
      }
      if (winner) {
        picks.push({ rosterId: winner, playerName: lot.playerName, position: lot.position, amount, assetType: lot.assetType })
        budgets[winner] = (budgets[winner] ?? 0) - amount
      }
      lot = null
      bid = 0
      holder = null
      index += 1
      timerEndAt = args.now() + BID_CLOCK_MS
      if (picks.length >= lotsToComplete) status = 'completed'
      return { success: true, sold: Boolean(winner), ...(winner ? { winnerRosterId: winner, amount } : {}) }
    },
  }
}

const NFL_SLOTS = auctionRosterSlots([
  { allowedPositions: ['QB'], starterCount: 1 },
  { allowedPositions: ['RB'], starterCount: 2 },
  { allowedPositions: ['WR'], starterCount: 2 },
  { allowedPositions: ['TE'], starterCount: 1 },
  { allowedPositions: ['RB', 'WR', 'TE'], starterCount: 1 },
  { allowedPositions: ['QB', 'RB', 'WR', 'TE'], benchCount: 6 },
])

const profile = (rosterId: string, personality: NpcDraftPersonalityId = 'BALANCED') =>
  resolveManagerProfile({ rosterId, style: 'dynasty_owner', savedPersonality: personality })

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('settleChimmyBidding: Chimmy rounds on one lot until nobody raises', () => {
  const LOT: AuctionLot = { playerName: 'Lot Back', position: 'RB', value: 120, tier: 'star' }
  const chimmy = ['C1', 'C2', 'C3']

  function teamsFor(auction: ReturnType<typeof fakeAuction>): ChimmyAuctionTeam[] {
    return chimmy.map((rosterId) => ({
      rosterId,
      budget: auction.budgets[rosterId]!,
      openSpots: auction.spots(rosterId),
      ownPositions: [],
      profile: profile(rosterId),
      enabled: true,
    }))
  }

  /** One round, the way the automation tick sends it: the plan through the engine's bid, stop on a refusal. */
  function roundFor(auction: ReturnType<typeof fakeAuction>) {
    return async () => {
      const s = auction.state()
      const plan = planChimmyBidRound({
        teams: teamsFor(auction).filter((t) => t.rosterId !== s.holder),
        lot: LOT, slots: NFL_SLOTS, currentBid: s.bid, currentBidderRosterId: s.holder, minBid: MIN, minIncrement: 1,
      })
      let placed = 0
      for (const b of plan) {
        if (!(await auction.bid(b.rosterId, b.amount)).success) break
        placed += 1
      }
      return placed
    }
  }
  const readFor = (auction: ReturnType<typeof fakeAuction>) => async () => {
    const s = auction.state()
    return s.lot ? { key: s.lot.playerName, timerEndAt: s.timerEndAt } : null
  }

  function setup(fixedClock = false) {
    const c = clock()
    const auction = fakeAuction({ teams: ['H', ...chimmy], rounds: 6, budgets: { H: 200, C1: 100, C2: 60, C3: 40 }, now: c.now, fixedClock })
    auction.open({ playerName: LOT.playerName, position: LOT.position }, 'H')
    const ceilings = Object.fromEntries(teamsFor(auction).map((t) => [t.rosterId, bidCeiling({ team: t, lot: LOT, slots: NFL_SLOTS, minBid: MIN })]))
    return { c, auction, ceilings }
  }

  it('🛑 the highest ceiling ends up holding the lot at one raise over the runner-up’s ceiling', async () => {
    const { c, auction, ceilings } = setup()
    // The three teams want the player at different prices (budget-driven ceilings).
    expect(ceilings.C1).toBeGreaterThan(ceilings.C2!)
    expect(ceilings.C2).toBeGreaterThan(ceilings.C3!)

    const out = await settleChimmyBidding({ read: readFor(auction), round: roundFor(auction), now: c.now })
    expect(out.stopped).toBe('settled')
    const s = auction.state()
    expect(s.holder).toBe('C1')
    expect(s.bid).toBeGreaterThanOrEqual(ceilings.C2!)
    expect(s.bid).toBeLessThanOrEqual(ceilings.C2! + 1)
    // Nobody ever bid past its own ceiling.
    for (const b of auction.bidLog) expect(b.amount).toBeLessThanOrEqual(ceilings[b.rosterId]!)
  })

  it('CONTROL: one round alone (what a room poll runs) leaves the lot far below that price', async () => {
    const { c, auction, ceilings } = setup()
    const out = await settleChimmyBidding({ read: readFor(auction), round: roundFor(auction), now: c.now, maxRounds: 1 })
    expect(out).toMatchObject({ rounds: 1, stopped: 'max_rounds' })
    expect(auction.state().bid).toBeLessThan(ceilings.C2!)
  })

  it('stops before the lot’s clock runs out, and places no bid after it', async () => {
    const { c, auction, ceilings } = setup(true)
    auction.setTimer(c.peek() + 2_500)
    const round = roundFor(auction)
    // Each round takes a second of wall clock.
    const out = await settleChimmyBidding({ read: readFor(auction), round: async () => { const n = await round(); c.advance(1_000); return n }, now: c.now })
    expect(out.stopped).toBe('clock')
    expect(out.rounds).toBeLessThanOrEqual(2)
    // Cut short by the clock: the price never reached what the full loop settles at.
    expect(auction.state().bid).toBeLessThan(ceilings.C2!)
  })

  it('🛑 a manager’s bid above every Chimmy ceiling stands: Chimmy stops instead of chasing it', async () => {
    const { c, auction, ceilings } = setup()
    const round = roundFor(auction)
    let rounds = 0
    const out = await settleChimmyBidding({
      read: readFor(auction),
      round: async () => {
        rounds += 1
        // The manager bids between the first and second Chimmy rounds.
        if (rounds === 2) expect((await auction.bid('H', ceilings.C1! + 5)).success).toBe(true)
        return round()
      },
      now: c.now,
    })
    expect(out.stopped).toBe('settled')
    expect(auction.state()).toMatchObject({ holder: 'H', bid: ceilings.C1! + 5 })
  })

  it('the bid loop is bounded in rounds', async () => {
    const { c, auction } = setup()
    const out = await settleChimmyBidding({ read: readFor(auction), round: async () => 1, now: c.now, maxRounds: 20 })
    expect(out).toMatchObject({ rounds: 20, stopped: 'max_rounds' })
  })

  it('stops when the lot closes or changes under it', async () => {
    const { c, auction } = setup()
    let n = 0
    const out = await settleChimmyBidding({
      read: readFor(auction),
      round: async () => { n += 1; if (n === 1) await auction.close(); return 1 },
      now: c.now,
    })
    expect(out.stopped).toBe('lot_closed')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('runAuctionToCompletion: an unattended auction run lot by lot through the engine', () => {
  const positions = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE']
  const rookies: AuctionNomination[] = Array.from({ length: 24 }, (_, i) => ({ playerName: `Rookie ${i + 1}`, position: positions[i % positions.length]!, team: null, playerId: `rk${i + 1}` }))
  const veterans: AuctionNomination[] = Array.from({ length: 6 }, (_, i) => ({ playerName: `Veteran ${i + 1}`, position: positions[i % positions.length]!, team: null, playerId: `vet${i + 1}` }))
  // Market order mixes veterans in at the top, as an ADP list would.
  const market = [...veterans.slice(0, 3), ...rookies.slice(0, 6), ...veterans.slice(3), ...rookies.slice(6)]
  const isRookie = (p: AuctionNomination) => p.playerName.startsWith('Rookie')

  function deps(auction: ReturnType<typeof fakeAuction>, c: ReturnType<typeof clock>, over: Partial<AuctionAutoCompleteDeps> = {}): AuctionAutoCompleteDeps {
    const identities: Record<string, NpcDraftPersonalityId> = { T1: 'UPSIDE_SWINGER', T2: 'ADP_VALUE_HUNTER', T3: 'BALANCED', T4: 'NEED_BASED' }
    return {
      readRoom: async () => auction.room(),
      slots: NFL_SLOTS,
      marketPool: async () => market,
      eligible: isRookie,
      queueFor: async () => [],
      profileFor: (id) => profile(id, identities[id]),
      nominate: (p, id) => auction.nominate(p, id),
      bid: (id, amount) => auction.bid(id, amount),
      close: () => auction.close(),
      now: c.now,
      ...over,
    }
  }

  it('🛑 a 4-team, 3-round rookie auction runs to completion: every roster full, every budget respected, rookies only', async () => {
    const c = clock()
    const budgets = { T1: 30, T2: 30, T3: 20, T4: 12 }
    const auction = fakeAuction({ teams: ['T1', 'T2', 'T3', 'T4'], rounds: 3, budgets, now: c.now, eligible: isRookie })
    const out = await runAuctionToCompletion(deps(auction, c), { deadlineAt: c.peek() + 60_000 })

    expect(out).toMatchObject({ completed: true, stopped: 'completed', filled: 12, total: 12 })
    expect(auction.picks).toHaveLength(12)
    for (const id of ['T1', 'T2', 'T3', 'T4']) {
      const mine = auction.picks.filter((p) => p.rosterId === id)
      expect(mine).toHaveLength(3)
      const spent = mine.reduce((n, p) => n + p.amount, 0)
      expect(spent).toBeLessThanOrEqual(budgets[id as keyof typeof budgets])
      expect(auction.budgets[id]).toBeGreaterThanOrEqual(0)
      for (const p of mine) expect(p.amount).toBeGreaterThanOrEqual(1)
    }
    expect(auction.picks.every((p) => isRookie(p as unknown as AuctionNomination))).toBe(true)
    // Teams actually bid against each other: not every lot went to its nominator at $1.
    expect(auction.picks.some((p) => p.amount > 1)).toBe(true)
  })

  it('keepers fill their spots: a team with a keeper buys one player fewer, and the auction still completes', async () => {
    const c = clock()
    const auction = fakeAuction({ teams: ['T1', 'T2', 'T3', 'T4'], rounds: 3, budgets: { T1: 25, T2: 25, T3: 25, T4: 25 }, keepers: { T2: ['RB'] }, now: c.now })
    const out = await runAuctionToCompletion(deps(auction, c, { eligible: () => true }), { deadlineAt: c.peek() + 60_000 })
    expect(out).toMatchObject({ completed: true, filled: 12, total: 12 })
    expect(auction.picks.filter((p) => p.rosterId === 'T2')).toHaveLength(2)
    expect(auction.picks).toHaveLength(11)
  })

  it('the team on the clock nominates from its own queue first', async () => {
    const c = clock()
    const auction = fakeAuction({ teams: ['T1', 'T2', 'T3', 'T4'], rounds: 3, budgets: { T1: 30, T2: 30, T3: 30, T4: 30 }, now: c.now, eligible: isRookie })
    const nominated: string[] = []
    const d = deps(auction, c)
    const out = await runAuctionToCompletion(
      {
        ...d,
        queueFor: async (id) => (id === 'T1' ? [rookies[20]!] : []),
        nominate: async (p, id) => { nominated.push(`${id}:${p.playerName}`); return auction.nominate(p, id) },
      },
      { deadlineAt: c.peek() + 60_000 },
    )
    expect(out.completed).toBe(true)
    expect(nominated[0]).toBe('T1:Rookie 21')
  })

  it('a run that runs out of time stops where it is, and the next run finishes from the room’s state', async () => {
    const c = clock()
    const auction = fakeAuction({ teams: ['T1', 'T2', 'T3', 'T4'], rounds: 3, budgets: { T1: 30, T2: 30, T3: 30, T4: 30 }, now: c.now, eligible: isRookie })
    const first = await runAuctionToCompletion(deps(auction, c), { deadlineAt: c.peek() - 1 })
    expect(first).toMatchObject({ completed: false, stopped: 'time_budget', lots: 0, filled: 0, total: 12 })
    const second = await runAuctionToCompletion(deps(auction, c), { deadlineAt: c.peek() + 60_000 })
    expect(second).toMatchObject({ completed: true, lots: 12 })
  })

  it('a nominator whose roster is full still nominates, for a team that can buy, so the lot is not wasted', async () => {
    const c = clock()
    // T1 kept three players: its roster is full before the auction starts, but it is first on the clock.
    const auction = fakeAuction({ teams: ['T1', 'T2'], rounds: 3, budgets: { T1: 10, T2: 10 }, keepers: { T1: ['QB', 'RB', 'WR'] }, now: c.now })
    const out = await runAuctionToCompletion(deps(auction, c, { eligible: () => true }), { deadlineAt: c.peek() + 60_000 })
    expect(out).toMatchObject({ completed: true })
    expect(auction.picks.map((p) => p.rosterId)).toEqual(['T2', 'T2', 'T2'])
  })

  describe('a Devy startup: three pro spots and two college seats a team', () => {
    const limits = { pro: 3, college: 2 }
    const teams = ['T1', 'T2', 'T3', 'T4']
    const make = (kind: string, count: number, assetType: string): AuctionNomination[] =>
      Array.from({ length: count }, (_, i) => ({ playerName: `${kind} ${i + 1}`, position: ['QB', 'RB', 'WR', 'TE'][i % 4]!, team: null, playerId: `${kind}-${i}`, byeWeek: null, assetType }))
    const pool = [...make('Pro', 40, 'player'), ...make('College', 30, 'devy_pick')]
    const sides: NonNullable<AuctionAutoCompleteDeps['sides']> = {
      sport: 'NFL', limits, collegeAsset: 'devy_pick',
      slots: { pro: NFL_SLOTS, college: [{ allowedPositions: ['*'], count: 2, starter: false }] },
    }
    const run = async (extra: Partial<AuctionAutoCompleteDeps>) => {
      const c = clock()
      const auction = fakeAuction({ teams, rounds: 5, budgets: { T1: 60, T2: 60, T3: 60, T4: 60 }, now: c.now, limits })
      const refusals: string[] = []
      const out = await runAuctionToCompletion({
        ...deps(auction, c, { eligible: () => true }),
        marketPool: async () => pool,
        nominate: async (p, id) => { const r = await auction.nominate(p, id); if (!r.success) refusals.push(`nominate ${p.playerName}`); return r },
        bid: async (id, amount) => { const r = await auction.bid(id, amount); if (!r.success) refusals.push(`bid ${id}`); return r },
        ...extra,
      }, { deadlineAt: c.peek() + 6_000_000 })
      const count = (id: string, side: string) => auction.picks.filter((p) => p.rosterId === id && p.playerName.startsWith(side)).length
      return { out, refusals, full: teams.map((id) => [count(id, 'Pro'), count(id, 'College')]) }
    }

    it('🛑 every team ends with exactly its pro spots and its college seats, and the engine never has to refuse it', async () => {
      const { out, refusals, full } = await run({ sides })
      expect(out).toMatchObject({ completed: true, filled: 20, total: 20 })
      expect(full).toEqual([[3, 2], [3, 2], [3, 2], [3, 2]])
      expect(refusals).toEqual([])
    })

    it('CONTROL: without the two sides the run is refused and stops short', async () => {
      const { out, refusals } = await run({})
      expect(refusals.length).toBeGreaterThan(0)
      expect(out.completed).toBe(false)
    })

    it('a queued player on the side that is full is passed over', async () => {
      const { out, refusals, full } = await run({ sides, queueFor: async (id) => (id === 'T1' ? pool.filter((p) => p.assetType === 'devy_pick') : []) })
      expect(out.completed).toBe(true)
      expect(full[0]).toEqual([3, 2])
      expect(refusals).toEqual([])
    })
  })

  it('reports why it stopped when the pool has no eligible player left', async () => {
    const c = clock()
    const auction = fakeAuction({ teams: ['T1', 'T2'], rounds: 3, budgets: { T1: 10, T2: 10 }, now: c.now })
    const out = await runAuctionToCompletion(deps(auction, c, { eligible: () => false }), { deadlineAt: c.peek() + 60_000 })
    expect(out).toMatchObject({ completed: false, stopped: 'no_players', filled: 0, total: 6 })
  })
})
