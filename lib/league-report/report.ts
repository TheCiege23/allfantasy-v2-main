import 'server-only'

import {
  getLeagueInfo,
  getLeagueMatchups,
  getLeagueRosters,
  getLeagueTransactions,
  getLeagueUsers,
  getSleeperState,
  getUserLeagues,
  resolveSleeperUser,
  SleeperHttpError,
} from '@/lib/api-cache/SleeperCacheLayer'
import { mapWithConcurrency } from '@/lib/concurrency/mapWithConcurrency'
import { prisma } from '@/lib/prisma'
import { consumeRateLimit } from '@/lib/rate-limit'
import { analyzeLeague, previousLeagueId, seasonWeeks, type Analysis, type SeasonWeeks } from './analyze'

/**
 * The PUBLIC League Health report behind `/league-health`: username → NFL leagues → one league's report.
 * No account. Signing up is what it takes to keep the report or get alerts.
 *
 * 🛑 EVERY SLEEPER READ GOES THROUGH `SleeperCacheLayer` (memory, then Postgres, then the provider on a
 * miss), exactly as `/check` does, and the finished report is kept too: a league's past weeks do not
 * change, so the twelve managers of one league cost one read, not twelve.
 *
 * 🛑 OUR IMPORTS SHARE THIS SERVER'S SLEEPER ALLOWANCE. One cold report is about 25 reads, so the
 * number built per minute is capped here on top of the per-visitor limits in the routes, and so are the
 * "do you run it" reads on the league list. `/check` may use 600 a minute; these two add at most ~400.
 */

export const REPORT_TTL_MS = 6 * 60 * 60_000
/** A report with a check Sleeper did not answer for is tried again soon, not in six hours. */
export const PARTIAL_REPORT_TTL_MS = 5 * 60_000
export const REPORTS_BUILT_PER_MINUTE = 10
export const ROLE_READS_PER_MINUTE = 120
export const MAX_LISTED_LEAGUES = 60
/** The list waits this long for "do you run it"; a league with no answer is listed without the tag. */
const ROLE_WAIT_MS = 4_000
const CONCURRENCY = 6

type Row = Record<string, unknown>

export type ReportLeague = {
  leagueId: string
  name: string
  season: string
  teams: number | null
  format: 'dynasty' | 'keeper' | 'redraft' | null
  /** True when this username is the commissioner or a co-commissioner; null when Sleeper did not say in time. */
  runs: boolean | null
}

export type LeagueListResult =
  | { status: 'not_found' }
  | { status: 'unavailable' }
  | { status: 'ok'; username: string; season: string; leagues: ReportLeague[]; leaguesNotShown: number }

export type LeagueReport = Analysis & {
  leagueId: string
  leagueName: string
  teams: number
  /** The season the activity was read from. */
  season: string
  /** The league has not started its new season, so last season is what was read. */
  fromLastSeason: boolean
  weeks: { from: number; to: number }
  asOf: string
}

export type LeagueReportResult =
  | { status: 'ok'; report: LeagueReport }
  | { status: 'not_found' }
  | { status: 'unavailable' }
  /** Real league, but nothing to read yet: no finished week in this season or the one before. */
  | { status: 'no_season'; leagueName: string }
  /** Not football. The checks count NFL weeks. */
  | { status: 'not_nfl'; leagueName: string }
  /** This minute's share of cold reports is spent. */
  | { status: 'busy' }

export type LeagueReportDeps = {
  now: () => Date
  state: () => Promise<Row | null>
  resolveUser: (encodedUsername: string) => Promise<Row | null>
  userLeagues: (userId: string, season: string) => Promise<Row[]>
  leagueUsers: (leagueId: string) => Promise<Row[]>
  league: (leagueId: string) => Promise<Row | null>
  rosters: (leagueId: string) => Promise<Row[]>
  transactions: (leagueId: string, week: number) => Promise<Row[]>
  matchups: (leagueId: string, week: number) => Promise<Row[]>
  readSaved: (leagueId: string) => Promise<LeagueReport | null>
  /** The last report on file, however old. Only a shared link falls back to it. */
  readLast: (leagueId: string) => Promise<LeagueReport | null>
  save: (report: LeagueReport, ttlMs: number) => Promise<void>
  takeRoleRead: () => boolean
  takeReport: () => boolean
}

