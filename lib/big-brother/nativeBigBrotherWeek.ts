/**
 * Score a native Big Brother league's finished weeks, once each, for the teams still in the house.
 *
 * 🛑 NOTHING EVER WROTE THE SCORES THE GAME IS PLAYED ON. The Head of Household, the Veto and every tie-break read
 * `TeamWeekResult`, which only the head-to-head and Survivor engines fill. A Big Brother league has neither, so its
 * competitions waited for a week that could never be final, or fell back to a random draw. This pass, run from
 * score-sync beside the Guilly one, closes that gap:
 *   1. the game starts once the league has drafted (./startBigBrotherSeason.ts);
 *   2. the league's week follows the real calendar (the hourly roll skips this format);
 *   3. each finished week is sealed by the week finalizer, and every team still in the house is scored from it;
 *   4. a finished season is closed and archived with its champion (./finishBigBrotherSeason.ts).
 *
 * What a week scored is kept as sealed, exactly as in a head-to-head league: the finalizer waits for the provider's
 * overnight corrections first, and a competition already announced is never decided twice.
 */
import type { Prisma } from '@prisma/client'
import { acquireAutomationLock, releaseAutomationLock } from '@/lib/automation/locks'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { prisma } from '@/lib/prisma'
import { scoreRosterForWeek } from '@/lib/redraft/scoringEngine'
import { finalizeRedraftWeek } from '@/lib/redraft/weekFinalizer'
import { getExcludedRosterIds } from './bigBrotherGuard'
import { finishBigBrotherSeason } from './finishBigBrotherSeason'
import { isBigBrotherLeagueLike } from './isBigBrotherLeagueLike'
import { loadBigBrotherRosterLinks } from './rosterLinks'
import { ensureBigBrotherSeasonStarted } from './startBigBrotherSeason'

export type NativeBigBrotherResult = {
  seasonId: string
  outcome:
    | 'not_big_brother'
    | 'waiting_for_draft'
    | 'waiting_for_schedule'
    | 'too_few_teams'
    | 'run_by_hand'
    | 'waiting'
    | 'locked'
    | 'up_to_date'
    | 'week_scored'
    | 'season_complete'
  week?: number
  reason?: string
}

export type NativeBigBrotherDeps = {
  now?: () => Date
  /** Refills a past week's stats when the finalizer refuses it for coverage (score-sync's own callback). */
  syncWeekStats?: (args: { seasonId: string; week: number }) => Promise<unknown>
}

const LOCK_TTL_MS = 5 * 60 * 1000
/** A league that fell behind catches up over a few passes instead of holding up every other league's scores. */
const WEEKS_PER_RUN = 3

/** Same rule as the Guilly week: only a fetch that really returned lines proves a missing starter did not play. */
function freshFetchProvesNonAppearance(sync: unknown): boolean {
  const s = sync as { providerRows?: unknown; rateLimited?: unknown } | null | undefined
  return typeof s?.providerRows === 'number' && s.providerRows > 0 && s.rateLimited !== true
}

export async function runNativeBigBrotherWeek(
  input: { seasonId: string; currentFantasyWeek: number; currentWeekComplete?: boolean },
  deps: NativeBigBrotherDeps = {},
): Promise<NativeBigBrotherResult> {
  const base = { seasonId: input.seasonId }
  const now = deps.now?.() ?? new Date()
  const season = await prisma.redraftSeason.findUnique({
    where: { id: input.seasonId },
    select: { id: true, leagueId: true, season: true, status: true, totalWeeks: true, league: { select: { leagueType: true, leagueVariant: true, platform: true } } },
  })
  if (!season?.league || !isBigBrotherLeagueLike(season.league) || !isNativePlatform(season.league.platform)) return { ...base, outcome: 'not_big_brother' }
  if (season.status === 'complete') {
    const done = await finishBigBrotherSeason(season.leagueId, season.season)
    return { ...base, outcome: 'season_complete', reason: done.reason }
  }

  const game = await ensureBigBrotherSeasonStarted(season.leagueId, now)
  if (game.state === 'playing' || game.state === 'run_by_hand') {
    // Nothing else moves this format's week (lib/season-week/standardSeasonScope.ts), so waivers and lineups follow it here.
    const calendarWeek = Math.min(Math.max(1, input.currentFantasyWeek), season.totalWeeks)
    await prisma.redraftSeason.updateMany({ where: { id: season.id, currentWeek: { lt: calendarWeek } }, data: { currentWeek: calendarWeek } })
  }
  if (game.state !== 'playing') return { ...base, outcome: game.state }
  const { plan } = game
  if (plan.season !== season.season) return { ...base, outcome: 'waiting', reason: 'other_season' }

  // The winner is known: nothing more is scored, and the season is closed if that was still owed.
  const finale = await prisma.bigBrotherAuditLog.findFirst({ where: { leagueId: season.leagueId, eventType: 'finale_vote' }, select: { id: true } })
  if (finale) {
    const done = await finishBigBrotherSeason(season.leagueId, season.season)
    return { ...base, outcome: 'season_complete', reason: done.reason }
  }

  const lastFinished = Math.min(input.currentWeekComplete === true ? input.currentFantasyWeek : input.currentFantasyWeek - 1, season.totalWeeks)
  const scored = await scoredWeeks(season.leagueId, season.season)
  const due: number[] = []
  for (let week = plan.startWeek; week <= lastFinished; week++) if (!scored.has(week)) due.push(week)
  if (due.length === 0) return { ...base, outcome: 'up_to_date' }

  const owner = `native-big-brother:${season.id}:${now.getTime()}`
  const lockKey = `big-brother-week:${season.leagueId}`
  const lock = await acquireAutomationLock(lockKey, { ttlMs: LOCK_TTL_MS, owner })
  if (!lock.ok) return { ...base, outcome: 'locked', reason: lock.reason }
  try {
    let last: number | null = null
    // In order, and no further than the first week that cannot close: a later round never overtakes an earlier one.
    for (const week of due.slice(0, WEEKS_PER_RUN)) {
      const refusal = await sealWeek(season.id, week, deps)
      if (refusal) return { ...base, outcome: last == null ? 'waiting' : 'week_scored', week: last ?? week, reason: refusal }
      await scoreWeek({ leagueId: season.leagueId, seasonId: season.id, seasonYear: season.season, week })
      last = week
    }
    return { ...base, outcome: 'week_scored', week: last ?? undefined }
  } finally {
    await releaseAutomationLock(lockKey, owner).catch(() => undefined)
  }
}

