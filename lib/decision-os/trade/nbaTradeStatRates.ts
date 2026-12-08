import 'server-only'

import { prisma } from '@/lib/prisma'
import { normalizeNbaGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'

const labels: Record<string, string> = {
  nba_ejections: 'ejections',
  nba_flagrant_fouls: 'flagrant fouls',
  nba_game_winning_buzzer_beaters: 'game-winning buzzer beaters',
  nba_losses: 'losses',
  nba_fouls_drawn: 'personal fouls drawn',
  nba_technical_fouls: 'technical fouls',
  nba_wins: 'wins',
  dbl_dbl: 'double-doubles',
  trpl_dbl: 'triple-doubles',
  quad_dbl: 'quadruple-doubles',
}

export function nbaTradeStatsRequiringGames(weights: Record<string, number>) {
  return Object.entries(labels).filter(([key]) => weights[key]).map(([key, label]) => ({ key, label }))
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function readNbaTradeGameStat(payload: unknown, key: string, official: boolean): number | undefined {
  const raw = record(payload)
  if (key.startsWith('nba_')) {
    // Basketball box scores publish these per-player fields explicitly. A missing field is no observation.
    const value = raw[key]
    return official && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  }
  const { stats } = normalizeNbaGameStats(raw)
  // A complete participation line proves the difference between a zero and an unreported bonus.
  if (!['pts', 'reb', 'ast', 'stl', 'blk'].every((stat) => Number.isSafeInteger(stats[stat]) && stats[stat] >= 0)) return undefined
  return stats[key] ?? 0
}

export async function loadObservedNbaTradeRates(
  ids: string[],
  season: number,
  now: Date,
  rules: { key: string }[],
  minGames: number,
): Promise<Map<string, Record<string, number>>> {
  if (!ids.length || !rules.length) return new Map()
  const games = await prisma.playerGameStat.findMany({
    where: {
      sportType: 'NBA', playerId: { in: ids }, season: { in: [season, season - 1] },
      gameDate: { lt: new Date(now.toISOString().slice(0, 10)) },
      source: { in: ['nba_official_live', 'rolling_insights_live'] },
      normalizedStatMap: { path: ['seasonType'], equals: 'regular' },
    },
    select: { playerId: true, season: true, source: true, statPayload: true },
    orderBy: [{ gameDate: 'desc' }, { gameId: 'asc' }],
  }).catch(() => [])
  const byPlayer = new Map<string, Map<number, Array<typeof games[number]>>>()
  for (const game of games) {
    const seasons = byPlayer.get(game.playerId) ?? new Map<number, Array<typeof game>>()
    const samples = seasons.get(game.season) ?? []
    samples.push(game)
    seasons.set(game.season, samples)
    byPlayer.set(game.playerId, seasons)
  }
  const rates = new Map<string, Record<string, number>>()
  for (const [playerId, seasons] of byPlayer) {
    const stats: Record<string, number> = {}
    for (const { key } of rules) {
      for (const year of [season, season - 1]) {
        const values = (seasons.get(year) ?? []).filter((game) => !key.startsWith('nba_') || game.source === 'nba_official_live')
          .slice(0, minGames)
          .map((game) => readNbaTradeGameStat(game.statPayload, key, game.source === 'nba_official_live'))
        if (values.length < minGames || values.some((value) => value === undefined)) continue
        stats[key] = values.reduce<number>((sum, value) => sum + (value ?? 0), 0) / values.length
        break
      }
    }
    if (Object.keys(stats).length) rates.set(playerId, stats)
  }
  return rates
}
