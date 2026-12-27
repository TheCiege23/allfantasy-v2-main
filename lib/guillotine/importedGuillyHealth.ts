/**
 * Is an imported Guilly league's picture here trustworthy? (2026-10-30)
 *
 * An imported Guilly league is chopped by its provider (./importedLeagueGuard.ts); we only mirror its
 * sync. Nothing records a chop for it — no chop row, no eliminated flag — so everything the app shows
 * about who is out is INFERRED: from the week's scores (./importedChopTimeline.ts, the one rule every
 * screen reads) and from rosters the provider has emptied. When that inference and the provider
 * disagree, the app is quietly wrong. This says so.
 *
 * Pure. The loader is lib/core-app/leagueSync.ts; the card is the league's Sync screen.
 */

import { resolveLeagueStage, type LeagueStageInput } from '@/lib/league-stage/leagueStage'
import { chopTimeline } from './importedChopTimeline'

export type ImportedGuillyRow = { week: number; rosterId: string; pointsFor: number; matchupId: number | null }

export type ImportedGuillyInput = {
  /** League.leagueType — an importer's guess unless the commissioner confirmed it. */
  leagueType: string | null
  guillotineMode: boolean | null
  settings: unknown
  /** This season's weekly score rows (WeeklyMatchup), keyed by the provider's roster id. */
  rows: ReadonlyArray<ImportedGuillyRow>
  /** The provider's roster ids with how many players each holds now. */
  rosters: ReadonlyArray<{ rosterId: string; players: number }>
  /** The league's current week; weeks before it are complete. */
  currentWeek: number | null
  /** Our last successful read of the league. */
  lastReadAt: Date | null
  /** In season: a stale read matters (a chop may have happened since). */
  inSeason: boolean
  now: Date
}

type ImportedGuillyFinding = {
  code:
    | 'unconfirmed_format'
    | 'plays_head_to_head'
    | 'stale_read'
    | 'no_scores'
    | 'scored_after_chop'
    | 'tie_at_bottom'
    | 'mass_emptying'
    | 'empty_without_chop'
  severity: 'attention' | 'info'
  text: string
  week?: number
  rosterIds?: string[]
}

export type ImportedGuillyHealth = {
  /** confirmed: the commissioner said so; detected: an importer's guess from the name/settings. */
  format: 'confirmed' | 'detected'
  status: 'ok' | 'attention'
  /** Chops read from the scores, oldest first. */
  chops: Array<{ week: number; rosterIds: string[] }>
  teamsAlive: number | null
  findings: ImportedGuillyFinding[]
}

/** Our read is stale in season after this long: a week's chop can land in a day. */
const IMPORTED_GUILLY_STALE_MS = 24 * 60 * 60 * 1000

function confirmedType(settings: unknown): string | null {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : null
  const c = s?.leagueTypeConfirmation
  return c && typeof c === 'object' && typeof (c as Record<string, unknown>).type === 'string' ? String((c as Record<string, unknown>).type) : null
}

/** Whether this league is treated as Guilly at all, and how sure that is. Null: not a Guilly league. */
export function importedGuillyFormat(league: Pick<ImportedGuillyInput, 'leagueType' | 'guillotineMode' | 'settings'>): ImportedGuillyHealth['format'] | null {
  const confirmed = confirmedType(league.settings)
  if (confirmed != null) return confirmed === 'guillotine' ? 'confirmed' : null
  return league.leagueType === 'guillotine' || league.guillotineMode === true ? 'detected' : null
}

/**
 * The host says the league is being played. Sleeper calls the weeks its bracket would run `post_season`, and a Guilly
 * league chopped by hand is still chopping then: read as "not in season", its last chops were never seen (a real best
 * ball league had three teams left in week 16, 2026-12-24).
 */
export function importedGuillyInSeason(league: LeagueStageInput): boolean {
  return ['in_season', 'post_season', 'playoffs'].includes(resolveLeagueStage(league) ?? '')
}

