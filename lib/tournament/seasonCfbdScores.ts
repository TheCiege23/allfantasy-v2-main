import 'server-only'
import type { PrismaClient } from '@prisma/client'
import { bridgeNcaafRosterIdsToCfbdIds } from '@/lib/redraft/ncaafGameLogIdBridge'
import { normalizeCfbdGameStats } from '@/lib/scoring-runtime/ncaafStatNormalization'
import { cfbdScheduleTeamKeys } from '@/lib/sports-data/collegeTeamNames'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { CFBD_GAME_LOG_SOURCE, NCAAF_WEEK_SETTLE_MS } from '@/lib/stats/cfbdGameLogs'
import type { HistoricalPeriod, HistoricalPlayerState } from './seasonProviderScores'

export async function loadSeasonCfbdPeriod(
  db: PrismaClient,
  season: number,
  period: { players: HistoricalPlayerState[]; startsAt: Date; endsAt: Date; now: Date; minimumGames: number },
): Promise<HistoricalPeriod> {
  const { players, startsAt, endsAt, now, minimumGames } = period
  const [schedule, bridge] = await Promise.all([
    db.sportsGame.findMany({ where: { sport: 'NCAAF', season, source: 'cfbd', seasonType: 'regular' } }),
    bridgeNcaafRosterIdsToCfbdIds(db, players.map(player => player.playerId)),
  ])
  if (bridge.ambiguous.length) throw new Error('Tournament college football stats have an ambiguous CFBD athlete identity.')

  const school = (name: string | null | undefined) => cfbdScheduleTeamKeys(name).exact
  const playableGames = schedule.filter(game => {
    const status = normalizeGameStatus(game.status)
    return status !== 'postponed' && status !== 'cancelled'
  })
  const slate = playableGames.filter(game => game.startTime && game.startTime >= startsAt && game.startTime < endsAt)
  const scheduledSchools = new Set(playableGames.flatMap(game => [school(game.homeTeam), school(game.awayTeam)]).filter(Boolean))
  const byGame = new Map(slate.map(game => ['cfbd:' + game.externalId, game]))
  const weeks = [...new Set(slate.flatMap(game => game.week == null ? [] : [game.week]))]
  const [rows, ledger] = await Promise.all([
    db.playerGameStat.findMany({ where: {
      season, sportType: 'NCAAF', source: CFBD_GAME_LOG_SOURCE,
      playerId: { in: bridge.cfbdIds }, gameId: { in: [...byGame.keys()] },
    } }),
    db.statIngestionJob.findMany({ where: {
      season, sportType: 'NCAAF', source: CFBD_GAME_LOG_SOURCE, status: 'completed',
      weekOrRound: { in: weeks }, completedAt: { lte: now }, statCount: { gt: 0 },
    }, select: { weekOrRound: true, completedAt: true } }),
  ])
  const boxes = new Map(rows.map(row => [JSON.stringify([bridge.rosterIdFor(row.playerId), row.gameId]), row]))
  const unresolved = new Set(bridge.unresolved)
  const missing = new Set<string>()
  const eligible: HistoricalPeriod['eligible'] = []
  const contributions: HistoricalPeriod['contributions'] = []
  for (const player of players) {
    const team = school(player.team)
    if (!scheduledSchools.has(team) || unresolved.has(player.playerId)) {
      missing.add(player.playerId)
      continue
    }
    const games = slate.filter(game => team === school(game.homeTeam) || team === school(game.awayTeam))
    if (games.length) eligible.push(player)
    for (const game of games) {
      const row = boxes.get(JSON.stringify([player.playerId, 'cfbd:' + game.externalId]))
      const snapshot = row?.statPayload as { _team?: string } | null
      const stats = row ? normalizeCfbdGameStats(row.normalizedStatMap) : null
      // A missing athlete row can also be a partial box. Leave it under review.
      if (!row || row.weekOrRound !== game.week || school(snapshot?._team) !== team || !stats?.appeared) {
        missing.add(player.playerId)
        continue
      }
      if (game.startTime! > now) continue
      contributions.push({ player, stats: stats.stats, gameId: game.id, gameStartsAt: game.startTime!.getTime() })
    }
  }
  const lastKickoffByWeek = new Map<number, number>()
  for (const game of playableGames) {
    if (game.week == null || !game.startTime) continue
    lastKickoffByWeek.set(game.week, Math.max(lastKickoffByWeek.get(game.week) ?? -Infinity, game.startTime.getTime()))
  }
  const correctionsReady = weeks.length > 0 && slate.every(game => game.week != null) && weeks.every(week => {
    const settledAt = (lastKickoffByWeek.get(week) ?? Infinity) + NCAAF_WEEK_SETTLE_MS
    return ledger.some(job => job.weekOrRound === week && (job.completedAt?.getTime() ?? -Infinity) >= settledAt)
  })
  return {
    contributions, eligible, missingPlayerIds: [...missing], correctionsReady, end: endsAt,
    slateFinal: correctionsReady && now >= endsAt && slate.length >= minimumGames &&
      slate.every(game => normalizeGameStatus(game.status) === 'final'),
  }
}
