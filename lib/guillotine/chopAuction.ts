/**
 * The LIVE CHOP-NIGHT AUCTION (2026-12-03): a commissioner option, OFF by default, free.
 *
 * Without it a chopped team's players are released and the survivors place blind FAAB claims that settle at the next
 * waiver run (./choppedReleases.ts, ./blindWaiverCutoff.ts). With it, right after the chop lands, the chopped team's
 * released players are auctioned LIVE, one at a time, to the surviving teams for FAAB:
 *
 *   - Order: the league's own draft board (best first) — the same board the re-entry draft uses, read from Postgres.
 *   - Each player ("lot") has a clock of `minutesPerPlayer`. A bid in the last ANTI_SNIPE_SECONDS puts the clock back
 *     to ANTI_SNIPE_SECONDS, so nobody wins by bidding at 0:01.
 *   - A bid must beat the high bid by at least $1 and be no more than the bidder's remaining FAAB. Ties cannot
 *     happen (a bid must beat the high bid), so "ties go to the earlier bid" holds by construction.
 *   - Highest bid wins and pays its bid. If the winner can no longer take him when the clock runs out (FAAB spent
 *     meanwhile, roster now full with no drop named, the drop already gone), the next-highest bid from another team
 *     wins at ITS bid, and so on. No bid that can be honoured: he is not sold and goes to normal waivers.
 *   - A FULL ROSTER MUST NAME A DROP WITH ITS BID (the choice between "name a drop" and "blocked from bidding";
 *     naming a drop lets a full team still compete, which is the point of the room). The drop is checked when the
 *     bid is made and again when the player is awarded.
 *
 * While the auction is scheduled or live, its players cannot be claimed on waivers or added as free agents
 * (./chopAuctionHold.ts), so the two paths can never both award a player.
 *
 * Stored: the rule in League.settings under CHOP_AUCTION_KEY (absent = off). Each auction is ONE GuillotineEventLog row
 * (eventType CHOP_AUCTION_EVENT), whose metadata is the state below, rewritten under the league row lock by the bid
 * and the clock (./chopAuctionRun.ts). Everything in this file is pure.
 */

export const CHOP_AUCTION_KEY = 'guillotineChopAuction'
export const CHOP_AUCTION_EVENT = 'chop_auction'

export const CHOP_AUCTION_MINUTES_CHOICES = [1, 2, 3] as const
export const CHOP_AUCTION_DELAY_CHOICES = [0, 30, 60] as const
export const DEFAULT_CHOP_AUCTION_MINUTES = 2
export const DEFAULT_CHOP_AUCTION_DELAY = 0
/** A late bid puts the clock back to this many seconds. */
export const ANTI_SNIPE_SECONDS = 15
/** Bids kept per lot. Every bid beats the one before it, so the last N are also the N highest. */
export const MAX_BIDS_KEPT = 40
/** A chop older than this never opens an auction (a stuck tick must not auction players days later). */
export const OPEN_WINDOW_MS = 24 * 3_600_000

export type ChopAuctionRule = {
  enabled: boolean
  /** Each player's clock, in minutes. */
  minutesPerPlayer: number
  /** Minutes between the chop landing and the first player opening. */
  startDelayMinutes: number
}

export const DEFAULT_CHOP_AUCTION: ChopAuctionRule = {
  enabled: false,
  minutesPerPlayer: DEFAULT_CHOP_AUCTION_MINUTES,
  startDelayMinutes: DEFAULT_CHOP_AUCTION_DELAY,
}

const isMinutes = (n: unknown): n is number => typeof n === 'number' && (CHOP_AUCTION_MINUTES_CHOICES as readonly number[]).includes(n)
const isDelay = (n: unknown): n is number => typeof n === 'number' && (CHOP_AUCTION_DELAY_CHOICES as readonly number[]).includes(n)
const num = (v: unknown): unknown => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v)
const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** The league's rule. Anything malformed reads as off. */
export function readChopAuctionRule(settings: unknown): ChopAuctionRule {
  const raw = asRecord(asRecord(settings)[CHOP_AUCTION_KEY])
  return {
    enabled: raw.enabled === true,
    minutesPerPlayer: isMinutes(raw.minutesPerPlayer) ? raw.minutesPerPlayer : DEFAULT_CHOP_AUCTION_MINUTES,
    startDelayMinutes: isDelay(raw.startDelayMinutes) ? raw.startDelayMinutes : DEFAULT_CHOP_AUCTION_DELAY,
  }
}

