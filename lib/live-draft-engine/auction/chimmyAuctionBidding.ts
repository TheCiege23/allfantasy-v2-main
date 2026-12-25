/**
 * HOW CHIMMY BIDS AND NOMINATES IN AN AUCTION DRAFT (owner: "chimmy should be able to bid using the
 * psychological manager identity it has").
 *
 * Before this, a Chimmy team never placed a bid: it nominated the first player by ADP and won only the
 * lots nobody else wanted, so it finished with leftovers and unspent budget.
 *
 * PURE: inputs in, a decision out. No database, no network, no model call, no clock and no randomness,
 * so it costs nothing to run on every automation tick and the same room always gives the same answer.
 * `AuctionAutomationService` reads the room and sends any bid through `placeBid`, the same function a
 * manager's bid uses, so the minimum raise, budget, roster limit and timer rules all still apply.
 *
 * The decision uses four things:
 *   VALUE        the room's price for the player (`marketPrices` in lib/draft-helper/auctionAdvice.ts,
 *                the model the draft room's auction advice already shows).
 *   BUDGET       never more than the legal maximum: $min is kept for every other empty roster spot.
 *   ROSTER NEED  the league's own roster slots, for any sport. An open starting spot raises the price,
 *                a bench-only spot lowers it, and a position the roster cannot hold is never bid on.
 *   PERSONALITY  the team's manager identity (lib/inactive-manager/managerProfile.ts): its existing
 *                traits (risk, fairness, activity, position bias, and the autopilot style's horizon)
 *                become an auction temperament. No second list of personalities exists here.
 *
 * Every team has a hard ceiling from its own price and budget, bids at most once per round, and never
 * raises its own high bid, so two Chimmy teams stop at the lower ceiling instead of climbing forever.
 */
import { FAIRNESS, positionBiasFor, type ManagerProfile } from '@/lib/inactive-manager/managerProfile'

export type ChimmyAuctionProfile = Pick<ManagerProfile, 'personality' | 'risk' | 'activity' | 'fairness' | 'horizon' | 'positionBias'>

/** A group of roster seats that take the same positions. `allowedPositions` of `['*']` takes anyone. */
export type AuctionRosterSlot = { allowedPositions: string[]; count: number; starter: boolean }

type TemplateSlot = {
  allowedPositions?: readonly string[] | null
  starterCount?: number | null
  benchCount?: number | null
}

const ANY = '*'
const POSITION_SPLIT = /[\s,;|/-]+/

function normalizeToken(raw: string): string {
  const token = raw.trim().toUpperCase()
  if (token === 'PK' || token === 'KICKER') return 'K'
  if (token === 'DEF/ST' || token === 'D/ST' || token === 'D-ST') return 'DST'
  return token
}

/** A player's positions: "SP/RP" is both, "D/ST" is one. */
export function positionTokens(position: string | null | undefined): string[] {
  const whole = normalizeToken(String(position ?? ''))
  if (!whole) return []
  if (whole === 'DST' || whole === 'K') return [whole]
  return whole.split(POSITION_SPLIT).map(normalizeToken).filter(Boolean)
}

/**
 * The seats a drafted player can take, from the league's roster template: starters and bench. Reserve,
 * taxi and devy seats are not filled by the draft. A bench row with no positions listed takes anyone.
 */
export function auctionRosterSlots(templateSlots: readonly TemplateSlot[]): AuctionRosterSlot[] {
  const out: AuctionRosterSlot[] = []
  for (const slot of templateSlots) {
    const allowed = (slot.allowedPositions ?? []).map((p) => normalizeToken(String(p))).filter(Boolean)
    const starters = Math.max(0, Math.floor(slot.starterCount ?? 0))
    const bench = Math.max(0, Math.floor(slot.benchCount ?? 0))
    if (starters > 0 && allowed.length > 0) out.push({ allowedPositions: allowed, count: starters, starter: true })
    if (bench > 0) out.push({ allowedPositions: allowed.length > 0 ? allowed : [ANY], count: bench, starter: false })
  }
  return out
}

