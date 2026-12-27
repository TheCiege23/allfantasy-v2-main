import 'server-only'

import { prisma } from '@/lib/prisma'
import { readSurvivorFullSeasonPlan } from './survivorFullSeasonPlan'
import { loadWeekCouncilProgress } from './survivorWeekCouncilProgress'

/**
 * Why a sealed tribe swap may not open, or null when it may.
 *
 * `vote`: this week's Tribal Council is not over. Who votes and who can be voted out are read from live
 * tribe membership, so opening the new tribes between the final scores (which pick the attending tribe)
 * and the last read vote would change the ballot under the people voting. By default an NBA league's
 * lineup lock falls an hour before its vote closes, so a scheduled swap always lands here.
 *
 * `merged`: there are no tribes left to swap; opening it would pull the cast out of the merged tribe.
 */
export type SwapHold = 'vote' | 'merged' | null

type Db = Pick<typeof prisma, 'survivorGameState' | 'league' | 'survivorAuditEntry' | 'survivorTribalCouncil'>

export async function readSwapHold(leagueId: string, db: Db = prisma): Promise<SwapHold> {
  const game = await db.survivorGameState.findUnique({
    where: { leagueId },
    select: { currentWeek: true, mergeTriggeredAt: true, activeCouncilId: true, weekScoringFinalAt: true, needsTribalLock: true },
  })
  if (!game) return null
  if (game.mergeTriggeredAt) return 'merged'
  if (game.activeCouncilId) return 'vote'
  if (!game.weekScoringFinalAt) return null

  const league = await db.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  const plan = readSurvivorFullSeasonPlan(league?.settings)
  // Without a season plan the flag is the record: set by the final scores, cleared by the elimination.
  if (!plan) return game.needsTribalLock ? 'vote' : null
  if (!plan.eliminationWeeks.includes(game.currentWeek)) return null
  const progress = await loadWeekCouncilProgress(leagueId, game.currentWeek, plan.eliminationWeeks, db)
  if (!progress.done) return 'vote'
  // An elimination can be recorded before a host reads the votes. The new tribes would show who is missing.
  const latest = await db.survivorTribalCouncil.findFirst({
    where: { leagueId, week: game.currentWeek, status: { not: 'cancelled' } },
    orderBy: { councilNumber: 'desc' },
    select: { isRevealed: true },
  })
  return latest && !latest.isRevealed ? 'vote' : null
}
