import { emptyStarterSlots } from '@/lib/core-app/commissioner/health'
import { readRequiredStarterCount } from '@/lib/commissioner-hub/requiredStarters'
import { isBestBallSettings } from '@/lib/core-app/lineupMode'

/**
 * The public League Health report, as data: what one Sleeper league's own season says about whether it
 * will come back next year. Pure, so every rule here is tested without a network or a database;
 * `report.ts` does the reads.
 *
 * 🛑 COUNTS ONLY, NEVER A NAME. Anyone can type anyone's username, so this report is public by
 * construction. It says "3 of 12 teams", never which three, and carries no user id, handle or team name.
 *
 * 🛑 A CHECK WE COULD NOT RUN IS `missing`, NEVER A PASS. A league with no games, a best ball league
 * (lineups set themselves) and a week Sleeper did not answer for all say so in the reader's words.
 *
 * ⚠ THE IN-APP HEALTH SCORE IS NOT REPRODUCED HERE. That score reads synced activity and settings this
 * page does not have; showing a second percentage would only disagree with it after the import. This
 * uses the same three bands (Healthy / Worth watching / Needs attention) and shows the counts behind them.
 */

export type HealthLevel = 'good' | 'watch' | 'bad'

export type Finding =
  /** Teams that made no waiver claim, pickup or trade in the last few regular-season weeks. */
  | { key: 'quiet'; level: HealthLevel; teams: number; quiet: number; fromWeek: number; toWeek: number }
  /** Teams with nobody running them. Only ever reported when there is at least one. */
  | { key: 'open_teams'; level: HealthLevel; teams: number; open: number }
  /** Lineups that went into a week with an empty starting spot. */
  | { key: 'lineups'; level: HealthLevel; teams: number; shortTeams: number; shortLineups: number; lineups: number; fromWeek: number; toWeek: number }
  /** Completed trades this season, and how many teams took part. */
  | { key: 'trades'; level: HealthLevel; teams: number; trades: number; tradingTeams: number }
  /** Last season's managers who are still here. */
  | { key: 'returning'; level: HealthLevel; previous: number; returned: number; previousSeason: string }

export type FindingKey = Finding['key']

export type MissingReason =
  /** Sleeper did not answer for a week this check needs. */
  | 'not_loaded'
  /** Best ball: the platform sets the lineup, or the league has no moves to make. */
  | 'best_ball'
  /** Fewer than three teams still playing (an elimination league near its end). */
  | 'few_teams'
  /** The weeks were read and held no lineups. */
  | 'no_lineups'
  /** The league's first season on Sleeper: nobody to compare with. */
  | 'first_season'
  /** An elimination league run by hand: cut teams have no manager left to compare. */
  | 'cut_teams'
  /** The commissioner has trading turned off, so no trades says nothing about the league. */
  | 'trades_off'

export type MissingCheck = { key: Exclude<FindingKey, 'open_teams'>; reason: MissingReason }

export type ReportLevel = HealthLevel | 'unknown'

/** How many findings the report leads with. The brief: three real ones. */
export const FINDINGS_SHOWN = 3
/** "Lately" for the quiet and lineup checks: this many regular-season weeks, ending with the last one played. */
export const RECENT_WEEKS = 5

type Row = Record<string, unknown>

const isRow = (v: unknown): v is Row => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : [])
const text = (v: unknown): string => (v == null ? '' : String(v).trim())
function int(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) ? n : null
}
const settingsOf = (league: Row): Row => (isRow(league.settings) ? league.settings : {})

/** Sleeper sends a missing previous league as null, '' or '0'. */
export function previousLeagueId(league: Row): string | null {
  const id = text(league.previous_league_id)
  return id && id !== '0' ? id : null
}

const LAST_NFL_WEEK = 18

export type SeasonWeeks = {
  first: number
  /** The last finished week of the regular season. */
  lastRegular: number
  /** The last week anything can be filed under, playoffs included. */
  lastPlayed: number
  /** Where the "lately" window starts. */
  recentFrom: number
}

