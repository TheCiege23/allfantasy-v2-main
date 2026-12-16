/**
 * Create a guillotine league's season shell, once its RedraftSeason exists.
 *
 * 🛑 THIS ONLY EVER HAPPENED IF A COMMISSIONER POSTED TO `/api/guillotine/season`
 * BY HAND. The create path writes `GuillotineLeagueConfig` in the same
 * transaction as the league — that half has always worked — and then nothing
 * ever created the `GuillotineSeason` the elimination engine, the chop audit,
 * the survival log and the waiver-release engine all hang off. Measured
 * 2026-09-07: `guillotine_seasons` holds ZERO rows in production against 12
 * guillotine leagues.
 *
 * ⚠ IT CANNOT BE DONE AT LEAGUE CREATE, WHICH IS WHERE IT LOOKS LIKE IT BELONGS.
 * `GuillotineSeason.redraftSeasonId` is a required unique FK, and
 * `totalTeamsStarted` / `currentTeamsActive` are counts of `RedraftRoster` rows.
 * Neither exists until the draft finalizes — `syncCompletedDraftToRedraftSeason`
 * is what creates them. So the hook is post-draft, beside the sync that produces
 * its dependency, not in the create transaction beside the config.
 *
 * ⚠ AND GUILLOTINE DOES REACH THAT SYNC, WHICH IS NOT OBVIOUS FROM ITS NAME.
 * `syncCompletedDraftToRedraftSeason` gates on
 * `leagueType === 'redraft' || isDynasty === false`, and `leagueModeColumns`
 * sets `isDynasty` false for guillotine — so it qualifies through the second
 * arm. If that gate is ever narrowed to the first arm alone, this stops firing
 * and guillotine loses its season shell again with nothing going red.
 */

import { prisma } from '@/lib/prisma'
import { isGuillotineLeague } from '@/lib/guillotine/GuillotineLeagueConfig'

export type EnsureGuillotineSeasonResult =
  | { ok: true; created: boolean; seasonId: string }
  | { ok: false; reason: 'NOT_GUILLOTINE' | 'REDRAFT_SEASON_NOT_FOUND' | 'NO_ROSTERS' }

/**
 * Idempotent: returns the existing season when one is already attached.
 *
 * `redraftSeasonId` is `@unique`, so a concurrent second call would raise rather
 * than duplicate — but the read-then-create window is real (the post-draft
 * artifacts run is itself throttled, not locked), so the create is guarded and a
 * lost race resolves by returning the winner's row instead of throwing.
 */
export async function ensureGuillotineSeason(input: {
  leagueId: string
  redraftSeasonId: string
}): Promise<EnsureGuillotineSeasonResult> {
  if (!(await isGuillotineLeague(input.leagueId))) {
    return { ok: false, reason: 'NOT_GUILLOTINE' }
  }

  const redraftSeason = await prisma.redraftSeason.findFirst({
    where: { id: input.redraftSeasonId, leagueId: input.leagueId },
    select: { id: true, sport: true, season: true },
  })
  if (!redraftSeason) return { ok: false, reason: 'REDRAFT_SEASON_NOT_FOUND' }

  const existing = await prisma.guillotineSeason.findFirst({
    where: { redraftSeasonId: redraftSeason.id },
    select: { id: true, currentScoringPeriod: true, totalTeamsStarted: true },
  })
  if (existing) {
    if (existing.currentScoringPeriod === 0) {
      await refreshTeamCountsBeforeFirstPeriod(existing.id, redraftSeason.id, existing.totalTeamsStarted)
    }
    return { ok: true, created: false, seasonId: existing.id }
  }

  const rosters = await prisma.redraftRoster.count({ where: { seasonId: redraftSeason.id } })
  // A guillotine season is defined by how many teams it starts with — that is
  // the number the chop line counts down from. Creating one with zero would
  // produce a season that eliminates nobody and reports itself healthy.
  if (rosters === 0) return { ok: false, reason: 'NO_ROSTERS' }

  let created: { id: string; createdAt: Date }
  try {
    created = await prisma.guillotineSeason.create({
      data: {
        leagueId: input.leagueId,
        redraftSeasonId: redraftSeason.id,
        sport: redraftSeason.sport,
        season: redraftSeason.season,
        status: 'setup',
        totalTeamsStarted: rosters,
        currentTeamsActive: rosters,
        currentScoringPeriod: 0,
      },
      select: { id: true, createdAt: true },
    })
  } catch {
    // Lost the unique race: somebody else created it between the read above and
    // this write. Their row is as good as ours.
    const winner = await prisma.guillotineSeason.findFirst({
      where: { redraftSeasonId: redraftSeason.id },
      select: { id: true },
    })
    if (winner) return { ok: true, created: false, seasonId: winner.id }
    throw new Error('guillotine season create failed')
  }
  // Outside the try: a failure here is not a lost create race, and must not be read as one.
  await clearPriorSeasonChops(input.leagueId, created.id, created.createdAt)
  return { ok: true, created: true, seasonId: created.id }
}

/**
 * The starting team counts follow the season's rosters until the first period is recorded.
 *
 * 🛑 THEY WERE WRITTEN ONCE, WHEN THE ROW WAS CREATED. The season's rosters are written one team at a
 * time, so a row created while the draft was still being written (a score-sync tick, the commissioner's
 * button) or before a team's failed roster write was retried kept the smaller number for good.
 * `recordChopAudit` counts down from it, so the final stage opened that many teams early.
 *
 * Period 0 is in the `where` as well as checked by the caller: the first chop's audit sets the period
 * and subtracts from the count in one update, so a late refresh can never undo that subtraction.
 */
async function refreshTeamCountsBeforeFirstPeriod(seasonId: string, redraftSeasonId: string, counted: number): Promise<void> {
  const rosters = await prisma.redraftRoster.count({ where: { seasonId: redraftSeasonId } })
  if (rosters === 0 || rosters === counted) return
  await prisma.guillotineSeason.updateMany({
    where: { id: seasonId, currentScoringPeriod: 0 },
    data: { totalTeamsStarted: rosters, currentTeamsActive: rosters },
  })
}

/**
 * A new season starts every team alive.
 *
 * 🛑 `GuillotineRosterState` IS KEYED BY LEAGUE ROSTER, NOT BY SEASON, AND A LEAGUE ROSTER OUTLIVES
 * ITS SEASON. Left alone, every team chopped last year is still "chopped" in year two: its waiver
 * claims are refused (`guillotineGuard`), the danger and standings views drop it, the chop sweep
 * refuses the week because that team has a score but no place in the engine's field, and the week
 * counter resumes from last year's final chop.
 *
 * Last season's chops are not lost by clearing them — each is recorded per season in
 * `GuillotineElimination` and `GuillotineSurvivalLog`. Only a league that has had a guillotine
 * season before is touched; the bound is the new season's creation time, the same one the engine
 * uses to tell this season's chops from a previous year's.
 */
async function clearPriorSeasonChops(leagueId: string, seasonId: string, seasonCreatedAt: Date): Promise<void> {
  const prior = await prisma.guillotineSeason.findFirst({
    where: { leagueId, id: { not: seasonId }, createdAt: { lt: seasonCreatedAt } },
    select: { id: true },
  })
  if (!prior) return
  await prisma.guillotineRosterState.updateMany({
    where: { leagueId, choppedAt: { not: null, lt: seasonCreatedAt } },
    data: { choppedAt: null, choppedInPeriod: null, choppedReason: null },
  })
}
