/**
 * The wire shape of a Chimmy scenario comparison — client-safe, no server imports.
 *
 * Kept apart from the resolvers (which are `server-only`) because the /core drawer renders
 * `meta.scenario` and must be able to name its type without pulling a resolver into a client
 * bundle.
 *
 * Three kinds (Chimmy brief item 8): a trade, a waiver add/drop, and a start/sit. `kind` is optional
 * on the trade shape only because trade scenarios shipped before the other two; a scenario without
 * a kind IS a trade.
 */

// Client-safe: this module imports types and one string constant, nothing else.
import type { TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'
import type { TradeDivisionImpact } from '@/lib/decision-os/trade/tradeGrade'
import { LEAGUE_WEEK_UNIT } from '@/lib/decision-os/trade/rosterImpactSummary'

export type ScenarioPlayer = { playerId: string; name: string; position: string | null }

/**
 * The league's roster ids are the provider's own (Fleaflicker / MFL / Fantrax / Yahoo —
 * `isForeignIdSpace`), so the canonical world carries every roster empty. Checked before any
 * roster-dependent refusal: "X is not on your roster" would be a false claim about the team.
 */
export type RosterIdsUnreadable = 'roster_ids_unreadable'

export type TradeScenarioUnresolvedReason =
  | 'no_league_world'
  | 'no_viewer_roster'
  | RosterIdsUnreadable
  | 'includes_picks'
  | 'pick_unclear'
  | 'pick_season_unclear'
  | 'pick_season_past'
  | 'pick_partner_unclear'
  | 'players_not_rostered'
  | 'ambiguous_player'
  | 'sides_unclear'
  | 'multiple_partners'
  | 'evaluation_failed'

export type TradeScenarioLineup = {
  before: number
  after: number
  delta: number
  unit: string
}

/** A literal `false`, so a renderer cannot mistake an absent number for a computed one. */
export type PlayoffOddsNotComputed = { available: false; reason: string }
export type TradePlayoffEstimate = {
  available: true
  reason: string
  before: number
  after: number
  delta: number
  iterations: number
  computedAt: string
}

/**
 * The unit of every lineup number on every card — trade, waiver and start/sit: that week's
 * projection, re-scored under the league's OWN rules. Defined once, in the client-safe wire module
 * of the trade evaluator, and re-exported here (the trade lineup moved onto this basis 2026-09-17).
 */
export { LEAGUE_WEEK_UNIT }

/** Why the waiver and start/sit kinds refuse before touching any player. */
type LeagueWeekRefusal = 'sport_not_supported' | 'no_scoring_rules' | 'no_projection_week' | 'no_league_projections'

/** Which week's projection feed a waiver or start/sit number came from. */
export type ScenarioWeek = { season: string; week: number }

export type ReadyTradeScenario = {
  kind?: 'trade'
  status: 'ready'
  give: ScenarioPlayer[]
  get: ScenarioPlayer[]
  partnerTeamName: string
  /**
   * A 3- or 4-team trade: each other team and what it sends the viewer. Absent on a two-team trade. Only the
   * viewer's side is graded then (`value.partnerGrade` is null) — where the viewer's players go is not known.
   */
  partners?: Array<{ teamName: string; sends: ScenarioPlayer[] }>
  recommendation?: { action: string; explanation: string }
  leagueAdvice?: TradeAdvice
  competitiveContext?: { wins: number; losses: number; ties: number; rank: number | null }
  /** The league's trade deadline, in one sentence (`tradeDeadlineAdviceLine`), when it has one. */
  tradeDeadline?: string | null
  unpricedExcluded?: number
  depthChanges?: Array<{ position: string; before: number; after: number }>
  playerAges?: Array<{ name: string; age: number; side: 'give' | 'get' }>
  /**
   * How many draft picks the trade carried. Picks appear in `give` / `get` as entries named like
   * "2027 1st-round pick" with no position; this count lets a renderer add the pricing caveat.
   * Absent on scenarios sent before picks were supported.
   */
  picks?: number
  value: {
    given: number | null
    received: number | null
    delta: number | null
    grade: string | null
    coveragePct: number
    coverageStatus: 'complete' | 'partial' | 'blocked'
    /** The one grade's label ("Slightly favors you") — absent on scenarios sent before 2026-09-24. */
    label?: string | null
    /** The chart the values are on, in words. */
    basis?: string | null
    /** Why there is no grade, when there is none. */
    withheld?: string | null
    divisionImpacts?: readonly TradeDivisionImpact[]
    /** The other team's letter for the same deal: for their own team when `partnerForTheirTeam`, else on league value. */
    partnerGrade?: string | null
    partnerForTheirTeam?: boolean
    /** Why contending or rebuilding moved each team's letter, verbatim from the grade. */
    standingNotes?: { you?: string; partner?: string } | null
    /**
     * Set when `grade` is the YOUR-TEAM letter (league value adjusted for the viewer's roster need,
     * 2026-10-10): the same deal's league-value letter, which trade history shows.
     */
    marketGrade?: string | null
    /**
     * Why values moved, as MEASURED from completed trades on AllFantasy (`marketEvidenceOf`): one line per asset and
     * fact, verbatim from the grade — e.g. "Puka Nacua: AllFantasy trade market +6%: what managers actually paid…".
     * Empty when nothing in the grade came from the trade market. Absent on scenarios sent before 2026-11-22.
     */
    marketEvidence?: string[]
    adjustmentReasons?: string[]
    pickEvidence?: string[]
  }
  /**
   * The saved evaluation receipt (`evaluateTrade`), so a reply can point at the one record every
   * surface reads. Null when the receipt could not be saved (e.g. before the receipts migration).
   * Absent on scenarios sent before 2026-09-27.
   */
  receiptId?: string | null
  lineup: TradeScenarioLineup | null
  /** The week `lineup` is for (`LEAGUE_WEEK_UNIT`); absent on scenarios sent before 2026-09-17. */
  lineupWeek?: number | null
  /** Why `lineup` is null — the evaluator's own blocked reason, verbatim when it gave one. */
  lineupUnavailable: string | null
  playoffOdds: PlayoffOddsNotComputed | TradePlayoffEstimate
}

export type TradeScenario =
  | ReadyTradeScenario
  | { status: 'unresolved'; reason: TradeScenarioUnresolvedReason; detail: string }

/* ── Waiver add / drop ─────────────────────────────────────────────────────────────────────── */

export type WaiverScenarioUnresolvedReason =
  | 'no_league_world'
  | 'no_viewer_roster'
  | RosterIdsUnreadable
  | 'add_not_found'
  | 'add_unavailable'
  | 'add_rostered'
  | 'drop_not_on_roster'
  | 'ambiguous_player'
  | LeagueWeekRefusal

export type ReadyWaiverScenario = {
  kind: 'waiver'
  status: 'ready'
  /** `points` is this week, under the league's rules (`LEAGUE_WEEK_UNIT`); null when unpriced. */
  add: ScenarioPlayer & { points: number | null }
  drop: (ScenarioPlayer & { points: number | null }) | null
  week: ScenarioWeek
  /** Whether the reader named the move, or it is the waiver engine's top claim for them. */
  source: 'named' | 'engine_top_claim'
  lineup: TradeScenarioLineup | null
  lineupUnavailable: string | null
  /** Present only when the engine proposed the move — its own score and bid, not ours. */
  engine: { compositeScore: number | null; faabBid: number | null } | null
  /** No drop was named, so whether the roster has room was NOT checked. */
  rosterRoomUnchecked: boolean
  /** Starting slots nobody priced can fill — both totals leave them out. */
  unfilledSlots: string[]
  playoffOdds: PlayoffOddsNotComputed
}

export type WaiverScenario =
  | ReadyWaiverScenario
  | { kind: 'waiver'; status: 'unresolved'; reason: WaiverScenarioUnresolvedReason; detail: string }

/* ── Start / sit ───────────────────────────────────────────────────────────────────────────── */

export type StartSitScenarioUnresolvedReason =
  | 'unavailable_player'
  | 'players_locked'
  | 'no_league_world'
  | 'no_viewer_roster'
  | RosterIdsUnreadable
  | 'players_not_on_roster'
  | 'ambiguous_player'
  | 'unpriced_player'
  | 'unknown_slots'
  | 'no_starting_slot'
  | LeagueWeekRefusal

export type StartSitOption = ScenarioPlayer & {
  /** This week, under the league's rules (`LEAGUE_WEEK_UNIT`). */
  points: number
  /** In the best lineup this roster can field with both players available. */
  inBestLineup: boolean
  /**
   * Best starting total with THIS player in a starting slot and the other option benched. Not "the
   * best lineup without the other one", which can start a third player and so measure nothing asked.
   */
  lineupIfStarted: number
}

export type ReadyStartSitScenario = {
  kind: 'start_sit'
  status: 'ready'
  options: [StartSitOption, StartSitOption]
  unit: typeof LEAGUE_WEEK_UNIT
  week: ScenarioWeek
  /**
   * False when the question does not actually choose between them: both fit in the best lineup, or
   * neither does. The card and the prompt say which.
   */
  contested: boolean
  /** The option in the best lineup when `contested`; null otherwise. */
  startPlayerId: string | null
  /** `lineupIfStarted` of the pick minus that of the other; null when not contested. */
  delta: number | null
  /** Active rostered players left out of the lineup maths because nothing prices them this week. */
  unpricedExcluded: number
  /** Starting slots nobody priced can fill — every total leaves them out. */
  unfilledSlots: string[]
  playoffOdds: PlayoffOddsNotComputed
}

export type StartSitScenario =
  | ReadyStartSitScenario
  | { kind: 'start_sit'; status: 'unresolved'; reason: StartSitScenarioUnresolvedReason; detail: string }

/** Any scenario the drawer can render. */
export type ReadyChimmyScenario = ReadyTradeScenario | ReadyWaiverScenario | ReadyStartSitScenario

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isPlayer = (v: unknown): v is ScenarioPlayer =>
  Boolean(v) && typeof (v as ScenarioPlayer).playerId === 'string' && typeof (v as ScenarioPlayer).name === 'string'

/**
 * A `meta.scenario` the drawer may render, or null. Only well-formed READY shapes pass — a card that
 * renders a half-shaped object would print "undefined" into a number cell, and a wrong number is worse
 * than no card.
 */
export function readReadyScenario(value: unknown): ReadyChimmyScenario | null {
  if (!value || typeof value !== 'object') return null
  const s = value as Record<string, unknown>
  if (s.status !== 'ready') return null
  const kind = s.kind ?? 'trade'
  if (kind === 'trade') {
    return Array.isArray(s.give) && Array.isArray(s.get) && s.give.every(isPlayer) && s.get.every(isPlayer)
      ? (value as ReadyTradeScenario)
      : null
  }
  // Both cards print `playoffOdds.reason`; without it they would throw rather than render.
  const hasOddsRow = Boolean(s.playoffOdds) && typeof (s.playoffOdds as PlayoffOddsNotComputed).reason === 'string'
  // …and both print the week their numbers are for.
  const hasWeek = Boolean(s.week) && isNum((s.week as ScenarioWeek).week)
  if (kind === 'waiver') {
    return hasOddsRow && hasWeek && isPlayer(s.add) && (s.drop == null || isPlayer(s.drop)) ? (value as ReadyWaiverScenario) : null
  }
  if (kind === 'start_sit') {
    const options = s.options
    return hasOddsRow &&
      hasWeek &&
      Array.isArray(options) &&
      options.length === 2 &&
      options.every((o) => isPlayer(o) && isNum((o as StartSitOption).points) && isNum((o as StartSitOption).lineupIfStarted))
      ? (value as ReadyStartSitScenario)
      : null
  }
  return null
}