/**
 * Which weeks this league has really played. Null when it has not finished one yet.
 *
 * ⚠ THE WEEK IN PROGRESS IS NOT COUNTED. A lineup read on a Thursday still has empty spots nobody has
 * filled yet, which would read as a manager who gave up. And the window stops at the regular season:
 * in the playoffs, a team that is out has no lineup to set.
 */
export function seasonWeeks(league: Row, state: Row | null): SeasonWeeks | null {
  const settings = settingsOf(league)
  const status = text(league.status)
  if (status === 'pre_draft' || status === 'drafting') return null

  const start = int(settings.start_week)
  const first = start != null && start >= 1 && start <= LAST_NFL_WEEK ? start : 1

  const scored = int(settings.last_scored_leg)
  // Outside the regular season Sleeper's week number counts something else, so only scored weeks are used.
  const live = state && text(state.season_type) === 'regular' && text(state.season) === text(league.season)
  const currentWeek = live ? int(state.week) : null
  const finished = status === 'complete'
  let lastPlayed: number
  if (finished) lastPlayed = scored && scored > 0 ? scored : LAST_NFL_WEEK - 1
  else if (currentWeek != null) lastPlayed = scored && scored > 0 ? Math.min(scored, currentWeek - 1) : currentWeek - 1
  else lastPlayed = scored ?? 0
  lastPlayed = Math.min(lastPlayed, LAST_NFL_WEEK)

  const playoffs = int(settings.playoff_week_start)
  const lastRegular = playoffs != null && playoffs > 1 ? Math.min(lastPlayed, playoffs - 1) : lastPlayed
  if (lastRegular < first) return null
  return { first, lastRegular, lastPlayed, recentFrom: Math.max(first, lastRegular - RECENT_WEEKS + 1) }
}

/** The people on one roster: its owner and anyone who shares the team. */
function managersOf(roster: Row): string[] {
  const co = Array.isArray(roster.co_owners) ? roster.co_owners.map(text) : []
  return [text(roster.owner_id), ...co].filter(Boolean)
}

/** Still playing: somebody runs it, it has players, and an elimination league has not cut it. */
function isPlaying(roster: Row): boolean {
  if (!text(roster.owner_id)) return false
  if (isEmpty(roster)) return false
  const cut = settingsOf(roster).eliminated
  return cut === undefined || cut === null
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0)

/** A week's rows, or null when Sleeper did not answer for that week. */
export type WeekRows = ReadonlyMap<number, readonly unknown[] | null>

export type AnalyzeInput = {
  /** The league whose season is being read. */
  league: Row
  rosters: readonly unknown[]
  weeks: SeasonWeeks
  transactions: WeekRows
  matchups: WeekRows
  /** Who has a team NOW: the renewed league's rosters when the season read is last year's, else the same rosters. */
  currentRosters: readonly unknown[]
  /** The season before `currentRosters`; 'unavailable' when it exists and could not be read, null when there is none. */
  previous: { season: string; rosters: readonly unknown[] } | 'unavailable' | null
}

export type Analysis = { level: ReportLevel; findings: Finding[]; missing: MissingCheck[] }

export function analyzeLeague(input: AnalyzeInput): Analysis {
  const found: Finding[] = []
  const missing: MissingCheck[] = []
  const add = (result: Finding | MissingCheck | null) => {
    if (!result) return
    if ('reason' in result) missing.push(result)
    else found.push(result)
  }

  add(quietTeams(input))
  add(openTeams(input))
  add(missedLineups(input))
  add(tradeActivity(input))
  add(returningManagers(input))

  return { level: overallLevel(found), findings: pickFindings(found), missing }
}

