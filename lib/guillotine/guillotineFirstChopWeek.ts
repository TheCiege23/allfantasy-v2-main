/**
 * Commissioner edit of a guillotine league's FIRST CHOP WEEK
 * (`GuillotineLeagueConfig.eliminationStartWeek`).
 *
 * Before this there was no way to change it after creation: `upsertGuillotineConfig` exists but
 * nothing validated its input and no route called it with a commissioner check. The handler that
 * uses this lives on the existing `/api/leagues/[leagueId]/guillotine/summary` route as PATCH,
 * because the app sits at the route-count ceiling (see app/api/leagues/join/route.ts).
 *
 * Rules:
 *  - integer, 1 <= start <= eliminationEndWeek (the config's end week, else the sport default)
 *  - refused once the season's first chop has happened — moving the start after a team is already
 *    gone would rewrite who was eligible to be chopped. ANY of the three chop records counts,
 *    because two chop pipelines write different tables (event log + roster state for the native
 *    engine, `GuillotineElimination` for the season engine).
 *  - 2026-12-16: refused when the season could not finish from that week, when it would leave Redemption
 *    before the first chop, or when a multi-week period would strand a special week. A 17-team NFL league
 *    could be moved to week 10 and end week 18 with 8 teams alive.
 */

import { prisma } from '@/lib/prisma'
import { getGuillotineConfig, upsertGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
import { calendarFitMessage, guillotineCalendarFit, latestFirstChopWeek, scheduleForFirstChopWeek } from '@/lib/guillotine/calendarFit'
import { ADVANCED_KEY, readAdvanced, type GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'
import { isPeriodEndWeek } from '@/lib/guillotine/eliminationPeriods'
import type { LeagueCalendar } from '@/lib/guillotine/leagueCalendar'
import { firstRedemptionWeek } from '@/lib/guillotine/redemption'
import type { GuillotineConfig } from '@/lib/guillotine/types'
import { resolveGuillySeasonScope, type GuillySeasonScopeDb } from '@/lib/guillotine/guillySeasonScope'

type CountDelegate = { count: (args: { where: Record<string, unknown> }) => Promise<number> }

export type FirstChopDb = {
  guillotineEventLog: CountDelegate
  guillotineRosterState: CountDelegate
  guillotineElimination: CountDelegate
  guillotineLeagueConfig: { findUnique: (args: { where: { leagueId: string }; select: { id: true } }) => Promise<{ id: string } | null> }
}

export type FirstChopDeps = {
  db: FirstChopDb
  getConfig: (leagueId: string) => Promise<GuillotineConfig | null>
  upsert: typeof upsertGuillotineConfig
  /** The league's saved calendar, to check the new week against. Absent or null = no check. */
  loadCalendar?: (leagueId: string) => Promise<LeagueCalendar | null>
  /** Save the opening chops at their new week. */
  saveSchedule?: (leagueId: string, from: GuillotineAdvanced, to: GuillotineAdvanced) => Promise<void>
}

const defaultDeps = (): FirstChopDeps => ({
  db: prisma as unknown as FirstChopDb,
  getConfig: getGuillotineConfig,
  upsert: upsertGuillotineConfig,
  loadCalendar: async (leagueId) => (await import('@/lib/guillotine/leagueCalendar')).loadLeagueCalendar(leagueId),
  saveSchedule: saveMovedSchedule,
})

/** Written under the league row lock, and only while the stored steps are still the ones that were moved. */
async function saveMovedSchedule(leagueId: string, from: GuillotineAdvanced, to: GuillotineAdvanced): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const row = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const stored = readAdvanced(row?.settings)
    if (!row || JSON.stringify(stored.steps) !== JSON.stringify(from.steps)) return
    const settings = { ...((row.settings as Record<string, unknown> | null) ?? {}), [ADVANCED_KEY]: { ...stored, steps: to.steps } }
    await tx.league.update({ where: { id: leagueId }, data: { settings: settings as object } })
  })
}

/**
 * Can the season run from `week`? The refusal to show, or the chop schedule to save beside it when the opening double
 * chops have to move with the first chop week (./calendarFit.ts `scheduleForFirstChopWeek`). Pure.
 */
