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
 */

import { prisma } from '@/lib/prisma'
import { getGuillotineConfig, upsertGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'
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
}

const defaultDeps = (): FirstChopDeps => ({
  db: prisma as unknown as FirstChopDb,
  getConfig: getGuillotineConfig,
  upsert: upsertGuillotineConfig,
})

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
  | { ok: true; eliminationStartWeek: number; eliminationEndWeek: number }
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
  return { ok: true, eliminationStartWeek: saved.eliminationStartWeek, eliminationEndWeek: saved.eliminationEndWeek ?? endWeek }
}