/** Validate a patch. Off is always accepted, whatever else is sent. */
export function normalizeChopAuctionRule(raw: unknown): { ok: true; value: ChopAuctionRule } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'Turn the chop-night auction on or off.' }
  const r = raw as Record<string, unknown>
  if (typeof r.enabled !== 'boolean') return { ok: false, message: 'Turn the chop-night auction on or off.' }
  if (!r.enabled) return { ok: true, value: { ...DEFAULT_CHOP_AUCTION } }
  const minutes = r.minutesPerPlayer === undefined ? DEFAULT_CHOP_AUCTION_MINUTES : num(r.minutesPerPlayer)
  if (!isMinutes(minutes)) return { ok: false, message: 'Each player gets 1, 2 or 3 minutes in the auction.' }
  const delay = r.startDelayMinutes === undefined ? DEFAULT_CHOP_AUCTION_DELAY : num(r.startDelayMinutes)
  if (!isDelay(delay)) return { ok: false, message: 'The auction starts right after the chop, or 30 or 60 minutes after it.' }
  return { ok: true, value: { enabled: true, minutesPerPlayer: minutes, startDelayMinutes: delay } }
}

/** One line for the rules page. */
export function describeChopAuction(rule: ChopAuctionRule): string {
  if (!rule.enabled) return "Off. Survivors bid on the chopped team's players with blind waiver claims."
  const start = rule.startDelayMinutes === 0 ? 'right after each chop' : `${rule.startDelayMinutes} minutes after each chop`
  const clock = rule.minutesPerPlayer === 1 ? '1 minute' : `${rule.minutesPerPlayer} minutes`
  return `A live FAAB auction of the chopped team's players starts ${start}: one player at a time, ${clock} each (a late bid adds time), highest bid wins.`
}

// ─── State ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type ChopAuctionBid = { rosterId: string; amount: number; at: string; dropPlayerId: string | null }

export type ChopAuctionLotStatus = 'upcoming' | 'open' | 'sold' | 'unsold'

export type ChopAuctionLot = {
  playerId: string
  playerName: string
  position: string | null
  team: string | null
  status: ChopAuctionLotStatus
  opensAt: string | null
  endsAt: string | null
  closedAt: string | null
  bids: ChopAuctionBid[]
  winner: { rosterId: string; amount: number; dropPlayerId: string | null } | null
  /** Why an unsold lot went unsold, or why higher bids were passed over. */
  note: string | null
}

export type ChopAuctionStatus = 'scheduled' | 'live' | 'done'

export type ChopAuctionState = {
  v: 1
  week: number
  guillotineSeasonId: string
  status: ChopAuctionStatus
  createdAt: string
  startsAt: string
  finishedAt: string | null
  minutesPerPlayer: number
  /** Index of the open lot; null when none is open. */
  current: number | null
  lots: ChopAuctionLot[]
  /** Set when the auction ended without running its lots (the chop was undone, the league is not FAAB). */
  cancelledReason: string | null
}

export type AuctionPlayer = { playerId: string; playerName: string; position: string | null; team: string | null }

const iso = (d: Date) => d.toISOString()
const plusMs = (d: Date, ms: number) => new Date(d.getTime() + ms)

/**
 * Order the released players by the league's board (`rank`: playerId → board index, best = 0). Players the board
 * does not list go after it, by position then name, so the order never reshuffles between reads.
 */
export function orderAuctionPlayers(players: readonly AuctionPlayer[], rank: ReadonlyMap<string, number>): AuctionPlayer[] {
  const seen = new Set<string>()
  const unique = players.filter((p) => (seen.has(p.playerId) ? false : (seen.add(p.playerId), true)))
  return unique.sort((a, b) => {
    const ra = rank.get(a.playerId)
    const rb = rank.get(b.playerId)
    if (ra != null && rb != null && ra !== rb) return ra - rb
    if (ra != null && rb == null) return -1
    if (ra == null && rb != null) return 1
    return (a.position ?? '').localeCompare(b.position ?? '') || a.playerName.localeCompare(b.playerName) || a.playerId.localeCompare(b.playerId)
  })
}

/** A new auction. Starts live with the first lot open when there is no delay; nothing to sell = already done. */
export function buildChopAuction(args: {
  week: number
  guillotineSeasonId: string
  rule: ChopAuctionRule
  players: readonly AuctionPlayer[]
  now: Date
}): ChopAuctionState {
  const startsAt = plusMs(args.now, args.rule.startDelayMinutes * 60_000)
  const state: ChopAuctionState = {
    v: 1,
    week: args.week,
    guillotineSeasonId: args.guillotineSeasonId,
    status: 'scheduled',
    createdAt: iso(args.now),
    startsAt: iso(startsAt),
    finishedAt: null,
    minutesPerPlayer: args.rule.minutesPerPlayer,
    current: null,
    lots: args.players.map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      position: p.position,
      team: p.team,
      status: 'upcoming' as const,
      opensAt: null,
      endsAt: null,
      closedAt: null,
      bids: [],
      winner: null,
      note: null,
    })),
    cancelledReason: null,
  }
  if (state.lots.length === 0) return { ...state, status: 'done', finishedAt: iso(args.now), cancelledReason: 'nothing_to_sell' }
  return startIfDue(state, args.now)
}

