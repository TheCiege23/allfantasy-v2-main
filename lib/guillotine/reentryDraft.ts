/**
 * The RE-ENTRY DRAFT's timing and record (owner, 2026-12-02). Redemption (./redemption.ts) decides WHO comes back;
 * this decides WHEN the comeback runs, and reads back what happened. ./reentryDraftRun.ts does it.
 *
 * WHEN: once the chop BEFORE the redemption week has landed (`GuillotineSeason.currentScoringPeriod` reaches week
 * W − 1, which the chop audit writes for a chop and for a no-chop week alike) and week W has not been chopped yet.
 * The returning team is then counted alive for week W and drafts its roster before week W's games.
 *
 * 2026-12-15, MULTI-WEEK PERIODS (./eliminationPeriods.ts): `currentScoringPeriod` only ever holds a period's LAST
 * week, so "W − 1" was never reached in a league whose periods end on weeks 2, 4, 6 with Redemption in week 6: the
 * tick waited at 4, then found week 6 already chopped and recorded the comeback as missed. The draft now opens once
 * the last period that ends BEFORE week W's own period has been recorded, and is missed only once week W's own
 * period has been. A one-week league is unchanged: that is W − 1 and W.
 *
 * ONCE: the run is recorded in League.settings under REENTRY_RUN_KEY, keyed by the redemption week, so a score-sync
 * tick that comes back finds it done. A run that found nobody, or found the week already chopped, is recorded too,
 * so it is not retried every tick. Changing the redemption week to one not yet run lets it run for that week.
 *
 * 2026-12-15, PER SEASON: League.settings outlives a season, so last season's record made the next season read
 * "done" and the rule read "fixed". A record now carries its Guilly season (`seasonId`), and one from an earlier
 * season reads as absent (`reentryRunForSeason`).
 *
 * Pure.
 */
import type { GuillotineRedemption } from './redemption'
import { periodEndWeek } from './eliminationPeriods'

export const REENTRY_RUN_KEY = 'guillotineReentryRun'

export type ReentryRunStatus = 'opened' | 'nobody' | 'missed'

export type ReentryRun = {
  week: number
  status: ReentryRunStatus
  /** The dispersal draft row the returning teams draft in (scenario 'reentry'). */
  draftId: string | null
  /** The returning teams (`Roster.id`), best total first. */
  rosterIds: string[]
  at: string
  /**
   * The Guilly season the run belongs to (`GuillotineSeason.id`). Absent on a record written before 2026-12-15,
   * which is placed by its `at` timestamp instead (`reentryRunForSeason`).
   */
  seasonId?: string
}

/** The Guilly season a tick or a page is asking about (./guillySeasonScope.ts resolves it for a league). */
export type ReentrySeasonRef = {
  /** `GuillotineSeason.id`; null when the league has moved to a season that has no Guilly season yet. */
  seasonId: string | null
  /** When that Guilly season was created; null when unknown. */
  startedAt: Date | null
}

export function readReentryRun(settings: unknown): ReentryRun | null {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[REENTRY_RUN_KEY] : null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.week !== 'number' || !Number.isInteger(r.week)) return null
  const status = r.status === 'opened' || r.status === 'nobody' || r.status === 'missed' ? r.status : null
  if (!status) return null
  return {
    week: r.week,
    status,
    draftId: typeof r.draftId === 'string' ? r.draftId : null,
    rosterIds: Array.isArray(r.rosterIds) ? r.rosterIds.filter((x): x is string => typeof x === 'string') : [],
    at: typeof r.at === 'string' ? r.at : '',
    ...(typeof r.seasonId === 'string' && r.seasonId ? { seasonId: r.seasonId } : {}),
  }
}

/**
 * The stored run, when it belongs to `season`; null when it was written in an earlier season (2026-12-15).
 *
 *   - A record with a `seasonId` belongs to that Guilly season and no other.
 *   - A record without one (written before 2026-12-15) belongs to the season it was written in, told by its `at`
 *     timestamp: written on or after this season began, it is this season's. A timestamp that cannot be read keeps
 *     the old meaning (the record counts), so a damaged record never lets a comeback run twice in one season.
 *   - A league whose current season has no Guilly season yet has had no comeback in it: any record is an earlier one.
 *   - No `season` given (the caller could not tell): the record as stored, as before.
 */