function fits(tokens: readonly string[], slot: AuctionRosterSlot): boolean {
  return slot.allowedPositions.includes(ANY) || tokens.some((t) => slot.allowedPositions.includes(t))
}

/** Starting seats before bench seats, and the seat with the fewest takers first. */
function seatOrder(a: AuctionRosterSlot, b: AuctionRosterSlot): number {
  if (a.starter !== b.starter) return a.starter ? -1 : 1
  const width = (s: AuctionRosterSlot) => (s.allowedPositions.includes(ANY) ? Number.MAX_SAFE_INTEGER : s.allowedPositions.length)
  return width(a) - width(b)
}

/** The seats still empty after the team's players are seated, players with the fewest options first. */
export function openRosterSeats(slots: readonly AuctionRosterSlot[], ownPositions: readonly string[]): AuctionRosterSlot[] {
  const open = slots.map((slot) => ({ ...slot }))
  const options = (tokens: string[]) => open.filter((slot) => slot.count > 0 && fits(tokens, slot)).sort(seatOrder)
  const players = ownPositions.map(positionTokens).sort((a, b) => options(a).length - options(b).length)
  for (const tokens of players) {
    const seat = options(tokens)[0]
    if (seat) seat.count -= 1
  }
  return open.filter((slot) => slot.count > 0)
}

export type RosterRoom = 'starter' | 'bench' | 'none'

/**
 * Where a player of this position would sit on this team: an open starting seat, a bench seat, or
 * nowhere. `none` covers a position the league's roster does not use and a position that is full while
 * other seats are still empty. When every listed seat is taken but the draft still has rounds left,
 * the extra player counts as bench depth for a position the roster uses.
 */
export function rosterRoomFor(position: string | null | undefined, slots: readonly AuctionRosterSlot[], ownPositions: readonly string[]): RosterRoom {
  const tokens = positionTokens(position)
  if (tokens.length === 0 || slots.length === 0) return 'none'
  if (!slots.some((slot) => fits(tokens, slot))) return 'none'
  const open = openRosterSeats(slots, ownPositions)
  if (open.length === 0) return 'bench'
  const seat = open.filter((slot) => fits(tokens, slot)).sort(seatOrder)[0]
  if (!seat) return 'none'
  return seat.starter ? 'starter' : 'bench'
}

/** Where a player sits in the room's market: a star, an ordinary starter, or depth. */
export type MarketTier = 'star' | 'core' | 'depth'

/** `rank` is 0-based in market (ADP) order among the players still available. */
export function marketTier(rank: number | null | undefined, teamCount: number): MarketTier {
  if (rank == null || !Number.isFinite(rank) || rank < 0) return 'depth'
  const teams = Math.max(1, Math.floor(teamCount))
  if (rank < teams) return 'star'
  return rank < teams * 4 ? 'core' : 'depth'
}

export type NominationStyle = 'target' | 'drain' | 'sleeper' | 'need'

export type AuctionTemperament = {
  /** The share of the room's price it pays for an ordinary player. Under 1 is a bargain hunter. */
  valueFactor: number
  /** Multiplies the price of a star. */
  starFactor: number
  /** Multiplies the price of depth players the room is not paying for. */
  sleeperFactor: number
  /** How strongly roster need moves the price. */
  needWeight: number
  /** The largest share of its legal maximum it puts on one player. Low spreads the budget. */
  maxShare: number
  /** Opens with a large bid on a player it wants, instead of the minimum raise. */
  opensBig: boolean
  nomination: NominationStyle
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
/** A whole dollar amount of at least $1; $1 for anything unreadable. */
const dollars = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1)
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * The manager identity as an auction temperament. Read from the profile's existing traits; the few
 * named cases are personalities whose whole point is a price stance.
 *
 *   risk      upside seekers pay more and put more on one player; safe ones pay less and spread out.
 *   fairness  a tough dealer stops below the room's price; an easy one goes past it.
 *   horizon   win-now pays up for stars; a rebuild does not.
 *   activity  a busy, bold manager opens big.
 */