function openLot(state: ChopAuctionState, index: number, now: Date): ChopAuctionState {
  const lots = state.lots.map((l, i) =>
    i === index ? { ...l, status: 'open' as const, opensAt: iso(now), endsAt: iso(plusMs(now, state.minutesPerPlayer * 60_000)) } : l,
  )
  return { ...state, status: 'live', current: index, lots }
}

/** Opens the first lot once `startsAt` has passed. */
export function startIfDue(state: ChopAuctionState, now: Date): ChopAuctionState {
  if (state.status !== 'scheduled' || now.getTime() < Date.parse(state.startsAt)) return state
  return openLot(state, 0, now)
}

/** The open lot whose clock has run out, if any. */
export function lotDueToClose(state: ChopAuctionState, now: Date): number | null {
  if (state.status !== 'live' || state.current == null) return null
  const lot = state.lots[state.current]
  if (!lot || lot.status !== 'open' || !lot.endsAt) return null
  return now.getTime() >= Date.parse(lot.endsAt) ? state.current : null
}

/** Whether the clock has anything to do now (cheap: used before taking any lock). */
export function auctionNeedsAdvance(state: ChopAuctionState, now: Date): boolean {
  if (state.status === 'scheduled') return now.getTime() >= Date.parse(state.startsAt)
  return lotDueToClose(state, now) != null
}

/**
 * Who may win a closed lot, in order: each team's best bid, highest first, earlier bid first on equal amounts.
 * The award step walks this list until one can be honoured.
 */
export function rankBids(lot: Pick<ChopAuctionLot, 'bids'>): ChopAuctionBid[] {
  const best = new Map<string, ChopAuctionBid>()
  for (const b of lot.bids) {
    const prev = best.get(b.rosterId)
    if (!prev || b.amount > prev.amount || (b.amount === prev.amount && Date.parse(b.at) < Date.parse(prev.at))) best.set(b.rosterId, b)
  }
  return [...best.values()].sort((a, b) => b.amount - a.amount || Date.parse(a.at) - Date.parse(b.at) || a.rosterId.localeCompare(b.rosterId))
}

/** The current high bid on a lot (the latest, since every bid beats the one before it). */
export function highBid(lot: Pick<ChopAuctionLot, 'bids'>): ChopAuctionBid | null {
  return rankBids(lot)[0] ?? null
}

/**
 * Closes lot `index` with the award step's verdict, then opens the next one at `now` (or finishes). `winner` null =
 * not sold. Pure; the caller has already made (or failed to make) the roster move.
 */
export function closeLot(
  state: ChopAuctionState,
  index: number,
  outcome: { winner: { rosterId: string; amount: number; dropPlayerId: string | null } | null; note: string | null },
  now: Date,
): ChopAuctionState {
  const lots = state.lots.map((l, i) =>
    i === index ? { ...l, status: outcome.winner ? ('sold' as const) : ('unsold' as const), closedAt: iso(now), winner: outcome.winner, note: outcome.note } : l,
  )
  const next = lots.findIndex((l, i) => i > index && l.status === 'upcoming')
  const closed: ChopAuctionState = { ...state, lots, current: null }
  if (next < 0) return { ...closed, status: 'done', finishedAt: iso(now) }
  return openLot(closed, next, now)
}

/** Ends the auction without selling the rest (the chop was undone, the league stopped being FAAB). */
export function cancelAuction(state: ChopAuctionState, reason: string, now: Date): ChopAuctionState {
  const lots = state.lots.map((l) => (l.status === 'upcoming' || l.status === 'open' ? { ...l, status: 'unsold' as const, closedAt: iso(now), note: reason } : l))
  return { ...state, lots, status: 'done', current: null, finishedAt: iso(now), cancelledReason: reason }
}

export type BidRefusal =
  | 'not_live'
  | 'wrong_lot'
  | 'closed'
  | 'bad_amount'
  | 'too_low'
  | 'already_high'
  | 'over_faab'