export function checkFirstChopWeek(loaded: LeagueCalendar, week: number): { ok: true; schedule: GuillotineAdvanced | null } | { ok: false; error: string } {
  const { calendar, redemption, wipeout } = loaded
  if (week === calendar.startWeek) return { ok: true, schedule: null }
  const deadWeek = Object.keys(calendar.advanced.overrides).map(Number).find((w) => w >= week && !isPeriodEndWeek(w, week, calendar.periodWeeks))
  if (deadWeek != null) {
    return { ok: false, error: `Week ${deadWeek} has its own chop count, and from week ${week} a ${calendar.periodWeeks}-week period no longer ends there. Move or clear that special week first.` }
  }
  // Wipeout (./wipeout.ts) eliminates nobody: no field to shrink, and nobody to bring back.
  if (wipeout) return { ok: true, schedule: null }
  const firstBack = firstRedemptionWeek(week, calendar.periodWeeks)
  if (redemption.enabled && redemption.week != null && redemption.week < firstBack) {
    return { ok: false, error: `Redemption is set for week ${redemption.week}, before the first chop would happen. Move Redemption to week ${firstBack} or later, or turn it off, then move the first chop week.` }
  }
  const moved = { ...calendar, startWeek: week }
  const advanced = scheduleForFirstChopWeek(moved, calendar.startWeek)
  const fit = guillotineCalendarFit({ ...moved, advanced })
  // An earlier start only adds chops. It is never refused, even in a league that still cannot finish.
  if (!fit.fits && week > calendar.startWeek) {
    const latest = latestFirstChopWeek(calendar, calendar.startWeek)
    const advice = latest != null ? ` The latest first chop week that finishes the season is week ${latest}.` : ''
    const left = fit.survivorsAtEnd > calendar.threshold
    return {
      ok: false,
      error: left
        ? `Starting in week ${week} would leave ${fit.survivorsAtEnd} teams alive after week ${calendar.endWeek}.${advice}`
        : `${calendarFitMessage({ ...moved, advanced }, fit)}${advice}`,
    }
  }
  return { ok: true, schedule: advanced === calendar.advanced ? null : advanced }
}

export type FirstChopValidation =
  | { ok: true; week: number }
  | { ok: false; status: 400; error: string }

/** Pure range check. `endWeek` is the last chop week the config allows. */
export function validateFirstChopWeek(raw: unknown, endWeek: number): FirstChopValidation {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof n !== 'number' || !Number.isInteger(n)) {
    return { ok: false, status: 400, error: 'First chop week must be a whole number.' }
  }
  if (n < 1) return { ok: false, status: 400, error: 'First chop week must be week 1 or later.' }
  if (n > endWeek) {
    return { ok: false, status: 400, error: `First chop week must be on or before the last chop week (${endWeek}).` }
  }
  return { ok: true, week: n }
}

/**
 * True once any chop has been recorded for this league IN ITS CURRENT SEASON, by either chop engine.
 *
 * 2026-12-15: this counted every chop the league ever had. The event log and the per-season elimination rows are
 * never cleared, so from its second season on a league read as "already chopped" before a single team had gone:
 * the first chop week, the period length, Chop or Wipeout, how the season ends, the bye day and the chop auction
 * were all locked for good. The counts are now bounded to the current season (./guillySeasonScope.ts):
 *
 *   - a league in its first season, or one whose season cannot be told: every record counts, exactly as before;
 *   - a league with an earlier season: only records dated on or after the current Guilly season began, plus its own
 *     elimination rows. A chopped roster row with no date cannot be placed, so it still counts;
 *   - a league renewed for a new season that has not drafted yet: only records dated after that season was created
 *     (none, in practice), so the commissioner can set the new season up.
 */
