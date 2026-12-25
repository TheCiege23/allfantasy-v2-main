/**
 * Reading the schedule of a league whose format sets its own weeks (2026-12-24).
 *
 * `runsStandardWeeklySeason` keeps zombie, tournament, survivor and guillotine leagues out of the schedule
 * runtime, because their own engine moves the week and a round robin would fight it. That rule is right for
 * everything that writes. It also refused the Schedule tab, so a Zombie league whose matchups were stored, and
 * showing on its Matchup tab, told its managers to refresh the page.
 *
 * These helpers serve that one read: show the stored weeks as they are, or say why there are none. They
 * never generate a matchup, and nothing here changes which formats the runtime may advance.
 */
import { importedPlatformLabel } from '@/lib/dashboard/platform-label'
import type { CanonicalScheduleRuntimeState, ScheduleRuntimeShapeOverrides } from './canonicalScheduleRuntime'

/**
 * The season's shape taken from the stored rows. The league's playoff settings describe a standard season,
 * and trimming to them would drop weeks this format really plays.
 */
export function ownWeekShape(rows: ReadonlyArray<{ week: number }>): ScheduleRuntimeShapeOverrides {
  const last = Math.max(...rows.map((row) => row.week))
  return { totalWeeks: last, regularSeasonWeeks: last, playoffStartWeek: last + 1 }
}

/** The state of a season that has no playoffs: no playoff week, and no seeds for one. */
export function withoutPlayoffs(state: CanonicalScheduleRuntimeState): CanonicalScheduleRuntimeState {
  return {
    ...state,
    playoffStartWeek: null,
    playoffQualificationSnapshot: { ...state.playoffQualificationSnapshot, playoffTeamCount: 0, playoffStartWeek: null, seeds: [], bubbleRosterIds: [] },
  }
}

/**
 * The state as the Schedule tab reads it: marked read-only, starting at the first week with matchups (a league
 * drafted in week 14 has no weeks 1 to 13 to show), and without the playoff picture and round-robin checks
 * that only a standard season answers to.
 */
export function asOwnWeekSchedule(state: CanonicalScheduleRuntimeState): CanonicalScheduleRuntimeState {
  const first = state.weeks.findIndex((week) => week.matchups.length > 0)
  return {
    ...withoutPlayoffs(state),
    readOnly: true,
    weeks: first > 0 ? state.weeks.slice(first) : state.weeks,
    validationIssues: [],
  }
}

export type ScheduleRefusal = {
  reason: 'league_not_found' | 'not_nfl_redraft' | 'season_not_found' | 'rosters_unavailable' | 'schedule_on_platform'
  format?: string | null
  sport?: string | null
  /** `League.platform`, with `schedule_on_platform`: where the schedule is. */
  platform?: string | null
}

/**
 * Why there is no schedule, for a manager to read. Reloading fixes none of these, so none of them says to.
 */
export function scheduleRefusalMessage({ reason, format, sport, platform }: ScheduleRefusal): string {
  if (reason === 'league_not_found') return 'We could not find this league.'
  if (reason === 'season_not_found') return 'The schedule is made when the draft ends.'
  if (reason === 'rosters_unavailable') return 'This season has no teams yet. The schedule shows up once the draft is done.'
  if (reason === 'schedule_on_platform') return `We do not have this league's schedule. You can see it on ${importedPlatformLabel(platform) ?? 'its own platform'}.`
  const f = String(format ?? '').trim().toLowerCase()
  // No format: the caller did not ask for the stored weeks, so do not claim there are none.
  if (!f) return 'This format sets its own weeks. They are on the Schedule tab.'
  if (f === 'guillotine') return 'A Guillotine league has no weekly opponents. Everyone plays the chop line, so the week is on the Chop tab.'
  if (f === 'survivor_guillotine') return 'This league has no weekly opponents. Follow the season on the league island.'
  if (f === 'survivor') return 'A Survivor league has no weekly opponents. Follow the season on the Island tab.'
  if (String(sport ?? '').trim().toUpperCase() === 'PGA') return 'Golf leagues have no weekly opponents, so there is no schedule to show.'
  return 'No matchups are set for this league yet. They show up here once they are.'
}