function quietTeams({ league, rosters, weeks, transactions }: AnalyzeInput): Finding | MissingCheck {
  const playing = rows(rosters).filter(isPlaying).map((r) => int(r.roster_id)).filter((id): id is number => id != null)
  if (playing.length < 3) return { key: 'quiet', reason: 'few_teams' }

  const active = new Set<number>()
  let movesAllSeason = 0
  for (let week = 1; week <= weeks.lastPlayed; week += 1) {
    const list = transactions.get(week)
    const inWindow = week >= weeks.recentFrom && week <= weeks.lastRegular
    if (!list) {
      if (inWindow) return { key: 'quiet', reason: 'not_loaded' }
      continue
    }
    for (const tx of rows(list)) {
      if (!isManagerMove(tx)) continue
      movesAllSeason += 1
      if (week < weeks.recentFrom) continue
      // A move in a playoff week still counts: somebody is there.
      for (const id of Array.isArray(tx.roster_ids) ? tx.roster_ids : []) {
        const rosterId = int(id)
        if (rosterId != null) active.add(rosterId)
      }
    }
  }
  // Draft-and-hold best ball has no moves to make, so a silent team there says nothing.
  if (movesAllSeason === 0 && isBestBallSettings(league)) return { key: 'quiet', reason: 'best_ball' }

  const quiet = playing.filter((id) => !active.has(id)).length
  return {
    key: 'quiet',
    level: quiet === 0 ? 'good' : share(quiet, playing.length) >= 0.25 ? 'bad' : 'watch',
    teams: playing.length,
    quiet,
    fromWeek: weeks.recentFrom,
    // Playoff weeks were read too (see above), so the sentence has to name them.
    toWeek: weeks.lastPlayed,
  }
}

/**
 * A move the manager made. A waiver claim that LOST still counts — they were there and tried. A trade has
 * to have gone through, and a commissioner's own edit (`type: commissioner`) is nobody else's activity.
 */
function isManagerMove(tx: Row): boolean {
  if (tx.type === 'waiver' || tx.type === 'free_agent') return true
  return tx.type === 'trade' && tx.status === 'complete'
}

const isEmpty = (roster: Row) => !Array.isArray(roster.players) || roster.players.length === 0

/**
 * Teams an elimination league has cut, when the commissioner runs it by hand: they take the manager off
 * and the roster is empty, so it looks exactly like an abandoned team. Seen in real best ball guillotine
 * leagues, where 15 of 18 teams had "no manager" by week 15.
 *
 * Two or more such teams in a redraft league that others are still playing. A dynasty or keeper league
 * does not cut teams (an empty one there is waiting for a dispersal draft), and one empty team alone is
 * more likely a manager who left.
 */
function cutTeams(league: Row, teams: readonly unknown[]): number {
  const type = int(settingsOf(league).type)
  if (type === 1 || type === 2) return 0
  const list = rows(teams)
  if (list.every(isEmpty)) return 0
  const cut = list.filter((r) => !text(r.owner_id) && isEmpty(r)).length
  return cut >= 2 ? cut : 0
}

function openTeams({ league, currentRosters }: AnalyzeInput): Finding | null {
  const list = rows(currentRosters)
  const open = list.filter((r) => !text(r.owner_id)).length - cutTeams(league, currentRosters)
  if (open === 0) return null
  return { key: 'open_teams', level: 'bad', teams: list.length, open }
}

function missedLineups({ league, rosters, weeks, matchups }: AnalyzeInput): Finding | MissingCheck {
  if (isBestBallSettings(league)) return { key: 'lineups', reason: 'best_ball' }
  const required = readRequiredStarterCount({ starters: league.roster_positions })
  const owned = new Set(rows(rosters).filter((r) => text(r.owner_id)).map((r) => int(r.roster_id)))

  const teams = new Set<number>()
  const shortTeams = new Set<number>()
  let lineups = 0
  let shortLineups = 0
  for (let week = weeks.recentFrom; week <= weeks.lastRegular; week += 1) {
    const list = matchups.get(week)
    if (!list) return { key: 'lineups', reason: 'not_loaded' }
    for (const m of rows(list)) {
      const rosterId = int(m.roster_id)
      if (rosterId == null || !owned.has(rosterId)) continue
      // No players at all is a team an elimination league has cut, not a lineup somebody forgot.
      if (!Array.isArray(m.players) || m.players.length === 0 || !Array.isArray(m.starters)) continue
      lineups += 1
      teams.add(rosterId)
      if (emptyStarterSlots(m.starters, required) > 0) {
        shortLineups += 1
        shortTeams.add(rosterId)
      }
    }
  }
  if (lineups === 0) return { key: 'lineups', reason: 'no_lineups' }
  return {
    key: 'lineups',
    level: shortTeams.size === 0 ? 'good' : share(shortTeams.size, teams.size) >= 0.25 ? 'bad' : 'watch',
    teams: teams.size,
    shortTeams: shortTeams.size,
    shortLineups,
    lineups,
    fromWeek: weeks.recentFrom,
    toWeek: weeks.lastRegular,
  }
}

