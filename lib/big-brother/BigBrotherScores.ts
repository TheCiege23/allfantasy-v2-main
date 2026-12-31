import { prisma } from '@/lib/prisma'
import { fantasyWeekForRound, readBigBrotherSeasonPlan } from './seasonPlan'

/**
 * Finalized fantasy scores, asked for by game round. The round is the "Round N" the house sees; the season plan says
 * which fantasy week decides it (./seasonPlan.ts). Missing or unfinished scores never become zero.
 */
async function scoredLeague(leagueId: string) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { season: true, settings: true } })
  if (!league) return null
  const plan = readBigBrotherSeasonPlan(league.settings)
  // A renewed league's season number moves on before its new game starts; the last game keeps its own scores.
  return { season: plan?.season ?? league.season, plan }
}

export async function getBigBrotherWeeklyScores(leagueId: string, round: number): Promise<Record<string, number>> {
  const league = await scoredLeague(leagueId)
  if (!league) return {}
  const week = fantasyWeekForRound(league.plan, round)
  const results = await prisma.teamWeekResult.findMany({ where: { leagueId, season: league.season, week, status: 'final' }, select: { rosterId: true, totalPoints: true } })
  return Object.fromEntries(results.filter(r => Number.isFinite(r.totalPoints)).map(r => [r.rosterId, r.totalPoints]))
}

/**
 * What the Veto competition compares: each team's best single starter in the round's fantasy week.
 *
 * 🛑 THE VETO USED THE SAME NUMBER AS THE HEAD OF HOUSEHOLD. Both were the team's total for the week, and the Head of
 * Household always plays in the Veto, so the team that had just won won again nearly every time. One big player can be
 * on anybody's team. Null when the week was scored without that detail; the caller then falls back to team totals.
 */
export async function getBigBrotherVetoScores(leagueId: string, round: number): Promise<Record<string, number> | null> {
  const league = await scoredLeague(leagueId)
  if (!league?.plan) return null
  const row = await latestWeekScored(leagueId, league.season, fantasyWeekForRound(league.plan, round))
  const best = (row?.metadata as { bestStarter?: unknown } | null)?.bestStarter
  if (!best || typeof best !== 'object' || Array.isArray(best)) return null
  const out: Record<string, number> = {}
  for (const [rosterId, value] of Object.entries(best as Record<string, unknown>)) {
    const points = (value as { points?: unknown } | null)?.points
    if (typeof points === 'number' && Number.isFinite(points)) out[rosterId] = points
  }
  return Object.keys(out).length ? out : null
}

/** The one player who won a team the Veto, for the message that says so. */
export async function getBigBrotherVetoDetail(leagueId: string, round: number, rosterId: string): Promise<{ playerName: string | null; points: number } | null> {
  const league = await scoredLeague(leagueId)
  if (!league?.plan) return null
  const row = await latestWeekScored(leagueId, league.season, fantasyWeekForRound(league.plan, round))
  const best = (row?.metadata as { bestStarter?: Record<string, { playerName?: unknown; points?: unknown } | undefined> } | null)?.bestStarter?.[rosterId]
  if (!best || typeof best.points !== 'number') return null
  return { playerName: typeof best.playerName === 'string' && best.playerName ? best.playerName : null, points: best.points }
}

/** The record of a scored fantasy week (written by ./nativeBigBrotherWeek.ts), newest first. */
export async function latestWeekScored(leagueId: string, season: number, week: number) {
  return prisma.bigBrotherAuditLog.findFirst({
    where: {
      leagueId,
      eventType: 'week_scored',
      AND: [{ metadata: { path: ['week'], equals: week } }, { metadata: { path: ['season'], equals: season } }],
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true, createdAt: true },
  })
}

/** A team's fantasy points through a game round (or the whole season so far), for every tie-break. */
export async function getBigBrotherSeasonPoints(leagueId: string, rosterId: string, throughRound: number | 'season'): Promise<number> {
  const league = await scoredLeague(leagueId)
  if (!league) return 0
  const through = throughRound === 'season' ? {} : { week: { lte: fantasyWeekForRound(league.plan, throughRound) } }
  const rows = await prisma.teamWeekResult.findMany({ where: { leagueId, season: league.season, rosterId, ...through, status: 'final' }, select: { totalPoints: true } })
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.totalPoints) ? row.totalPoints : 0), 0)
}