async function scoredWeeks(leagueId: string, season: number): Promise<Set<number>> {
  const rows = await prisma.bigBrotherAuditLog.findMany({
    where: { leagueId, eventType: 'week_scored', metadata: { path: ['season'], equals: season } },
    select: { metadata: true },
  })
  return new Set(rows.map((r) => (r.metadata as { week?: unknown } | null)?.week).filter((w): w is number => typeof w === 'number'))
}

/** Every game final, the correction wait over and the stats in; one refill when stats are what is missing. */
async function sealWeek(seasonId: string, week: number, deps: NativeBigBrotherDeps): Promise<string | null> {
  let sealed = await finalizeRedraftWeek({ seasonId, week })
  const backfillable = ['stat_coverage_below_floor', 'game_stats_missing', 'game_stats_missing_escalated'].includes(String(sealed.refusal))
  if (backfillable && deps.syncWeekStats) {
    const backfill = await deps.syncWeekStats({ seasonId, week })
    sealed = await finalizeRedraftWeek({ seasonId, week, allowProvenNonAppearanceBelowFloor: freshFetchProvesNonAppearance(backfill) })
  }
  return sealed.refusal ? String(sealed.refusal) : null
}

async function scoreWeek(args: { leagueId: string; seasonId: string; seasonYear: number; week: number }): Promise<void> {
  const { leagueId, seasonId, seasonYear, week } = args
  const [{ links, unlinked }, evicted, config] = await Promise.all([
    loadBigBrotherRosterLinks(leagueId, seasonId),
    getExcludedRosterIds(leagueId),
    prisma.bigBrotherLeagueConfig.findUnique({ where: { leagueId }, select: { id: true } }),
  ])
  if (!config) throw new Error('Big Brother config not found')
  const out = new Set(evicted)
  // An evicted team scores nothing from here on (PRD §5.3): its players are already on waivers.
  const playing = links.filter((l) => !out.has(l.rosterId))

  const totals = new Map<string, number>()
  const best: Record<string, { playerId: string; playerName: string | null; points: number }> = {}
  for (const team of playing) {
    const score = await scoreRosterForWeek({ leagueId, rosterId: team.redraftRosterId, week, seasonYear, collectPlayerPoints: true })
    totals.set(team.rosterId, Math.round(score.points * 100) / 100)
    const top = (score.playerPoints ?? []).filter((p) => p.isStarter).sort((a, b) => b.points - a.points || a.playerId.localeCompare(b.playerId))[0]
    // A team with nobody starting still has a number, or the Veto would wait for it forever.
    best[team.rosterId] = { playerId: top?.playerId ?? '', playerName: null, points: Math.round((top?.points ?? 0) * 100) / 100 }
  }
  // A team with no season roster cannot score, and must not hold up a competition every team has to finish.
  for (const rosterId of unlinked) if (!out.has(rosterId)) { totals.set(rosterId, 0); best[rosterId] = { playerId: '', playerName: null, points: 0 } }

  const names = await prisma.redraftRosterPlayer.findMany({
    where: { rosterId: { in: playing.map((l) => l.redraftRosterId) }, playerId: { in: Object.values(best).map((b) => b.playerId).filter(Boolean) } },
    select: { playerId: true, playerName: true },
  })
  const nameOf = new Map(names.map((n) => [n.playerId, n.playerName]))
  for (const entry of Object.values(best)) entry.playerName = nameOf.get(entry.playerId) ?? null

  await prisma.$transaction(async (tx) => {
    for (const [rosterId, totalPoints] of totals) {
      await tx.teamWeekResult.upsert({
        where: { leagueId_season_week_rosterId: { leagueId, season: seasonYear, week, rosterId } },
        create: { leagueId, season: seasonYear, week, rosterId, totalPoints, status: 'final' },
        update: { totalPoints, status: 'final' },
      })
    }
    for (const team of playing) {
      const sum = await tx.teamWeekResult.aggregate({ where: { leagueId, season: seasonYear, rosterId: team.rosterId, status: 'final' }, _sum: { totalPoints: true } })
      await tx.redraftRoster.update({ where: { id: team.redraftRosterId }, data: { pointsFor: Math.round((sum._sum.totalPoints ?? 0) * 100) / 100 } })
    }
    // Written last and together with the scores: this row is what says the week is done.
    await tx.bigBrotherAuditLog.create({
      data: { leagueId, configId: config.id, eventType: 'week_scored', metadata: { season: seasonYear, week, teams: totals.size, bestStarter: best } as Prisma.InputJsonValue },
    })
  })
}