/**
 * The week an imported Guilly league is in, from its scores and the host's own week (`settings.current_week`,
 * written by every sync).
 *
 * WHY. The latest scored week used to be "this week" until the next one had a score. From Monday night to Thursday
 * the finished week read as still being played, and a team Sleeper had already chopped was told "0% safe, projected
 * to go" (a real best ball Guilly league, 2026-12-24). Once the host's week has moved past the last scored week, or
 * the season is complete, that week is over and its chop is in.
 *
 * One week at most past the last score: a host week further ahead means scores we never read, not finished weeks.
 */
export function importedGuillyWeek(
  rows: ReadonlyArray<Pick<ImportedGuillyRow, 'week' | 'pointsFor'>>,
  league: { settings: unknown; status?: string | null },
): number | null {
  const scored = Math.max(0, ...rows.filter((r) => r.pointsFor > 0).map((r) => r.week))
  if (scored === 0) return null
  const s = league.settings && typeof league.settings === 'object' ? (league.settings as Record<string, unknown>) : {}
  return Number(s.current_week) > scored || league.status === 'complete' ? scored + 1 : scored
}

function hours(ms: number): string {
  const h = Math.round(ms / 3_600_000)
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} hours`
}

export function assessImportedGuilly(input: ImportedGuillyInput): ImportedGuillyHealth | null {
  const format = importedGuillyFormat(input)
  if (!format) return null
  const findings: ImportedGuillyFinding[] = []

  if (format === 'detected') {
    findings.push({
      code: 'unconfirmed_format',
      severity: 'info',
      text: 'We recognised this as a Guilly league from its name or settings. Confirm the league type so the chop view can be trusted.',
    })
  }

  /*
   * A Guilly week has no opponent. Two rows sharing a matchup id are a head-to-head game, and a league
   * where most teams are paired is not chopping anyone, whatever its name says.
   *
   * ⚠ NOT ONCE THE COMMISSIONER HAS SAID IT IS GUILLY. Sleeper pairs teams up in a league it does not know is chopped
   * (its best ball Guilly leagues are chopped by hand), so a confirmed league was told it "may not be a Guilly league"
   * (a real one, 2026-12-25).
   */
  const pairedWeeks = format === 'confirmed' ? [] : [...new Set(input.rows.map((r) => r.week))].filter((week) => {
    const ids = input.rows.filter((r) => r.week === week && r.matchupId != null).map((r) => r.matchupId!)
    const counts = new Map<number, number>()
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
    const paired = [...counts.values()].filter((n) => n === 2).length * 2
    const field = input.rows.filter((r) => r.week === week).length
    return field > 0 && paired >= field / 2
  })
  if (pairedWeeks.length > 0) {
    findings.push({
      code: 'plays_head_to_head',
      severity: 'attention',
      text: `Teams are paired head-to-head in ${pairedWeeks.length === 1 ? 'one week' : `${pairedWeeks.length} weeks`} of scores. A Guilly league has no opponents, so this may not be a Guilly league.`,
    })
  }

  if (input.inSeason) {
    if (!input.lastReadAt) {
      findings.push({ code: 'stale_read', severity: 'attention', text: 'We have never read this league, so no chop can be shown.' })
    } else if (input.now.getTime() - input.lastReadAt.getTime() > IMPORTED_GUILLY_STALE_MS) {
      findings.push({
        code: 'stale_read',
        severity: 'attention',
        text: `We last read this league ${hours(input.now.getTime() - input.lastReadAt.getTime())} ago. A chop since then is not shown yet.`,
      })
    }
  }

  const currentWeek = input.currentWeek ?? (input.rows.length ? Math.max(...input.rows.map((r) => r.week)) + 1 : 1)
  const timeline = chopTimeline(input.rows, currentWeek)
  if (input.rows.length === 0 && input.inSeason && currentWeek > 1) {
    findings.push({ code: 'no_scores', severity: 'attention', text: 'No weekly scores are on file, so we cannot tell who has been chopped.' })
  }

  // Teams we read as out are scoring in the newest week, while the league is still being decided: the provider may
  // have brought them back. (Once a season is won, Sleeper scores everyone again, and that is no sign of anything.)
  const newestWeek = Math.max(0, ...input.rows.filter((r) => r.pointsFor > 0).map((r) => r.week))
  const undecided = new Set(input.rows.map((r) => r.rosterId)).size - timeline.out.size > 1
  const revived = input.inSeason && undecided
    ? [...timeline.out.entries()]
        .filter(([rosterId, week]) => newestWeek > week && input.rows.some((r) => r.rosterId === rosterId && r.week === newestWeek && r.pointsFor > 0))
        .map(([rosterId]) => rosterId)
        .sort()
    : []
  if (revived.length > 0) {
    findings.push({
      code: 'scored_after_chop',
      severity: 'attention',
      text: `${revived.length === 1 ? 'A team' : `${revived.length} teams`} we read as chopped scored again in week ${newestWeek}. Our chop view may be wrong for ${revived.length === 1 ? 'it' : 'them'}.`,
      rosterIds: revived,
    })
  }

  for (const tie of timeline.ties) {
    findings.push({
      code: 'tie_at_bottom',
      severity: 'info',
      week: tie.week,
      rosterIds: tie.rosterIds,
      text: `Week ${tie.week} tied at the bottom. The provider's tiebreak is not on file, so the chop shows once the next week's scores do.`,
    })
  }

  /*
   * Empty rosters. A chopped team's players are released, so its roster empties — late in a season most
   * rosters are empty, legitimately. Only the empties the scores do NOT explain count: one or two is a chop
   * the scores have not caught up with; half the league at once is a new season or a re-import.
   */
  const unexplained = input.rosters.filter((r) => r.players === 0 && !timeline.out.has(r.rosterId)).map((r) => r.rosterId).sort()
  if (unexplained.length > 1 && unexplained.length >= Math.ceil(input.rosters.length / 2)) {
    findings.push({
      code: 'mass_emptying',
      severity: 'attention',
      text: `${unexplained.length} of ${input.rosters.length} rosters emptied at once. That is a new season or a re-import, not chops — the chop view is paused until rosters fill.`,
      rosterIds: unexplained,
    })
  } else if (unexplained.length > 0 && input.rows.length > 0) {
    findings.push({
      code: 'empty_without_chop',
      severity: 'attention',
      text: `${unexplained.length === 1 ? 'A roster is' : `${unexplained.length} rosters are`} empty, but the scores show no chop for ${unexplained.length === 1 ? 'it' : 'them'} yet.`,
      rosterIds: unexplained,
    })
  }

  // Every team with a roster OR a score: a team whose owner we do not know still counts.
  const teams = new Set([...input.rosters.map((r) => r.rosterId), ...input.rows.map((r) => r.rosterId)])
  const teamsAlive = input.rosters.length > 0 ? [...teams].filter((rosterId) => !timeline.out.has(rosterId)).length : null
  return {
    format,
    status: findings.some((f) => f.severity === 'attention') ? 'attention' : 'ok',
    chops: timeline.chops,
    teamsAlive,
    findings,
  }
}

/**
 * Provider roster ids an imported Guilly league has chopped, from its weekly scores. The current week
 * is the one the imported Guilly tab reads (`importedGuillyWeek`), so a chop lands here when it lands there.
 */
export function importedChoppedProviderIds(
  rows: ReadonlyArray<ImportedGuillyRow>,
  league: { settings: unknown; status?: string | null } = { settings: null },
): string[] {
  const week = importedGuillyWeek(rows, league)
  return week == null ? [] : [...chopTimeline(rows, week).out.keys()]
}
