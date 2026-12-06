import 'server-only'

import { prisma } from '@/lib/prisma'
import { scoreRosterForWeek } from '@/lib/redraft/scoringEngine'

type FinalScore = { rosterId: string; totalPoints: number }
type LinkedRoster = { id: string; redraftRosterId: string | null }

/** Native redraft seals player scores. Chop Night publishes the corresponding team totals before it eliminates anyone. */
export async function publishMissingSGRedraftScores(
  leagueId: string,
  season: number,
  week: number,
  active: readonly LinkedRoster[],
  existing: readonly FinalScore[],
): Promise<FinalScore[]> {
  const recorded = new Set(existing.map((score) => score.rosterId))
  const missing = active.filter((roster) => !recorded.has(roster.id))
  if (missing.length === 0) return [...existing]

  const redraft = await prisma.redraftSeason.findFirst({
    where: { leagueId, season }, orderBy: { createdAt: 'desc' }, select: { id: true },
  })
  if (!redraft) return [...existing]

  const linked = await prisma.redraftRoster.findMany({
    where: { leagueId, seasonId: redraft.id, id: { in: missing.flatMap((roster) => roster.redraftRosterId ?? []) } },
    select: { id: true },
  })
  if (linked.length !== missing.length) return [...existing]

  const totals: FinalScore[] = []
  for (const roster of missing) {
    const score = await scoreRosterForWeek({ leagueId, rosterId: roster.redraftRosterId!, week, seasonYear: season })
    if (!score.allFinal || !score.starterCount || score.scoredStarterCount !== score.starterCount ||
        score.missingPlayerIds.length || !Number.isFinite(score.points)) return [...existing]
    totals.push({ rosterId: roster.id, totalPoints: score.points })
  }

  const where = { leagueId, season, week }
  return prisma.$transaction(async (tx) => {
    for (const total of totals) {
      await tx.teamWeekResult.updateMany({
        where: { ...where, rosterId: total.rosterId, status: { not: 'final' } },
        data: { totalPoints: total.totalPoints, status: 'final' },
      })
    }
    await tx.teamWeekResult.createMany({
      data: totals.map((total) => ({ ...where, ...total, status: 'final' })),
      skipDuplicates: true,
    })
    return tx.teamWeekResult.findMany({ where: { ...where, status: 'final' }, select: { rosterId: true, totalPoints: true } })
  })
}
