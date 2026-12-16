import { prisma } from '@/lib/prisma'

import { resolveGuillotineEndgame, resolveCumulativeFinalWinner, type GuillotineEndgameFormat } from './endgameRules'
import { readPeriodWeeks } from './eliminationPeriods'
import { rosterIdForOwner } from './finishGuillotineSeason'
export type { GuillotineEndgameFormat } from './endgameRules'

export async function transitionToFinalStage(seasonId: string, scoringPeriod: number): Promise<void> {
  await prisma.guillotineSeason.update({
    where: { id: seasonId },
    data: {
      isInFinalStage: true,
      finalStageStartPeriod: scoringPeriod,
      status: 'final_stage',
    },
  })
}

export interface EndgameState {
  format: GuillotineEndgameFormat
  threshold: number
  aliveRosterIds: string[]
  inFinalStage: boolean
  /** Non-null only when the season is fully resolved and a single winner exists. */
  champion: string | null
}

/**
 * Compute current endgame state for a guillotine season. When alive count
 * drops to the configured threshold, caller should invoke transitionToFinalStage.
 */
export async function determineEndgameState(seasonId: string): Promise<EndgameState | null> {
  const g = await prisma.guillotineSeason.findFirst({
    where: { id: seasonId },
    include: {
      redraftSeason: {
        include: { rosters: { where: { isEliminated: false }, select: { id: true, leagueId: true, ownerId: true } } },
      },
    },
  })
  if (!g?.redraftSeason) return null
  const alive = g.redraftSeason.rosters
  const leagueId = g.leagueId
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true, guillotineEndgame: true } })
  const { format, threshold, cumulativePeriods } = resolveGuillotineEndgame(league ?? {})
  const aliveIds = alive.map((r) => r.id)
  let champion = aliveIds.length === 1 ? aliveIds[0]! : null
  if (format !== 'last_team_standing') {
    champion = null
    if (g.finalStageStartPeriod != null) {
      const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true } })
      // Placed exactly as the weekly chop places them (./nativeGuillotineWeek.ts): a team matched only by its
      // owner is scored and chopped every week, so reading the link alone left the final with no champion.
      const seasonIdByEngineId = new Map<string, string>()
      for (const team of alive) {
        const engineId = rosters.find(row => row.redraftRosterId === team.id)?.id ?? rosterIdForOwner(team.ownerId, rosters)
        if (engineId) seasonIdByEngineId.set(engineId, team.id)
      }
      const engineIds = [...seasonIdByEngineId.keys()]
      if (engineIds.length === aliveIds.length) {
        // The whole season's scores: the final's periods decide, and the season total breaks a tie.
        const seasonScores = await prisma.guillotinePeriodScore.findMany({ where: { leagueId, season: g.season, rosterId: { in: engineIds } }, select: { rosterId: true, weekOrPeriod: true, periodPoints: true } })
        // Two-week periods (MLB) are keyed by their last week, so the final's periods sit two weeks apart.
        const periodWeeks = readPeriodWeeks(league?.settings)
        const scores = seasonScores.filter(row => row.weekOrPeriod >= g.finalStageStartPeriod! && row.weekOrPeriod < g.finalStageStartPeriod! + cumulativePeriods * periodWeeks)
        const seasonTotals = new Map<string, number>()
        for (const row of seasonScores) seasonTotals.set(row.rosterId, (seasonTotals.get(row.rosterId) ?? 0) + row.periodPoints)
        const winner = resolveCumulativeFinalWinner(engineIds, g.finalStageStartPeriod, g.currentScoringPeriod, cumulativePeriods, scores, seasonTotals, periodWeeks)
        champion = winner ? seasonIdByEngineId.get(winner) ?? null : null
      }
    }
  }
  return {
    format,
    threshold,
    aliveRosterIds: aliveIds,
    inFinalStage: aliveIds.length <= threshold,
    champion,
  }
}

export async function determineFinalChampion(seasonId: string): Promise<string | null> {
  const state = await determineEndgameState(seasonId)
  return state?.champion ?? null
}