export const BID_REFUSAL_MESSAGES: Record<BidRefusal, string> = {
  not_live: 'The auction is not taking bids right now.',
  wrong_lot: 'That player is not the one up for bids now. The room has moved on.',
  closed: 'Bidding on this player has closed.',
  bad_amount: 'A bid is a whole dollar amount.',
  too_low: 'Your bid must beat the high bid.',
  already_high: 'You already have the high bid.',
  over_faab: 'That is more FAAB than you have left.',
}

/** The lowest bid the open lot accepts now. */
export function minimumNextBid(lot: Pick<ChopAuctionLot, 'bids'>, openingMin: number): number {
  const high = highBid(lot)
  return high ? high.amount + 1 : Math.max(0, Math.trunc(openingMin))
}

/**
 * Validates and applies one bid. `playerId` is the lot the bidder sees (so a bid sent as the room moved on lands on
 * nothing). `faabRemaining` is the bidder's balance read under the same lock. `openingMin` is the lowest opening bid
 * (the league's minimum FAAB bid, at least $1 unless the league allows $0 bids). A bid inside the last
 * ANTI_SNIPE_SECONDS puts the clock back to ANTI_SNIPE_SECONDS.
 */
export function placeBid(
  state: ChopAuctionState,
  bid: { rosterId: string; playerId: string; amount: unknown; dropPlayerId: string | null; faabRemaining: number; openingMin: number },
  now: Date,
): { ok: true; state: ChopAuctionState } | { ok: false; reason: BidRefusal } {
  if (state.status !== 'live' || state.current == null) return { ok: false, reason: 'not_live' }
  const lot = state.lots[state.current]
  if (!lot || lot.status !== 'open' || !lot.endsAt) return { ok: false, reason: 'not_live' }
  if (lot.playerId !== bid.playerId) return { ok: false, reason: 'wrong_lot' }
  const endsAt = Date.parse(lot.endsAt)
  if (now.getTime() >= endsAt) return { ok: false, reason: 'closed' }
  const amount = typeof bid.amount === 'string' && bid.amount.trim() !== '' ? Number(bid.amount) : bid.amount
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) return { ok: false, reason: 'bad_amount' }
  const high = highBid(lot)
  if (high && high.rosterId === bid.rosterId) return { ok: false, reason: 'already_high' }
  if (amount < minimumNextBid(lot, bid.openingMin)) return { ok: false, reason: 'too_low' }
  if (amount > Math.max(0, Math.floor(bid.faabRemaining))) return { ok: false, reason: 'over_faab' }
  const nextEnds = endsAt - now.getTime() < ANTI_SNIPE_SECONDS * 1000 ? plusMs(now, ANTI_SNIPE_SECONDS * 1000) : new Date(endsAt)
  const bids = [...lot.bids, { rosterId: bid.rosterId, amount, at: iso(now), dropPlayerId: bid.dropPlayerId }].slice(-MAX_BIDS_KEPT)
  const lots = state.lots.map((l, i) => (i === state.current ? { ...l, bids, endsAt: iso(nextEnds) } : l))
  return { ok: true, state: { ...state, lots } }
}

/** The players this auction still holds off waivers and free agency: every lot not yet sold or passed. */
export function auctionHeldPlayerIds(state: ChopAuctionState | null | undefined): Set<string> {
  if (!state || state.status === 'done') return new Set()
  return new Set(state.lots.filter((l) => l.status === 'upcoming' || l.status === 'open').map((l) => l.playerId))
}

/** Reads a stored state; null when it is not one. */
export function readAuctionState(raw: unknown): ChopAuctionState | null {
  const r = asRecord(raw)
  if (r.v !== 1 || !Array.isArray(r.lots) || typeof r.week !== 'number' || typeof r.status !== 'string') return null
  return r as unknown as ChopAuctionState
}

/** The end-of-auction line for league chat. */
export function auctionSummaryLine(state: ChopAuctionState, nameOf: (rosterId: string) => string): string {
  const sold = state.lots.filter((l) => l.status === 'sold' && l.winner)
  if (state.cancelledReason === 'chop_undone') return `🔨 The week ${state.week} chop-night auction was called off: the chop was undone.`
  if (!sold.length) return `🔨 The week ${state.week} chop-night auction is over. Nobody bought a player; they go to waivers.`
  const top = [...sold].sort((a, b) => (b.winner!.amount - a.winner!.amount))
  const lines = top.slice(0, 5).map((l) => `${l.playerName} → ${nameOf(l.winner!.rosterId)} ($${l.winner!.amount})`)
  const unsold = state.lots.length - sold.length
  return `🔨 The week ${state.week} chop-night auction is over: ${sold.length} sold${unsold ? `, ${unsold} to waivers` : ''}. ${lines.join(' · ')}${sold.length > 5 ? ' …' : ''}`
}
