/**
 * Minimal shapes for Fleaflicker public API (`FetchLeagueStandings`, `FetchLeagueRosters`).
 * Full API surface: https://www.fleaflicker.com/api-docs/index.html
 */

export type FleaflickerSport = 'NFL' | 'MLB' | 'NBA' | 'NHL'

type FleaflickerProPlayer = {
  id: number
  nameFull?: string
  position?: string
  nameShort?: string
  /** The player's NFL club (`MIN`), `FA` for a free agent. In the committed roster fixtures. */
  proTeamAbbreviation?: string
  /**
   * Present ONLY when the request sends `external_id_type=SPORTRADAR`.
   *
   * 🛑 `type` IS DECLARED OPTIONAL BECAUSE THE WIRE DOES NOT SEND IT. Fleaflicker's
   * Swagger schema says `ExternalIdMapping { type, id }`; every entry observed (761/761
   * rostered players, 80/80 draft picks) carries only `id`. A reader requiring
   * `type === 'SPORTRADAR'` matches nothing — see G-11 in contracts/fleaflicker.
   */
  externalIds?: Array<{ id?: string | null; type?: string | null }>
}

type FleaflickerRosterPlayer = {
  proPlayer: FleaflickerProPlayer
}

type FleaflickerTeamStub = {
  id: number
  name: string
  logoUrl?: string | null
  waiverAcquisitionBudget?: { value?: number } | null
  recordOverall?: {
    wins?: number
    losses?: number
    ties?: number
    /**
     * ⚠ FLEAFLICKER PUBLISHES A REAL RANK AND THIS ADAPTER IGNORED IT. It sits on
     * `recordOverall`, not on the team, which is why it was missed — the mapper read
     * `recordOverall.wins`/`.losses` and stopped there. Confirmed in
     * `contracts/fleaflicker/fixtures/scoreboard.NFL.2021.week16.json`:
     * `recordOverall.rank = 2` alongside `recordDivision.rank` and
     * `recordPostseason.rank`.
     */
    rank?: number
  }
  pointsFor?: { value?: number }
  pointsAgainst?: { value?: number }
  roto?: {
    overallRank?: number
    points?: { value?: number }
    statValues?: Array<{
      category?: { id?: number; abbreviation?: string; nameSingular?: string }
      value?: { value?: number }
      rank?: number
      rotoPoints?: { value?: number }
    }>
  }
  owners?: Array<{ id: number; displayName?: string }>
  initials?: string
}

type FleaflickerLeagueCore = {
  id: number
  name: string
  logoUrl?: string | null
  description?: string | null
  size?: number
  capacity?: number
  maxKeepers?: number | null
  waiverType?: string | null
  defaultWaiverBudget?: number | null
  rosterRequirements?: {
    rosterSize?: number
    starterCount?: number
    benchCount?: number
    positions?: Array<{ label?: string; group?: string; start?: number }>
  }
}

export type FleaflickerStandingsResponse = {
  season: number
  league: FleaflickerLeagueCore
  divisions: Array<{
    id: number
    name: string
    teams: FleaflickerTeamStub[]
  }>
}

export type FleaflickerRostersResponse = {
  rosters: Array<{
    team: FleaflickerTeamStub
    players: FleaflickerRosterPlayer[]
  }>
}

export type FleaflickerImportPayload = {
  finalWeekComplete?: boolean
  sport: FleaflickerSport
  season: number
  standings: FleaflickerStandingsResponse
  rosters: FleaflickerRostersResponse
  /**
   * `FetchLeagueRules`, when it answered. NULL means the call failed and the
   * import continued without scoring rules — an enrichment, never a reason to
   * fail an import that could already read standings and rosters.
   */
  rules?: FleaflickerRulesResponse | null
  /**
   * `FetchLeagueDraftBoard`, when it answered. Same soft-failure contract as
   * `rules`: NULL means the call failed and the import continued without draft
   * history.
   *
   * 🛑 AN EMPTY OBJECT IS NOT NULL AND MUST NOT BE COLLAPSED INTO ONE. Fleaflicker
   * answers `{}` under HTTP 200 for a season with no board, and that is a real
   * answer — "no draft this season" — not a failure. `null` means we could not
   * ask; `{}` means we asked and there is none. The adapter reports those as
   * different coverage states, so flattening them here would erase the
   * distinction before anything could act on it.
   */
  draftBoard?: FleaflickerDraftBoardResponse | null
  /** Explicit provider transaction feed. Null means the optional call failed. */
  transactions?: FleaflickerTransactionsResponse | null
  /**
   * `FetchRoster` per team id — the only source of who STARTS. FetchLeagueRosters is composition
   * only. A team whose call failed maps to `null` (and a payload built before this field existed has
   * none at all): its starters are then unknown, exactly as they were before, never guessed.
   */
  lineups?: Record<string, FleaflickerRosterResponse | null>
}