/** Bump when a rule in `analyze.ts` changes, so a saved report is never read under new rules. */
const savedKey = (leagueId: string) => `league-report:v1:${leagueId}`

const takeShared = (action: string, maxRequests: number) =>
  consumeRateLimit({ scope: 'league_report', action, sleeperUsername: null, ip: null, maxRequests, windowMs: 60_000 })
    .success

const readRow = (leagueId: string) =>
  prisma.sportsDataCache.findUnique({ where: { cacheKey: savedKey(leagueId) }, select: { data: true, expiresAt: true } })

export const defaultLeagueReportDeps: LeagueReportDeps = {
  now: () => new Date(),
  state: async () => (await getSleeperState('nfl')) as Row | null,
  resolveUser: resolveSleeperUser,
  userLeagues: (userId, season) => getUserLeagues(userId, 'nfl', season),
  leagueUsers: getLeagueUsers,
  league: getLeagueInfo,
  rosters: getLeagueRosters,
  transactions: (leagueId, week) => getLeagueTransactions(leagueId, week),
  matchups: getLeagueMatchups,
  readSaved: async (leagueId) => {
    const row = await readRow(leagueId)
    if (!row || row.expiresAt.getTime() <= Date.now()) return null
    return row.data as unknown as LeagueReport
  },
  readLast: async (leagueId) => ((await readRow(leagueId))?.data ?? null) as LeagueReport | null,
  save: async (report, ttlMs) => {
    const cacheKey = savedKey(report.leagueId)
    const data = report as unknown as object
    const expiresAt = new Date(Date.now() + ttlMs)
    await prisma.sportsDataCache.upsert({
      where: { cacheKey },
      create: { cacheKey, data, expiresAt },
      update: { data, expiresAt },
      select: { cacheKey: true },
    })
  },
  takeRoleRead: () => takeShared('role_reads', ROLE_READS_PER_MINUTE),
  takeReport: () => takeShared('reports', REPORTS_BUILT_PER_MINUTE),
}

const text = (v: unknown): string => (v == null ? '' : String(v).trim())
const settingsOf = (league: Row): Row =>
  league.settings && typeof league.settings === 'object' ? (league.settings as Row) : {}

function formatOf(league: Row): ReportLeague['format'] {
  const type = settingsOf(league).type
  return type === 2 ? 'dynasty' : type === 1 ? 'keeper' : type === 0 ? 'redraft' : null
}

const isNotFound = (error: unknown) => error instanceof SleeperHttpError && error.status === 404

/** Sleeper answers an unknown username with `null`; case may matter, so lowercase is tried first. */
async function findUser(username: string, deps: LeagueReportDeps): Promise<Row | null | 'unavailable'> {
  let failed = false
  for (const candidate of new Set([username.toLowerCase(), username])) {
    try {
      const user = await deps.resolveUser(encodeURIComponent(candidate))
      if (user && user.user_id) return user
    } catch (error) {
      if (!isNotFound(error)) failed = true
    }
  }
  return failed ? 'unavailable' : null
}

function asLeagues(value: unknown): Row[] {
  return (Array.isArray(value) ? value : []).filter((l): l is Row =>
    Boolean(l && typeof l === 'object' && (l as Row).league_id),
  )
}

/**
 * The NFL leagues to choose from, the ones this person runs first.
 *
 * In the offseason some leagues have been renewed and some have not, and the ones that have NOT are the
 * very ones this report is for. So last season's leagues are listed too, unless a newer one carries on
 * from them.
 */
