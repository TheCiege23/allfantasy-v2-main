import 'server-only'

import { prisma } from '@/lib/prisma'
import { NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { isPreLeagueMatchup } from '@/lib/redraft/preLeagueWeeksRules'
import { readCrownAtStake } from './service'
import { kothBonusForWeek } from './state'
import { crownLossChance, seasonLeftAfterNext, type KingTradeRisk } from './tradeRisk'

/**
 * The King of a league and what they stand to lose, from the league's own finished weeks: every team's
 * score, and every player's points under this league's scoring. Null when there is nothing to lose
 * (`readCrownAtStake`) or nothing to go on.
 *
 * Only decided weeks are read, so a week still being played or corrected never moves a grade.
 */
export async function loadKingTradeRisk(leagueId: string): Promise<KingTradeRisk | null> {
  const stake = await readCrownAtStake(leagueId)
  if (!stake || stake.decidedWeeks < 1) return null
  const [games, points, players] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { seasonId: stake.seasonId, week: { lte: stake.decidedWeeks } },
    }),
    prisma.leaguePlayerWeeklyScore.findMany({
      where: { leagueId, source: NATIVE_PLAYER_SCORE_SOURCE, seasonYear: stake.season, week: { lte: stake.decidedWeeks } },
      select: { playerId: true, week: true, points: true, isStarter: true },
    }),
    prisma.redraftRosterPlayer.findMany({
      where: { roster: { seasonId: stake.seasonId } },
      select: { rosterId: true, playerId: true, position: true, droppedAt: true },
    }),
  ])

  // Every team's week as it was played, with the crown's own bonus taken back out of whoever held it.
  const scores = new Map<number, Map<string, number>>()
  for (const game of games) {
    if (game.isMedianMatchup || isPreLeagueMatchup(game) || game.status === 'scheduled') continue
    const crown = kothBonusForWeek(stake.state, game.week)
    const week = scores.get(game.week) ?? new Map<string, number>()
    scores.set(game.week, week)
    for (const [rosterId, score] of [[game.homeRosterId, game.homeScore], [game.awayRosterId, game.awayScore]] as const) {
      if (!rosterId || score == null || week.has(rosterId)) continue
      week.set(rosterId, Number(score) - (crown?.rosterId === rosterId ? crown.points : 0))
    }
  }
  const lose = crownLossChance({ king: stake.king, mode: stake.rules.crownMode, bonus: stake.bonus, weeks: [...scores.values()] })
  if (lose == null) return null

  const weeks = new Map<number, Map<string, { points: number; isStarter: boolean }>>()
  for (const row of points) {
    const week = weeks.get(row.week) ?? new Map<string, { points: number; isStarter: boolean }>()
    weeks.set(row.week, week)
    week.set(row.playerId, { points: row.points, isStarter: row.isStarter })
  }
  if (weeks.size === 0) return null

  return {
    kingRosterId: stake.king,
    lose,
    lostShare: seasonLeftAfterNext(stake.state.lastDecidedWeek, stake.totalWeeks),
    dropCount: stake.rules.dropCount,
    sport: stake.sport,
    weeks: [...weeks].sort(([a], [b]) => a - b).map(([, week]) => week),
    positions: new Map(players.map((p) => [p.playerId, p.position])),
    held: players.filter((p) => p.rosterId === stake.king && p.droppedAt == null).map((p) => p.playerId),
  }
}