export async function hasFirstChopHappened(leagueId: string, db: FirstChopDb = defaultDeps().db): Promise<boolean> {
  const scope = await resolveGuillySeasonScope(leagueId, db as unknown as GuillySeasonScopeDb)
  const since = scope?.since ?? null
  const [events, states, eliminations] = await Promise.all([
    // A Wipeout period (./wipeoutRun.ts) removes no team, so it leaves only its event: it locks the rules all the same.
    db.guillotineEventLog.count({ where: { leagueId, eventType: { in: ['chop', 'wipeout'] }, ...(since ? { createdAt: { gte: since } } : {}) } }),
    db.guillotineRosterState.count({
      where: since
        ? { leagueId, OR: [{ choppedAt: { gte: since } }, { choppedAt: null, choppedInPeriod: { not: null } }] }
        : { leagueId, OR: [{ choppedAt: { not: null } }, { choppedInPeriod: { not: null } }] },
    }),
    db.guillotineElimination.count({
      where: !since ? { leagueId } : scope?.seasonId ? { leagueId, seasonId: scope.seasonId } : { leagueId, eliminatedAt: { gte: since } },
    }),
  ])
  return events > 0 || states > 0 || eliminations > 0
}

export type UpdateFirstChopResult =
  | { ok: true; eliminationStartWeek: number; eliminationEndWeek: number; /** The chop schedule, when its opening chops moved too. */ advanced?: GuillotineAdvanced }
  | { ok: false; status: 400 | 404 | 409; error: string }

/**
 * Validate and save. Caller is responsible for the commissioner check.
 *
 * ⚠ When no config ROW exists yet, `getGuillotineConfig` derives one from `League.settings`, and
 * a bare `upsert({ eliminationStartWeek })` would CREATE the row with schema defaults for every
 * other field — silently replacing settings-derived values (teams per chop, end week…). So on
 * create the whole derived config is written, with only the start week changed.
 */
export async function updateGuillotineFirstChopWeek(
  leagueId: string,
  rawWeek: unknown,
  deps: FirstChopDeps = defaultDeps(),
): Promise<UpdateFirstChopResult> {
  const config = await deps.getConfig(leagueId)
  if (!config) return { ok: false, status: 404, error: 'Not a Guilly league' }

  const endWeek = config.eliminationEndWeek ?? 18
  const validation = validateFirstChopWeek(rawWeek, endWeek)
  if (!validation.ok) return validation

  if (await hasFirstChopHappened(leagueId, deps.db)) {
    return { ok: false, status: 409, error: 'The first chop has already happened — the first chop week can no longer change.' }
  }

  const loaded = deps.loadCalendar ? await deps.loadCalendar(leagueId).catch(() => null) : null
  const check = loaded ? checkFirstChopWeek(loaded, validation.week) : null
  if (check && !check.ok) return { ok: false, status: 400, error: check.error }
  // The schedule first: opening chops a few weeks ahead of the season still finish it, and chops behind it do not.
  if (loaded && check?.schedule) await deps.saveSchedule?.(leagueId, loaded.calendar.advanced, check.schedule)

  const row = await deps.db.guillotineLeagueConfig.findUnique({ where: { leagueId }, select: { id: true } })
  const input = row
    ? { eliminationStartWeek: validation.week }
    : {
        eliminationStartWeek: validation.week,
        eliminationEndWeek: config.eliminationEndWeek,
        teamsPerChop: config.teamsPerChop,
        correctionWindow: config.correctionWindow,
        customCutoffDayOfWeek: config.customCutoffDayOfWeek,
        customCutoffTimeUtc: config.customCutoffTimeUtc,
        statCorrectionHours: config.statCorrectionHours,
        tiebreakerOrder: config.tiebreakerOrder,
        dangerMarginPoints: config.dangerMarginPoints,
        rosterReleaseTiming: config.rosterReleaseTiming,
        commissionerOverride: config.commissionerOverride,
      }
  const saved = await deps.upsert(leagueId, input)
  if (!saved) return { ok: false, status: 404, error: 'League not found' }
  return {
    ok: true,
    eliminationStartWeek: saved.eliminationStartWeek,
    eliminationEndWeek: saved.eliminationEndWeek ?? endWeek,
    ...(check?.schedule ? { advanced: check.schedule } : {}),
  }
}
