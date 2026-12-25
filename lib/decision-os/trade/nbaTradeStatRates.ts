import 'server-only'

import { createHash } from 'node:crypto'
import { sharedRead } from '@/lib/af-projections/sharedReadCache'
import { prisma } from '@/lib/prisma'
import { normalizeNbaGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import type { DailySportFormBlob } from '@/lib/projections/dailySportForm'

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

/** Games a player needs before his single-game bonuses are read as a rate. */
const MIN_BONUS_GAMES = 3

/**
 * How often each player earns a single-game bonus, from the nightly form sums (`dailySportForm.ts`: every regular-season
 * game's line, already normalized per game). `uncounted`: bonuses those sums cannot answer yet — none stored, or stored
 * before the normalizer counted the 40/50-point kind, which the defensive-rebound sum it gained with them shows.
 */
export function nbaGameBonusRates(form: DailySportFormBlob | null, season: number, keys: readonly string[]) {
  const usable = form && !form.basis && (form.season === season || form.season === season - 1) ? form : null
  const players = Object.entries(usable?.players ?? {})
  const countsMarks = players.some(([, player]) => player.ss.dreb !== undefined)
  const counted = keys.filter((key) => players.length > 0 && (key.endsWith('_dbl') || countsMarks))
  const rates = new Map<string, Record<string, number>>()
  for (const [id, player] of players) {
    if (player.sg < MIN_BONUS_GAMES) continue
    rates.set(id, Object.fromEntries(counted.map((key) => [key, (player.ss[key] ?? 0) / player.sg])))
  }
  return { rates, counted, uncounted: keys.filter((key) => !counted.includes(key)) }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** One box score answers every scoring rule asked of it, so it is normalized once. Read-only. */
const normalizedBoxes = new WeakMap<object, Record<string, number>>()
function boxStats(payload: Record<string, unknown>): Record<string, number> {
  let stats = normalizedBoxes.get(payload)
  if (!stats) normalizedBoxes.set(payload, (stats = normalizeNbaGameStats(payload).stats))
  return stats
}

export function readNbaTradeGameStat(payload: unknown, key: string, official: boolean): number | undefined {
  const raw = record(payload)
  if (key.startsWith('nba_')) {
    // Basketball box scores publish these per-player fields explicitly. A missing field is no observation.
    const value = raw[key]
    return official && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  }
  const stats = boxStats(raw)
  // A complete participation line proves the difference between a zero and an unreported bonus.
  if (!['pts', 'reb', 'ast', 'stl', 'blk'].every((stat) => Number.isSafeInteger(stats[stat]) && stats[stat] >= 0)) return undefined
  return stats[key] ?? 0
}

const teamResultKeys = new Set(['nba_wins', 'nba_losses'])

type Appearance = {
  gameId: string
  gameDate: Date | null
  season: number
  source: string | null
  team: string | null
  opponent: string | null
  statPayload: unknown
}

type FinalScore = {
  externalId: string
  startTime: Date | null
  season: number | null
  homeTeam: string
  awayTeam: string
  homeScore: number | null
  awayScore: number | null
}

/** Match a provider's regular-season final to an actual appearance for the same two teams and day. */
export function readNbaAppearanceWin(appearance: Appearance, final: FinalScore | undefined): number | undefined {
  const officialWin = readNbaTradeGameStat(appearance.statPayload, 'nba_wins', appearance.source === 'nba_official_live')
  const officialLoss = readNbaTradeGameStat(appearance.statPayload, 'nba_losses', appearance.source === 'nba_official_live')
  if ((officialWin === 0 && officialLoss === 1) || (officialWin === 1 && officialLoss === 0)) return officialWin

  if (!final || final.externalId !== appearance.gameId || final.season !== appearance.season ||
      !appearance.gameDate || easternCalendarDay(final.startTime)?.getTime() !== appearance.gameDate.getTime() ||
      final.homeScore == null || final.awayScore == null || !Number.isSafeInteger(final.homeScore) ||
      !Number.isSafeInteger(final.awayScore) || Math.min(final.homeScore, final.awayScore) <= 0 ||
      final.homeScore === final.awayScore) return undefined
  const home = appearance.team === final.homeTeam && appearance.opponent === final.awayTeam
  const away = appearance.team === final.awayTeam && appearance.opponent === final.homeTeam
  if (home === away) return undefined
  // A team result cannot be credited to a DNP or a row with unknown participation.
  const minutes = boxStats(record(appearance.statPayload)).min
  if (minutes === undefined || minutes <= 0) return undefined
  return Number(home ? final.homeScore > final.awayScore : final.awayScore > final.homeScore)
}

/** These games are over before today, so they change once a night. The league board over them is kept three minutes. */
const OBSERVED_RATES_TTL_MS = 5 * 60_000

/**
 * 🛑 ONE READ FOR EVERY LEAGUE WITH THE SAME RULES (2026-12-25). The read is about 11,500 box scores, and each imported
 * NBA league that scores a rule in `labels` made its own, on the thread serving every other request. It depends on the
 * players, the day and the rules, never on the league. A failed read is not kept: the next caller tries again.
 */
export async function loadObservedNbaTradeRates(
  ids: string[],
  season: number,
  now: Date,
  rules: { key: string }[],
  minGames: number,
): Promise<ReadonlyMap<string, Record<string, number>>> {
  if (!ids.length || !rules.length) return new Map()
  const players = createHash('sha1').update([...ids].sort().join(',')).digest('hex')
  const day = (easternCalendarDay(now) ?? now).toISOString()
  const key = [season, day, minGames, rules.map((rule) => rule.key).sort().join(','), players].join('|')
  return sharedRead('nba-observed-trade-rates', key, OBSERVED_RATES_TTL_MS, () => readObservedNbaTradeRates(ids, season, now, rules, minGames))
    .catch(() => new Map())
}

async function readObservedNbaTradeRates(
  ids: string[],
  season: number,
  now: Date,
  rules: { key: string }[],
  minGames: number,
): Promise<Map<string, Record<string, number>>> {
  const games = await prisma.playerGameStat.findMany({
    where: {
      sportType: 'NBA', playerId: { in: ids }, season: { in: [season, season - 1] },
      gameDate: { lt: easternCalendarDay(now) ?? now },
      source: { in: ['nba_official_live', 'rolling_insights_live'] },
      normalizedStatMap: { path: ['seasonType'], equals: 'regular' },
    },
    select: {
      playerId: true, season: true, gameId: true, gameDate: true, source: true, team: true, opponent: true, statPayload: true,
    },
    orderBy: [{ gameDate: 'desc' }, { gameId: 'asc' }],
  })
  const needsResults = rules.some(({ key }) => teamResultKeys.has(key))
  const finals = needsResults && games.length ? await prisma.sportsGame.findMany({
    where: {
      sport: 'NBA', source: 'rolling_insights', season: { in: [season, season - 1] }, seasonType: 'regular',
      externalId: { in: [...new Set(games.map((game) => game.gameId))] },
      status: { in: ['final', 'completed'] }, startTime: { lt: now },
    },
    select: {
      externalId: true, startTime: true, season: true, homeTeam: true, awayTeam: true, homeScore: true, awayScore: true,
    },
  }) : []
  const scoreById = new Map(finals.map((final) => [final.externalId, final]))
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
        const teamResult = teamResultKeys.has(key)
        const values = (seasons.get(year) ?? [])
          .filter((game) => teamResult || !key.startsWith('nba_') || game.source === 'nba_official_live')
          .slice(0, minGames)
          .map((game) => {
            if (!teamResult) return readNbaTradeGameStat(game.statPayload, key, game.source === 'nba_official_live')
            const win = readNbaAppearanceWin(game, scoreById.get(game.gameId))
            return win === undefined || key === 'nba_wins' ? win : 1 - win
          })
        if (values.length < minGames || values.some((value) => value === undefined)) continue
        stats[key] = values.reduce<number>((sum, value) => sum + (value ?? 0), 0) / values.length
        break
      }
    }
    if (Object.keys(stats).length) rates.set(playerId, stats)
  }
  return rates
}