export function auctionTemperament(profile: ChimmyAuctionProfile): AuctionTemperament {
  const patient = profile.fairness >= FAIRNESS.tough
  const cautious = profile.risk <= -0.4
  const winNow = profile.horizon < 0 || profile.personality === 'WIN_NOW_VETERAN'

  const valueFactor = clamp(1 + 0.1 * profile.risk - (profile.fairness - FAIRNESS.even) * 1.5, 0.75, 1.2)

  let starFactor = 1 + 0.15 * Math.max(0, -profile.horizon) - 0.1 * Math.max(0, profile.horizon)
  let sleeperFactor = 1
  let needWeight = 1
  switch (profile.personality) {
    case 'WIN_NOW_VETERAN': starFactor += 0.15; break
    case 'BEST_PLAYER_AVAILABLE': starFactor += 0.2; needWeight = 0.4; break
    case 'UPSIDE_SWINGER': starFactor += 0.1; break
    case 'ADP_VALUE_HUNTER': starFactor -= 0.1; sleeperFactor = 1.1; break
    case 'YOUTH_DYNASTY_UPSIDE': sleeperFactor = 1.1; break
    case 'CONTRARIAN_CHAOS': starFactor -= 0.2; sleeperFactor = 1.3; break
    case 'NEED_BASED': needWeight = 1.6; break
    default: break
  }
  if (cautious) starFactor -= 0.05

  const opensBig = !patient && !cautious && (winNow || (profile.activity === 'busy' && profile.risk >= 0.5))
  const nomination: NominationStyle =
    profile.personality === 'CONTRARIAN_CHAOS' ? 'sleeper' : patient || cautious ? 'drain' : opensBig ? 'target' : 'need'

  return {
    valueFactor: round2(valueFactor),
    starFactor: round2(clamp(starFactor, 0.7, 1.4)),
    sleeperFactor,
    needWeight,
    maxShare: round2(clamp(0.45 + 0.25 * profile.risk, 0.2, 0.7)),
    opensBig,
    nomination,
  }
}

export type ChimmyAuctionTeam = {
  rosterId: string
  /** Budget left. */
  budget: number
  /** Roster spots still to fill: the draft's rounds minus the team's picks, the bid engine's own rule. */
  openSpots: number
  /** Positions of every player already on the team's board, keepers included. */
  ownPositions: readonly string[]
  /** Whether the league's position limits leave this team room for one more there. Absent: no limits. */
  withinLimits?: (position: string) => boolean
  profile: ChimmyAuctionProfile
  /** False when Chimmy is switched off for the team, or the team has a manager of its own. */
  enabled: boolean
}

/** Where a player would sit on this team, or `none` when the league's position limits leave no room for him. */
export function teamRoomFor(team: Pick<ChimmyAuctionTeam, 'ownPositions' | 'withinLimits'>, position: string, slots: readonly AuctionRosterSlot[]): RosterRoom {
  if (team.withinLimits && !team.withinLimits(position)) return 'none'
  return rosterRoomFor(position, slots, team.ownPositions)
}

export type AuctionLot = {
  playerName: string
  position: string
  /** The room's price for the player. */
  value: number
  tier: MarketTier
  /** True for a player already drafted, kept, or on a league roster: never bid on. */
  unavailable?: boolean
}

/** The most a team may legally bid: its budget less the minimum for every other empty spot. */
export function maxLegalBid(budget: number, openSpots: number, minBid: number): number {
  if (!(budget > 0) || openSpots <= 0) return 0
  return Math.floor(budget - Math.max(0, openSpots - 1) * Math.max(0, minBid))
}

/** The multiple of the room's price this team pays for this player. Always between 0.3 and 1.5. */
export function priceFactor(args: { temperament: AuctionTemperament; profile: ChimmyAuctionProfile; lot: Pick<AuctionLot, 'position' | 'tier'>; room: RosterRoom }): number {
  const { temperament: t, lot, room } = args
  const tierFactor = lot.tier === 'star' ? t.starFactor : lot.tier === 'depth' ? t.sleeperFactor : 1
  const needFactor = room === 'starter' ? 1 + 0.12 * t.needWeight : Math.max(0.4, 1 - 0.25 * t.needWeight)
  const bias = positionTokens(lot.position).reduce((best, token) => {
    const b = positionBiasFor(args.profile, token)
    return Math.abs(b) > Math.abs(best) ? b : best
  }, 0)
  return round2(clamp(t.valueFactor * tierFactor * needFactor * (1 + bias), 0.3, 1.5))
}