function tradeActivity({ league, rosters, weeks, transactions }: AnalyzeInput): Finding | MissingCheck {
  const teams = rows(rosters).length
  const trading = new Set<number>()
  let trades = 0
  for (let week = 1; week <= weeks.lastPlayed; week += 1) {
    const list = transactions.get(week)
    // One unread week could hold the only trade of the season, so a total needs every week.
    if (!list) return { key: 'trades', reason: 'not_loaded' }
    for (const tx of rows(list)) {
      if (tx.type !== 'trade' || tx.status !== 'complete') continue
      trades += 1
      for (const id of Array.isArray(tx.roster_ids) ? tx.roster_ids : []) {
        const rosterId = int(id)
        if (rosterId != null) trading.add(rosterId)
      }
    }
  }
  if (trades === 0 && int(settingsOf(league).disable_trades) === 1) return { key: 'trades', reason: 'trades_off' }
  return {
    key: 'trades',
    // Never 'bad': plenty of healthy leagues trade little. It is a sign to weigh, not a problem on its own.
    level: share(trading.size, teams) >= 1 / 3 ? 'good' : 'watch',
    teams,
    trades,
    tradingTeams: trading.size,
  }
}

function returningManagers({ league, currentRosters, previous }: AnalyzeInput): Finding | MissingCheck {
  if (previous === 'unavailable') return { key: 'returning', reason: 'not_loaded' }
  if (!previous) return { key: 'returning', reason: 'first_season' }
  // A cut team no longer says who ran it, so its manager would be counted as gone.
  if (cutTeams(league, currentRosters) > 0 || cutTeams(league, previous.rosters) > 0) return { key: 'returning', reason: 'cut_teams' }
  const before = rows(previous.rosters).map((r) => managersOf(r)).filter((m) => m.length > 0)
  if (before.length === 0) return { key: 'returning', reason: 'not_loaded' }
  const now = new Set(rows(currentRosters).flatMap(managersOf))
  // One team, one answer: a shared team came back if either of its managers did.
  const returned = before.filter((team) => team.some((id) => now.has(id))).length
  const lost = before.length - returned
  return {
    key: 'returning',
    level: lost === 0 ? 'good' : share(lost, before.length) >= 0.25 ? 'bad' : 'watch',
    previous: before.length,
    returned,
    previousSeason: previous.season,
  }
}

const LEVEL_ORDER: Record<HealthLevel, number> = { bad: 0, watch: 1, good: 2 }
const KEY_ORDER: Record<FindingKey, number> = { quiet: 0, open_teams: 1, lineups: 2, trades: 3, returning: 4 }

/** Problems first, then the order a commissioner would ask in. */
function pickFindings(found: Finding[]): Finding[] {
  return [...found]
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || KEY_ORDER[a.key] - KEY_ORDER[b.key])
    .slice(0, FINDINGS_SHOWN)
}

/**
 * The one-word answer. Two problems, or one problem beside two warnings, needs attention; a single
 * problem or two warnings is worth watching. With fewer than two checks there is no answer to give.
 */
function overallLevel(found: Finding[]): ReportLevel {
  if (found.length < 2) return 'unknown'
  const bad = found.filter((f) => f.level === 'bad').length
  const watch = found.filter((f) => f.level === 'watch').length
  if (bad >= 2 || (bad === 1 && watch >= 2)) return 'bad'
  if (bad === 1 || watch >= 2) return 'watch'
  return 'good'
}