export function reentryRunForSeason(settings: unknown, season: ReentrySeasonRef | null | undefined): ReentryRun | null {
  const run = readReentryRun(settings)
  if (!run || !season) return run
  if (run.seasonId) return run.seasonId === season.seasonId ? run : null
  if (!season.seasonId) return null
  const startedAt = season.startedAt instanceof Date ? season.startedAt.getTime() : NaN
  const at = Date.parse(run.at)
  if (!Number.isFinite(startedAt) || !Number.isFinite(at)) return run
  return at >= startedAt ? run : null
}

/**
 * The week whose recorded chop opens the comeback for redemption week `week`: the last week of the last period that
 * ends before `week`'s own period. Null when no period ends before it (the week is inside the first chop period, or
 * before the first chop week): no team can have been chopped by then, so that comeback could never open.
 */
export function reentryOpensAfterWeek(week: number, startWeek: number, periodWeeks: number): number | null {
  const n = Math.max(1, Math.floor(periodWeeks))
  const before = periodEndWeek(week, startWeek, n) - n
  return week >= startWeek && before >= startWeek + n - 1 ? before : null
}

export type ReentryDecision = 'off' | 'done' | 'wait' | 'open' | 'missed'

/**
 * What a tick should do. `currentScoringPeriod`: the last week the chop engine recorded (chopped or no chop).
 * `run`: this season's record (`reentryRunForSeason`). `periodWeeks` and `startWeek`: the league's chop period
 * length and first chop week; a one-week league needs neither and decides exactly as it always did.
 */
export function reentryDraftDecision(args: {
  redemption: GuillotineRedemption
  run: ReentryRun | null
  currentScoringPeriod: number
  seasonComplete: boolean
  periodWeeks?: number
  startWeek?: number
}): ReentryDecision {
  const { redemption, run } = args
  if (!redemption.enabled || redemption.week == null) return 'off'
  if (run && run.week === redemption.week) return 'done'
  if (args.seasonComplete) return 'off'
  const n = Math.floor(args.periodWeeks ?? 1)
  if (!(n > 1)) {
    if (args.currentScoringPeriod >= redemption.week) return 'missed'
    if (args.currentScoringPeriod >= redemption.week - 1) return 'open'
    return 'wait'
  }
  // Periods are counted from the first chop week. Without it the week cannot be placed, so nothing is decided yet.
  const start = args.startWeek
  if (typeof start !== 'number' || !Number.isInteger(start) || start < 1) return 'wait'
  // Missed only once the redemption week's OWN period has been recorded without the comeback having opened.
  if (args.currentScoringPeriod >= periodEndWeek(redemption.week, start, n)) return 'missed'
  const opensAfter = reentryOpensAfterWeek(redemption.week, start, n)
  if (opensAfter != null && args.currentScoringPeriod >= opensAfter) return 'open'
  return 'wait'
}

/**
 * The redemption rule is fixed once its re-entry draft has run (or been recorded as not run) for its week, in this
 * season. `season`: the league's current Guilly season; without it the record counts as stored, as before.
 */
export function redemptionLocked(settings: unknown, redemption: GuillotineRedemption, season?: ReentrySeasonRef | null): boolean {
  const run = reentryRunForSeason(settings, season)
  return run != null && redemption.week != null && run.week === redemption.week
}

/** The players a re-entry draft may offer: on the board, on no team, not on waivers, and not claimed. */
export function filterReentryPool<T extends { playerId?: string | null }>(
  board: readonly T[],
  excluded: ReadonlySet<string>,
): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const entry of board) {
    const id = String(entry.playerId ?? '').trim()
    if (!id || seen.has(id) || excluded.has(id)) continue
    seen.add(id)
    out.push(entry)
  }
  return out
}

/** The returning teams' FAAB: the LOWEST balance among the survivors, so a comeback buys no edge. */
export function reentryFaab(survivorBalances: ReadonlyArray<number | null | undefined>): number {
  const nums = survivorBalances.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0)
  return nums.length ? Math.min(...nums) : 0
}