/**
 * The highest bid this team will make on this player, or 0 when it will not bid at all. Never above
 * the legal maximum, so at least $min stays for every other empty roster spot.
 */
export function bidCeiling(args: { team: ChimmyAuctionTeam; lot: AuctionLot; slots: readonly AuctionRosterSlot[]; minBid: number }): number {
  const { team, lot } = args
  const minBid = dollars(args.minBid)
  if (!team.enabled || lot.unavailable || team.openSpots <= 0) return 0
  const room = teamRoomFor(team, lot.position, args.slots)
  if (room === 'none') return 0
  const legal = maxLegalBid(team.budget, team.openSpots, minBid)
  if (legal < minBid) return 0
  const temperament = auctionTemperament(team.profile)
  const price = Math.max(minBid, Math.round(Math.max(0, lot.value) * priceFactor({ temperament, profile: team.profile, lot, room })))
  // Spread: no more than its share on one player, but always at least an even split of what is left.
  const spread = Math.max(Math.floor(legal * temperament.maxShare), Math.floor(team.budget / team.openSpots))
  return Math.max(0, Math.min(legal, spread, price))
}

export type ChimmyBidPass = 'off' | 'unavailable' | 'holds_high_bid' | 'roster_full' | 'position_full' | 'no_budget' | 'over_ceiling'

export type ChimmyBidDecision =
  | { action: 'bid'; amount: number; ceiling: number }
  | { action: 'pass'; reason: ChimmyBidPass; ceiling: number }

/**
 * One team's answer to the open lot. `minNextBid` is the lowest bid the engine would accept now.
 * A team that opens big jumps to 60% of its ceiling on a player it wants; everyone else raises by the
 * minimum.
 */
export function decideChimmyBid(args: {
  team: ChimmyAuctionTeam
  lot: AuctionLot
  slots: readonly AuctionRosterSlot[]
  currentBid: number
  currentBidderRosterId: string | null
  minNextBid: number
  minBid: number
}): ChimmyBidDecision {
  const { team, lot } = args
  const pass = (reason: ChimmyBidPass, ceiling = 0): ChimmyBidDecision => ({ action: 'pass', reason, ceiling })
  if (!team.enabled) return pass('off')
  if (lot.unavailable) return pass('unavailable')
  if (args.currentBidderRosterId === team.rosterId) return pass('holds_high_bid')
  if (team.openSpots <= 0) return pass('roster_full')
  if (teamRoomFor(team, lot.position, args.slots) === 'none') return pass('position_full')
  const minBid = dollars(args.minBid)
  const next = Math.max(minBid, Math.ceil(args.minNextBid))
  if (maxLegalBid(team.budget, team.openSpots, minBid) < next) return pass('no_budget')
  const ceiling = bidCeiling({ team, lot, slots: args.slots, minBid })
  if (next > ceiling) return pass('over_ceiling', ceiling)
  const jump = auctionTemperament(team.profile).opensBig ? Math.ceil(ceiling * 0.6) : 0
  return { action: 'bid', amount: Math.min(ceiling, Math.max(next, jump)), ceiling }
}

export type PlannedChimmyBid = { rosterId: string; amount: number; ceiling: number }

/**
 * One round of bidding on the open lot: each team answers once, lowest ceiling first, so the team that
 * values the player most ends the round holding the bid. Each bid raises the price the next team sees.
 * The round is finite and the price never passes the second-highest ceiling by more than one raise.
 */