/**
 * `FetchRoster` — one team's lineup for one scoring period.
 *
 * Captured 2026-09-28: contracts/fleaflicker/fixtures/roster.NFL.2021.week1.team1371776.json.
 * Two things the vendor docs get wrong, both measured on that capture:
 *   - the player is `leaguePlayer` (camelCase), not the documented `league_player`;
 *   - the BENCH group carries NO `group` key at all. Only START / INJURED / TAXI name themselves,
 *     so "no group" means bench and must never be read as "unknown, skip".
 * An EMPTY slot has no `leaguePlayer` (the captured team started week 1 with its QB slot empty).
 */
type FleaflickerRosterGroupName = 'START' | 'INJURED' | 'TAXI' | 'BENCH'

export type FleaflickerRosterResponse = {
  groups?: Array<{
    group?: FleaflickerRosterGroupName | string
    slots?: Array<{
      position?: { label?: string; group?: string; start?: number }
      leaguePlayer?: { proPlayer?: { id?: number } }
    }>
  }>
  lineupPeriod?: { ordinal?: number; low?: { season?: number } }
}

type FleaflickerActivityTradeType =
  | 'TRADE_ACCEPTED'
  | 'TRADE_ACCEPTED_FINAL'
  | 'TRADE_CANCELLED'
  | 'TRADE_EXECUTION_DELAYED'
  | 'TRADE_INVALIDATED'
  | 'TRADE_MESSAGE'
  | 'TRADE_PROPOSED'
  | 'TRADE_REJECTED'
  | 'TRADE_REJECTED_MESSAGE'
  | 'TRADE_TO_REVIEW'
  | 'TRADE_VETOED'

type FleaflickerActivityItem = {
  timeEpochMilli?: string | number | null
  trade?: {
    tradeId?: number | null
    type?: FleaflickerActivityTradeType | string | null
    team?: FleaflickerTeamStub | null
    description?: string | null
  } | null
  transaction?: {
    type?: string | null
    player?: { proPlayer?: FleaflickerProPlayer | null } | null
    draftPick?: { season?: number | null; round?: number | null } | null
    team?: FleaflickerTeamStub | null
    bidAmount?: number | null
    tradeId?: number | null
  } | null
}

export type FleaflickerTransactionsResponse = {
  items?: FleaflickerActivityItem[] | null
  resultOffsetNext?: number | null
  resultTotal?: number | null
}

/**
 * `FetchLeagueDraftBoard` — the draft board, in whichever of its two shapes.
 *
 * 🛑 THE ENVELOPE VARIES AND THE SEASON IS NOT THE RULE. One league, requests
 * identical but for the season: 2019 returned `{draftOrder, rows, rosters}`, 2020
 * returned `{orderedSelections}`, 2021 returned `{}`. All HTTP 200. Both shapes
 * carry the SAME cell, which is why one mapper serves both — branch on which key
 * is present, never on the year. See G-10 in contracts/fleaflicker/GAPS.md.
 */
export type FleaflickerDraftBoardResponse = {
  rows?: Array<{ round?: number | null; cells?: FleaflickerDraftCellRaw[] | null }> | null
  orderedSelections?: FleaflickerDraftCellRaw[] | null
  draftOrder?: unknown
  rosters?: unknown
}

/** One selection. Identical in both envelopes. */
type FleaflickerDraftCellRaw = {
  team?: { id?: number | null; name?: string | null } | null
  player?: { proPlayer?: FleaflickerProPlayer | null } | null
  /** ⚠ `slot.slot` is the pick WITHIN the round; `slot.overall` is the overall one. */
  slot?: { round?: number | null; slot?: number | null; overall?: number | null } | null
}

/**
 * `FetchLeagueScoreboard` — the weekly matchup feed.
 *
 * Shape observed from committed fixtures, NOT from the vendor's docs:
 * `contracts/fleaflicker/fixtures/scoreboard.NFL.2021.week1.json` (a played
 * regular-season week), `...2021.week16.json` (the championship week, which
 * carries a DIFFERENT flag set) and `scoreboard.NFL.json` (a league with no
 * schedule generated yet, which has no `games` key at all).
 *
 * 🛑 EVERY `is*` FLAG IS OPTIONAL BECAUSE A FALSE BOOLEAN IS OMITTED, NOT SENT
 * AS `false`. Proven per-row inside one payload: in season 2021 period 14 the
 * first two games carry `isPlayoffs: true` with no `isConsolation` key, and the
 * remaining four carry `isConsolation: true` with no `isPlayoffs` key.
 *
 * The consequence that decides code: `game.isFinalScore === false` IS NEVER
 * TRUE. An unplayed game omits the key. Test `=== true`; treat absence as
 * not-final. `true` is the literal type on purpose — it makes `=== false` a
 * compile error rather than a silent dead branch.
 */
type FleaflickerScoreboardTeam = {
  id: number
  name?: string
}

