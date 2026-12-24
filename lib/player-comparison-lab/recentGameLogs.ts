import 'server-only'

import { prisma } from '@/lib/prisma'
import { buildNameIndex, resolveVerifiedMatch } from '@/lib/player-match/verifiedNameMatch'
import { identityNameKey } from '@/lib/redraft/rosterGameLogIdBridge'
import { normalizePlayerName } from '@/lib/team-abbrev'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { nativeWeeklyLeague, weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { componentStats } from '@/lib/core-app/playerSeason'
import { computeLeagueProjectedPoints, extractScoringSettings } from '@/lib/projections/leagueScoring'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { computeCategoryValue } from '@/lib/category-scoring/CategoryMatchupResolver'
import { normalizeNflTeamDefenseWeeklyStats, normalizeNflWeeklyStats } from '@/lib/scoring-runtime/nflStatNormalization'
import { aggregateWeeklyStats, getDailySportNormalizer } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { aggregateNcaafWeek } from '@/lib/scoring-runtime/ncaafStatNormalization'
import { resolveStoredSeasonType } from '@/lib/sports-data/riSeasonType'
import type { ComparisonGame, GameLogComparison, GameLogPlayer } from './gameLogTypes'
import type { ScoringFormat } from './types'

const GAME_LIMIT = 5
const PRESETS = { ppr: 'PPR', half_ppr: 'Half-PPR', non_ppr: 'Standard' }
const DISPLAY_STATS: Record<string, Record<string, string>> = {
  NFL: { pass_yds: 'Pass yds', pass_td: 'Pass TD', pass_int: 'INT', rush_yds: 'Rush yds', rush_td: 'Rush TD',
    rec: 'Rec', rec_yds: 'Rec yds', rec_td: 'Rec TD', idp_solo: 'Solo tackles', idp_assist: 'Assists',
    idp_sack: 'Sacks', idp_int: 'Def INT', fg_0_39: 'FG 0–39', fg_40_49: 'FG 40–49', fg_50_plus: 'FG 50+', xp_made: 'XP' },
  NBA: { pts: 'PTS', reb: 'REB', ast: 'AST', stl: 'STL', blk: 'BLK', threes: '3PM', to: 'TO' },
  MLB: { h: 'H', hr: 'HR', r: 'R', rbi: 'RBI', sb: 'SB', ip: 'IP', so: 'K', er: 'ER' },
  NHL: { g: 'G', a: 'A', sog: 'SOG', hits: 'HIT', blks: 'BLK', g_sv: 'SV', g_ga: 'GA' },
  SOCCER: { goals: 'G', assists: 'A', shots_on_target: 'SOT', key_passes: 'Key passes', saves: 'SV', minutes_played: 'MIN' },
}

function displayStats(sport: string, stats: Record<string, number>) {
  const labels = DISPLAY_STATS[sport === 'NCAAF' ? 'NFL' : sport === 'NCAAB' ? 'NBA' : sport] ?? {}
  const entries = Object.entries(stats)
  return [...entries.filter(([key]) => key in labels), ...entries.filter(([key]) => !(key in labels))]
    .slice(0, 10).map(([key, value]) => ({ label: labels[key] ?? key.replaceAll('_', ' '), value }))
}

type LeagueScoring = {
  name: string | null
  sport: string
  settings: unknown
  leagueType: string | null
  platform: string | null
  platformLeagueId: string | null
}

export async function loadRecentGameLogs(input: {
  sport: string
  players: GameLogPlayer[]
  scoringFormat: ScoringFormat
  league: LeagueScoring | null
}): Promise<GameLogComparison> {
  const { sport, players, scoringFormat, league } = input
  const variants = sport === 'NCAAF' ? [sport, 'NCAAFB'] : sport === 'NCAAB' ? [sport, 'NCAABB'] : [sport]
  const sportKeys = variants.flatMap((key) => [key, key.toLowerCase()])
  const names = [...new Set(players.flatMap(({ name }) => [identityNameKey(name), normalizePlayerName(name)]))]
  const identities = await prisma.playerIdentityMap.findMany({
    where: { sport: { in: sportKeys }, normalizedName: { in: names } },
    select: { id: true, canonicalName: true, currentTeam: true, position: true, sleeperId: true, cfbdId: true },
  })
  const index = buildNameIndex(identities.map((row) => ({ ...row, name: row.canonicalName, team: row.currentTeam })))
  const format = league ? weeklyFormat(league) : null
  const categoryMode = format === 'categories' || format === 'roto'
  const category = categoryMode ? nativeCategoryScoringContext(league?.settings, sport) : null
  const preset = PRESETS[scoringFormat]
  const importedRules = league && !nativeWeeklyLeague(league) ? extractScoringSettings(league.settings) : null
  const importedNfl = league && sport === 'NFL' && !nativeWeeklyLeague(league)
  const scorer = categoryMode || importedNfl ? null : buildLeagueStatScorer(league ?? {
    sport,
    settings: sport === 'NFL' ? { sportConfig: { scoringPreset: scoringFormat === 'non_ppr' ? 'STANDARD' : scoringFormat === 'half_ppr' ? 'HALF_PPR' : 'PPR' } } : null,
  })
  const scoringLabel = category ? `${league?.name ?? 'League'} categories`
    : categoryMode ? 'Box scores · League categories unavailable'
    : !(importedNfl ? importedRules : scorer) ? 'Box scores'
    : league ? `${league.name ?? 'League'} scoring`
    : sport === 'NFL' ? `${preset} scoring` : `${sport} default points`
  const dailyNormalizer = getDailySportNormalizer(sport)

  const results = await Promise.all(players.map(async (player): Promise<GameLogComparison['players'][number]> => {
    const { match } = resolveVerifiedMatch(index, player, { refuseContradictedSingle: Boolean(player.team || player.position) })
    if (!match) return { status: 'unmatched', games: [] }
    const playerIds = [match.id]
    if (sport === 'NFL' && match.sleeperId) playerIds.push(match.sleeperId)
    if (sport === 'NCAAF' && match.cfbdId) playerIds.push(match.cfbdId)
    const rows = await prisma.playerGameStat.findMany({
      where: { sportType: { in: sportKeys }, playerId: { in: playerIds }, OR: [
        { gameDate: null }, { gameDate: { lte: new Date() } },
      ] },
      orderBy: [{ season: 'desc' }, { gameDate: { sort: 'desc', nulls: 'last' } }, { weekOrRound: 'desc' }, { updatedAt: 'desc' }],
      take: 45,
      select: { playerId: true, sportType: true, gameId: true, providerGameId: true, gameDate: true,
        season: true, weekOrRound: true, normalizedStatMap: true, team: true, opponent: true, source: true },
    })
    type Row = (typeof rows)[number]
    const grouped = new Map<string, Row[]>()
    for (const row of rows) {
      if (resolveStoredSeasonType({ ...row, sport: row.sportType }) === 'pre') continue
      // NFL has a weekly stat line. For daily sports keep doubleheaders separate and combine MLB's
      // batting and pitching groups only when they share the underlying game.
      const gameKey = sport === 'NFL' ? `${row.season}:${row.weekOrRound}`
        : `${row.season}:${row.source ?? ''}:${row.providerGameId ?? row.gameId}`
      const group = grouped.get(gameKey) ?? []
      if (!group.length || (sport === 'MLB' && !group.some((prior) => prior.gameId === row.gameId))) group.push(row)
      grouped.set(gameKey, group)
    }
    const games: ComparisonGame[] = []
    for (const [id, group] of grouped) {
      const row = group[0]
      const payloads = group.map((entry) => entry.normalizedStatMap)
      const position = player.position ?? match.position
      const stats = sport === 'NFL'
        ? (['DEF', 'DST', 'D/ST'].includes(position ?? '') ? normalizeNflTeamDefenseWeeklyStats(payloads[0]) : normalizeNflWeeklyStats(payloads[0]))
        : dailyNormalizer ? aggregateWeeklyStats(payloads, dailyNormalizer).stats : aggregateNcaafWeek(payloads).stats
      if (!Object.keys(stats).length) continue
      games.push({
        id, season: row.season, week: row.weekOrRound, date: row.gameDate?.toISOString().slice(0, 10) ?? null,
        opponent: row.opponent, team: row.team,
        sources: [...new Set(group.flatMap((entry) => entry.source ? [entry.source] : []))],
        points: categoryMode ? null
          : importedNfl ? computeLeagueProjectedPoints(componentStats(payloads[0]) ?? stats, importedRules)?.points ?? null
          : scorer?.(stats, position) ?? null,
        categories: category?.categories.map((definition) => ({ label: definition.label, value: computeCategoryValue(stats, definition) })) ?? [],
        stats: displayStats(sport, stats),
      })
      if (games.length === GAME_LIMIT) break
    }
    return { status: games.length ? 'available' : 'empty', games }
  }))
  return { scoringLabel, players: results }
}
