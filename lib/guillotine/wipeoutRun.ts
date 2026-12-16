import { prisma } from '@/lib/prisma'
import { resolveTiebreak } from './GuillotineTiebreakResolver'
import { getDraftSlotByRoster } from './GuillotineWeekEvaluator'
import { draftSlotTiebreakLastWeek } from './eliminationPeriods'
import { releaseNativeChoppedPlayers } from './nativeChopRelease'
import { wipeoutPeriodIndex, wipesForPeriod } from './wipeout'
import type { TiebreakStep } from './types'

/**
 * One Wipeout period (./wipeout.ts): the lowest teams lose every player to waivers and stay in the league.
 *
 * Called by the weekly driver (./nativeGuillotineWeek.ts) in place of the chop engine, AFTER it has sealed and
 * scored the period and saved its scores, under the same chop lock. Recorded once per period as a `wipeout`
 * event keyed by season and week, so a retry finishes the release without wiping anybody a second time.
 *
 * A week the commissioner set to "no chop" (./chopSchedule.ts, an override of 0) wipes nobody (2026-12-16): the
 * period is recorded as played and the season moves on. The count still grows with the calendar, so the period after
 * it wipes what it always would have.
 *
 * Ties follow the league's tiebreak order. "Commissioner decides" is skipped here: nobody leaves the league, and the
 * period must not wait on a pick the chop's own ask (./commissionerTiebreak.ts) was not built for.
 */
export const WIPEOUT_EVENT = 'wipeout' as const

export type WipeoutResult =
  | { ok: true; week: number; wipedRedraftRosterIds: string[]; count: number; already: boolean }
  | { ok: false; reason: string }

export async function runWipeoutPeriod(input: {
  leagueId: string
  season: number
  week: number
  startWeek: number
  periodWeeks: number
  tiebreakerOrder: TiebreakStep[]
  guillotineSeasonId: string | null
  /** The period's scores in the ENGINE's id space (league Roster ids), every team in the league. */
  periodScores: Array<{ rosterId: string; periodPoints: number; seasonPointsCumul: number; benchPoints?: number; previousPeriodPoints?: number }>
  /** Engine roster id -> the season's redraft roster id. */
  redraftIdForEngine: ReadonlyMap<string, string>
  /** The commissioner set this week to "no chop". */
  noWipe?: boolean
  now: Date
}): Promise<WipeoutResult> {
  const key = `${input.season}:w${input.week}`
  const done = await prisma.guillotineEventLog.findFirst({
    where: { leagueId: input.leagueId, eventType: WIPEOUT_EVENT, metadata: { path: ['key'], equals: key } },
    select: { metadata: true },
  })
  if (done) {
    const ids = ((done.metadata as { wipedRedraftRosterIds?: unknown } | null)?.wipedRedraftRosterIds ?? []) as string[]
    // A run that recorded the wipe but stopped before the release finishes it; the release only drops what is held.
    await releaseNativeChoppedPlayers({ leagueId: input.leagueId, guillotineSeasonId: input.guillotineSeasonId, week: input.week, redraftRosterIds: ids, now: input.now })
    return { ok: true, week: input.week, wipedRedraftRosterIds: ids, count: ids.length, already: true }
  }

  if (input.noWipe) {
    await advanceSeason(input.guillotineSeasonId, input.week)
    return { ok: true, week: input.week, wipedRedraftRosterIds: [], count: 0, already: false }
  }

  const count = wipesForPeriod(wipeoutPeriodIndex(input.week, input.startWeek, input.periodWeeks), input.periodScores.length)
  if (count === 0) return { ok: false, reason: 'not_enough_teams' }
  const resolved = resolveTiebreak({
    candidates: input.periodScores,
    tiebreakerOrder: input.tiebreakerOrder.filter((s) => s !== 'commissioner'),
    teamsPerChop: count,
    weekOrPeriod: input.week,
    draftSlotByRoster: await getDraftSlotByRoster(input.leagueId),
    draftSlotLastWeek: draftSlotTiebreakLastWeek(input.startWeek, input.periodWeeks),
    tiebreakSeed: `${input.leagueId}:${input.season}`,
  })
  const wiped = resolved.choppedRosterIds.map((id) => input.redraftIdForEngine.get(id)).filter((id): id is string => !!id)
  if (wiped.length !== resolved.choppedRosterIds.length || wiped.length === 0) return { ok: false, reason: 'roster_mapping_incomplete' }

  // Recorded BEFORE the release: a crash between the two finishes the release on the next run, never re-picks.
  await prisma.guillotineEventLog.create({
    data: {
      leagueId: input.leagueId,
      eventType: WIPEOUT_EVENT,
      metadata: { key, week: input.week, count, wipedRedraftRosterIds: wiped, wipedRosterIds: resolved.choppedRosterIds, tiebreak: resolved.stepUsed ?? null } as object,
    },
  })
  await releaseNativeChoppedPlayers({ leagueId: input.leagueId, guillotineSeasonId: input.guillotineSeasonId, week: input.week, redraftRosterIds: wiped, now: input.now })
  await advanceSeason(input.guillotineSeasonId, input.week)
  return { ok: true, week: input.week, wipedRedraftRosterIds: wiped, count, already: false }
}

/** The period is done: the driver's next run looks at the one after it. */
async function advanceSeason(guillotineSeasonId: string | null, week: number): Promise<void> {
  if (!guillotineSeasonId) return
  const current = await prisma.guillotineSeason.findUnique({ where: { id: guillotineSeasonId }, select: { currentScoringPeriod: true } })
  await prisma.guillotineSeason.update({
    where: { id: guillotineSeasonId },
    data: { currentScoringPeriod: Math.max(week, current?.currentScoringPeriod ?? 0), status: 'active' },
  })
}