export async function listReportLeagues(
  username: string,
  deps: LeagueReportDeps = defaultLeagueReportDeps,
): Promise<LeagueListResult> {
  const user = await findUser(username, deps)
  if (user === 'unavailable') return { status: 'unavailable' }
  if (!user) return { status: 'not_found' }
  const userId = String(user.user_id)

  const state = await deps.state().catch(() => null)
  const season = text(state?.season) || String(deps.now().getUTCFullYear())
  const previousSeason = text(state?.previous_season) || String(Number(season) - 1)
  const offseason = ['off', 'pre'].includes(text(state?.season_type))

  let current: Row[]
  try {
    current = asLeagues(await deps.userLeagues(userId, season))
  } catch {
    return { status: 'unavailable' }
  }
  let older: Row[] = []
  if (offseason || current.length === 0) {
    try {
      older = asLeagues(await deps.userLeagues(userId, previousSeason))
    } catch {
      // Current leagues are still worth showing; with none, "no leagues" would be a guess.
      if (current.length === 0) return { status: 'unavailable' }
    }
  }
  const renewed = new Set(current.map(previousLeagueId).filter(Boolean))
  const all = [...current, ...older.filter((l) => !renewed.has(String(l.league_id)))]
  const shown = all.slice(0, MAX_LISTED_LEAGUES)

  const roles = new Map<string, boolean>()
  const reads = mapWithConcurrency(shown, CONCURRENCY, async (league) => {
    if (!deps.takeRoleRead()) return
    try {
      const me = (await deps.leagueUsers(String(league.league_id))).find((u) => String(u?.user_id) === userId)
      if (me) roles.set(String(league.league_id), me.is_owner === true)
    } catch {
      /* listed without the tag */
    }
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([reads, new Promise((resolve) => (timer = setTimeout(resolve, ROLE_WAIT_MS)))])
  clearTimeout(timer)

  const leagues = shown.map((l): ReportLeague => {
    const leagueId = String(l.league_id)
    return {
      leagueId,
      name: text(l.name) || 'Sleeper league',
      season: text(l.season) || season,
      teams: Number.isInteger(l.total_rosters) ? (l.total_rosters as number) : null,
      format: formatOf(l),
      runs: roles.get(leagueId) ?? null,
    }
  })
  // Stable: Sleeper's own order holds inside each group.
  leagues.sort((a, b) => Number(b.runs === true) - Number(a.runs === true))
  return {
    status: 'ok',
    username: text(user.username) || username,
    season,
    leagues,
    leaguesNotShown: all.length - shown.length,
  }
}

export async function buildLeagueReport(
  leagueId: string,
  deps: LeagueReportDeps = defaultLeagueReportDeps,
): Promise<LeagueReportResult> {
  const saved = await deps.readSaved(leagueId).catch(() => null)
  if (saved) return { status: 'ok', report: saved }
  if (!deps.takeReport()) return { status: 'busy' }

  let picked: Row | null
  let state: Row | null
  try {
    ;[picked, state] = await Promise.all([deps.league(leagueId), deps.state().catch(() => null)])
  } catch (error) {
    return { status: isNotFound(error) ? 'not_found' : 'unavailable' }
  }
  if (!picked || !picked.league_id) return { status: 'not_found' }
  const leagueName = text(picked.name) || 'Sleeper league'
  if (text(picked.sport) && text(picked.sport) !== 'nfl') return { status: 'not_nfl', leagueName }

  // The season to read: this one once a week is finished, else the one it carries on from.
  let league = picked
  let weeks: SeasonWeeks | null = seasonWeeks(picked, state)
  if (!weeks) {
    const before = previousLeagueId(picked)
    if (!before) return { status: 'no_season', leagueName }
    try {
      const last = await deps.league(before)
      if (last) {
        league = last
        weeks = seasonWeeks(last, state)
      }
    } catch (error) {
      if (!isNotFound(error)) return { status: 'unavailable' }
    }
    if (!weeks) return { status: 'no_season', leagueName }
  }
  const fromLastSeason = league !== picked
  const readId = String(league.league_id)

  let rosters: Row[]
  try {
    rosters = await deps.rosters(readId)
  } catch {
    return { status: 'unavailable' }
  }
  if (!Array.isArray(rosters) || rosters.length === 0) return { status: 'no_season', leagueName }

  const { currentRosters, previous } = await readBothSeasons({ picked, league, rosters, fromLastSeason }, deps)

  const transactions = new Map<number, Row[] | null>()
  const matchups = new Map<number, Row[] | null>()
  const reads: Array<() => Promise<void>> = []
  const queue = (into: Map<number, Row[] | null>, week: number, fetchWeek: LeagueReportDeps['matchups']) =>
    reads.push(async () => {
      const list = await fetchWeek(readId, week).catch(() => null)
      into.set(week, Array.isArray(list) ? list : null)
    })
  for (let week = 1; week <= weeks.lastPlayed; week += 1) queue(transactions, week, deps.transactions)
  for (let week = weeks.recentFrom; week <= weeks.lastRegular; week += 1) queue(matchups, week, deps.matchups)
  await mapWithConcurrency(reads, CONCURRENCY, (run) => run())

  const analysis = analyzeLeague({ league, rosters, weeks, transactions, matchups, currentRosters, previous })
  const report: LeagueReport = {
    ...analysis,
    leagueId,
    leagueName,
    teams: rosters.length,
    season: text(league.season),
    fromLastSeason,
    weeks: { from: weeks.first, to: weeks.lastPlayed },
    asOf: deps.now().toISOString(),
  }
  const partial = analysis.missing.some((m) => m.reason === 'not_loaded')
  await deps.save(report, partial ? PARTIAL_REPORT_TTL_MS : REPORT_TTL_MS).catch(() => {})
  return { status: 'ok', report }
}

/**
 * The report behind a shared link.
 *
 * 🛑 A LINK PREVIEW NEVER STARTS A REPORT. Chat apps fetch a link the moment it is sent, and robots follow it
 * for as long as it is posted, while a cold report is about 25 Sleeper reads out of ten a minute for everyone.
 * So a robot, or a connection past its limit, gets the last report on file. So does a person when Sleeper is
 * down: a report from this morning, with its date on it, is better than none.
 */
export async function loadSharedReport(
  leagueId: string,
  mayBuild: boolean,
  deps: LeagueReportDeps = defaultLeagueReportDeps,
): Promise<LeagueReportResult> {
  const result: LeagueReportResult = mayBuild ? await buildLeagueReport(leagueId, deps) : { status: 'busy' }
  if (result.status !== 'busy' && result.status !== 'unavailable') return result
  const last = await deps.readLast(leagueId).catch(() => null)
  return last ? { status: 'ok', report: last } : result
}

export type LeagueMemberResult =
  | { status: 'ok'; username: string }
  | { status: 'not_found' }
  | { status: 'not_in_league' }
  | { status: 'unavailable' }

/**
 * Is this username in this league? Asked before sending somebody to sign up to claim a team, because the
 * import would only refuse them afterwards. Sleeper's own member list, which also holds co-owners and
 * managers whose team was cut.
 */
export async function findLeagueMember(
  leagueId: string,
  username: string,
  deps: LeagueReportDeps = defaultLeagueReportDeps,
): Promise<LeagueMemberResult> {
  const user = await findUser(username, deps)
  if (user === 'unavailable') return { status: 'unavailable' }
  if (!user) return { status: 'not_found' }
  let members: Row[]
  try {
    members = await deps.leagueUsers(leagueId)
  } catch (error) {
    return { status: isNotFound(error) ? 'not_in_league' : 'unavailable' }
  }
  const isMember = Array.isArray(members) && members.some((u) => String(u?.user_id) === String(user.user_id))
  return isMember ? { status: 'ok', username: text(user.username) || username } : { status: 'not_in_league' }
}

/** Who has a team now, and who had one the season before. */
async function readBothSeasons(
  args: { picked: Row; league: Row; rosters: Row[]; fromLastSeason: boolean },
  deps: LeagueReportDeps,
): Promise<{ currentRosters: Row[]; previous: { season: string; rosters: Row[] } | 'unavailable' | null }> {
  if (args.fromLastSeason) {
    const lastSeason = { season: text(args.league.season), rosters: args.rosters }
    const now = await deps.rosters(String(args.picked.league_id)).catch(() => null)
    // Without the new season's teams there is nothing to compare, and last season's are the best "now".
    return Array.isArray(now) && now.length > 0
      ? { currentRosters: now, previous: lastSeason }
      : { currentRosters: args.rosters, previous: 'unavailable' }
  }
  const before = previousLeagueId(args.league)
  if (!before) return { currentRosters: args.rosters, previous: null }
  const old = await deps.rosters(before).catch(() => null)
  return {
    currentRosters: args.rosters,
    previous:
      Array.isArray(old) && old.length > 0
        ? { season: String(Number(text(args.league.season)) - 1), rosters: old }
        : 'unavailable',
  }
}