export function planChimmyBidRound(args: {
  teams: readonly ChimmyAuctionTeam[]
  lot: AuctionLot
  slots: readonly AuctionRosterSlot[]
  currentBid: number
  currentBidderRosterId: string | null
  minBid: number
  minIncrement: number
}): PlannedChimmyBid[] {
  const minBid = dollars(args.minBid)
  const increment = dollars(args.minIncrement)
  const order = args.teams
    .map((team) => ({ team, ceiling: bidCeiling({ team, lot: args.lot, slots: args.slots, minBid }) }))
    .filter((row) => row.ceiling > 0)
    .sort((a, b) => a.ceiling - b.ceiling || a.team.rosterId.localeCompare(b.team.rosterId))
  let currentBid = Math.max(0, args.currentBid)
  let holder = args.currentBidderRosterId
  const bids: PlannedChimmyBid[] = []
  const seen = new Set<string>()
  for (const { team } of order) {
    if (seen.has(team.rosterId)) continue
    seen.add(team.rosterId)
    const decision = decideChimmyBid({
      team,
      lot: args.lot,
      slots: args.slots,
      currentBid,
      currentBidderRosterId: holder,
      minNextBid: currentBid > 0 ? currentBid + increment : minBid,
      minBid,
    })
    if (decision.action !== 'bid') continue
    bids.push({ rosterId: team.rosterId, amount: decision.amount, ceiling: decision.ceiling })
    currentBid = decision.amount
    holder = team.rosterId
  }
  return bids
}

export type NominationCandidate<T> = { player: T; position: string; value: number; tier: MarketTier }

/**
 * Who a Chimmy team puts up for bid. Candidates are the available players in market order, best first.
 *
 *   target   the player it would pay the most for (a bold or win-now manager names its man).
 *   drain    the most expensive player it has no starting spot for, so other teams spend on him.
 *   sleeper  the best depth-tier player it has room for (the wildcard looks where the room is not).
 *   need     the best player for an open starting spot.
 *
 * A nomination opens with the nominator's own minimum bid, so it never names a player its roster
 * cannot hold while one it can hold is available. Null when there is no candidate at all.
 */
export function chooseChimmyNomination<T>(args: {
  team: ChimmyAuctionTeam
  candidates: readonly NominationCandidate<T>[]
  slots: readonly AuctionRosterSlot[]
  minBid: number
}): { player: T; style: NominationStyle } | null {
  const { team, candidates } = args
  if (candidates.length === 0) return null
  const temperament = auctionTemperament(team.profile)
  const minBid = dollars(args.minBid)
  // A team that cannot win the player (no spot or no money) only chooses whom the room pays for.
  if (team.openSpots <= 0 || maxLegalBid(team.budget, team.openSpots, minBid) < minBid) {
    return { player: [...candidates].sort((a, b) => b.value - a.value)[0]!.player, style: 'drain' }
  }
  const rows = candidates.map((c, index) => {
    const room = teamRoomFor(team, c.position, args.slots)
    const price = room === 'none' ? 0 : c.value * priceFactor({ temperament, profile: team.profile, lot: c, room })
    return { c, index, room, price }
  })
  const holdable = rows.filter((r) => r.room !== 'none')
  if (holdable.length === 0) return { player: candidates[0]!.player, style: 'need' }
  const best = (list: typeof rows, score: (r: (typeof rows)[number]) => number) =>
    [...list].sort((a, b) => score(b) - score(a) || a.index - b.index)[0]
  const starters = holdable.filter((r) => r.room === 'starter')
  const byNeed = best(starters.length ? starters : holdable, (r) => r.c.value)!

  if (temperament.nomination === 'target') {
    return { player: best(holdable, (r) => r.price)!.c.player, style: 'target' }
  }
  if (temperament.nomination === 'drain') {
    // Only worth it for a player the room will pay real money for.
    const pricey = holdable.filter((r) => r.room === 'bench' && r.c.value >= minBid * 3)
    const pick = best(pricey, (r) => r.c.value)
    if (pick) return { player: pick.c.player, style: 'drain' }
  }
  if (temperament.nomination === 'sleeper') {
    const depth = holdable.filter((r) => r.c.tier === 'depth')
    const pick = best(depth, (r) => r.price)
    if (pick) return { player: pick.c.player, style: 'sleeper' }
  }
  return { player: byNeed.c.player, style: 'need' }
}