export type FleaflickerScoreboardGame = {
  id: number
  home: FleaflickerScoreboardTeam
  away: FleaflickerScoreboardTeam
  /**
   * A side that has not scored yet carries `score: { formatted: "0" }` with NO `value` (observed
   * in-progress, fixtures/scoreboard.NFL.2026.live.json) — zero is omitted like `false` is. A week
   * that has not STARTED is still unobserved (G-05(b)), so this stays optional both levels down.
   */
  homeScore?: { score?: { value?: number; formatted?: string } } | null
  awayScore?: { score?: { value?: number; formatted?: string } } | null
  /** Observed values only. A TIE WAS NOT OBSERVED — do not add a third from memory. */
  homeResult?: string
  awayResult?: string
  isFinalScore?: true
  /** Present on every game of the current week once it has started; never together with `isFinalScore` in a capture. */
  isInProgress?: true
  isDivisional?: true
  isPlayoffs?: true
  isConsolation?: true
  isChampionshipGame?: true
  isThirdPlaceGame?: true
}

type FleaflickerSchedulePeriod = {
  ordinal?: number
  value?: number
  low?: {
    ordinal?: number
    /**
     * 🛑 THE ONLY AUTHORITY FOR WHICH SEASON THE BODY ACTUALLY DESCRIBES.
     * A `season` past the league's last is silently clamped to the last one and
     * returns that season's complete, played data under HTTP 200 — league 206154
     * (last season 2021) returns byte-identical games for 2021, 2024, 2025, 2026
     * and 2099. And standings' top-level `season` echoes the REQUEST back, so
     * reading that to learn what you got is circular.
     *
     * ⚠ ABSENT ON A LEAGUE IN ITS CURRENT SEASON (fixtures/scoreboard.NFL.2026.live.json, and the
     * pre-draft scoreboard.NFL.json). Absence is not a mismatch and not a pass: the fetch service
     * then checks the request against `startEpochMilli` of the earliest period.
     */
    season?: number
    startEpochMilli?: string
  } | null
}

export type FleaflickerScoreboardResponse = {
  schedulePeriod?: FleaflickerSchedulePeriod | null
  eligibleSchedulePeriods?: FleaflickerSchedulePeriod[]
  /** ⚠ ABSENT, NOT EMPTY, before a draft. "No games key" means nothing to write yet, never a fetch failure. */
  games?: FleaflickerScoreboardGame[]
}

/**
 * `FetchLeagueRules` — the league's scoring rules and roster shape.
 *
 * Shape observed from `contracts/fleaflicker/fixtures/rules.NFL.json` (league
 * 206154), not from the vendor's docs, which name the endpoint without
 * describing its body.
 *
 * 🛑 THE OMISSION CONVENTION AGAIN, AND IT IS NOW A PATTERN ACROSS THIS API.
 * A group with NO rules omits `scoringRules` entirely rather than sending `[]` —
 * in the fixture, `Punting` carries 10 `allCategories` and no `scoringRules` key
 * at all. Likewise 14 of 19 `rosterPositions` omit `min`/`max`/`start`. The
 * scoreboard does the same with `games` and with every false boolean. Every
 * optional marker below is measured, not defensive guessing.
 */
type FleaflickerScoringCategory = {
  id: number
  abbreviation?: string
  nameSingular?: string
  namePlural?: string
}

export type FleaflickerScoringRule = {
  category: FleaflickerScoringCategory
  /** The headline number: "1" in "1 point for every 25 Passing Yards". */
  points?: { value?: number; formatted?: string }
  /** The divisor: 25 in that example. Absent on flat bonus rules. */
  forEvery?: number
  /**
   * The already-divided rate (0.04). Present only when `forEvery` is not 1 —
   * 13 of the fixture's 48 rules. Prefer this for arithmetic; use
   * `points`/`forEvery` only to render the rule the way Fleaflicker words it.
   */
  pointsPer?: { value?: number; formatted?: string }
  description?: string
  /** Position codes. See `applyToAll` before treating this as a restriction. */
  applyTo?: string[]
  /**
   * ⚠ `true` MEANS "EVERY POSITION", and `applyTo` then lists them all (10 of 10
   * in the fixture). A rule with `applyToAll: true` is NOT position-restricted,
   * so carrying its `applyTo` downstream would invent a restriction that does
   * not exist.
   */
  applyToAll?: boolean
  template?: string
  /** Threshold machinery — a banded rule (QB rating tiers, FG distance bands). */
  isBonus?: boolean
  boundLower?: number
  boundUpper?: number
  rangeType?: string
}

type FleaflickerScoringGroup = {
  label?: string
  allCategories?: FleaflickerScoringCategory[]
  /** ⚠ ABSENT, not empty, when the group has no rules. */
  scoringRules?: FleaflickerScoringRule[]
}

type FleaflickerRosterPosition = {
  label?: string
  group?: string
  eligibility?: string[]
  /** ⚠ All three absent on bench/IR/taxi/multi-eligibility slots — 14 of 19 in the fixture. */
  min?: number
  max?: number
  start?: number
}

export type FleaflickerRulesResponse = {
  rosterPositions?: FleaflickerRosterPosition[]
  groups?: FleaflickerScoringGroup[]
  numStarters?: number
  numBench?: number
  maxActive?: number
  maxRosterSize?: number
}
