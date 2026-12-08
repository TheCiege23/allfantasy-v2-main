import 'server-only'
import type { Prisma } from '@prisma/client'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { NATIVE_PLAYER_SCORE_SOURCE, nativeSeatMap } from '@/lib/redraft/nativePlayerWeeklyScores'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { readScoringType } from '@/lib/category-scoring/leagueScoringType'
import { replayScoringWeight, type ScoreReplayRow } from './scoringReplay'

type League = Parameters<typeof weeklyFormat>[0] & {
  id: string
  sport: string | null
  platform: string | null
}
type Totals = Map<string, Map<string, number>>

// Multi-eligible positions are excluded. The comparison uses the frozen scoring position.
export function normalizeReplayPosition(value: string | null | undefined) {
  const position = value?.trim().toUpperCase()
  return position && /^[A-Z0-9]{1,5}$/.test(position) ? position : null
}

const key = (week: number, roster: string | null) => week + ':' + roster
const round = (value: number) => Math.round(value * 100) / 100

export function comparePositionScores(
  weeks: readonly number[], totals: Totals, position: string, names: ReadonlyMap<string, string>, mode: 'matchup' | 'totals' | 'elimination',
  games: readonly ScoreReplayRow[], sample: ReadonlyMap<string, number>, adjustment = 10,
) {
  const modifier = adjustment / 100
  const byTeam = new Map<string, { before: number; after: number }>()
  const possibleBottomChanges: number[] = []
  for (const week of weeks) {
    const scores = [...sample].filter(([id]) => id.startsWith(week + ':')).map(([id, base]) => ({
      roster: id.slice(String(week).length + 1), before: base, after: round(base + (totals.get(id)?.get(position) ?? 0) * modifier),
    }))
    for (const { roster, before, after } of scores) {
      const row = byTeam.get(roster) ?? { before: 0, after: 0 }
      byTeam.set(roster, { before: row.before + before, after: row.after + after })
    }
    if (mode === 'elimination' && scores.length > 1) {
      const lowest = (which: 'before' | 'after') => {
        const sorted = [...scores].sort((a, b) => a[which] - b[which])
        return sorted[0][which] === sorted[1][which] ? null : sorted[0].roster
      }
      if (lowest('before') && lowest('after') && lowest('before') !== lowest('after')) possibleBottomChanges.push(week)
    }
  }
  const ranks = (metric: 'before' | 'after') => {
    const values = [...byTeam.values()].map((row) => round(row[metric]))
    return new Map([...byTeam].map(([id, row]) => [id, 1 + values.filter((value) => value > round(row[metric])).length]))
  }
  const oldRanks = ranks('before')
  const newRanks = ranks('after')
  const teams = [...byTeam].map(([id, row]) => ({
    id, name: names.get(id) ?? 'Team', before: oldRanks.get(id)!, after: newRanks.get(id)!, points: round(row.after - row.before),
  })).sort((a, b) => a.after - b.after || b.points - a.points)
  const matchup = mode === 'matchup' ? replayScoringWeight(games, modifier, (row, side) =>
    totals.get(key(row.week, side === 'home' ? row.homeRosterId : row.awayRosterId))?.get(position) ?? 0) : null
  return { position, teams, possibleBottomChanges, matchup: matchup && { before: matchup.beforeSpread, after: matchup.afterSpread, changed: matchup.changedResults } }
}

/** Shows fixed-lineup examples. It deliberately makes no claim about the later roster or lineup choices. */
export async function readPositionReplay(db: Prisma.TransactionClient, league: League, adjustment = 10) {
  if (!Number.isInteger(adjustment) || adjustment < -25 || adjustment > 25 || adjustment === 0) return null
  if (!league.sport || !isNativePlatform(league.platform) || readScoringType(league.settings).mode !== 'points') return null
  const format = weeklyFormat(league)
  if (!['head-to-head', 'season-points', 'elimination'].includes(format)) return null
  const season = await db.redraftSeason.findFirst({ where: { leagueId: league.id, status: { in: ['complete', 'completed'] } }, orderBy: { season: 'desc' },
    select: { id: true, season: true } })
  if (!season) return null
  const [rosters, matchups, scores] = await Promise.all([
    db.redraftRoster.findMany({ where: { seasonId: season.id }, select: { id: true, teamName: true } }),
    db.redraftMatchup.findMany({ where: { leagueId: league.id, seasonId: season.id, type: 'regular', status: 'final', isMedianMatchup: false },
      select: { week: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, lineupSnapshots: true }, take: 1501 }),
    db.leaguePlayerWeeklyScore.findMany({ where: { leagueId: league.id, source: NATIVE_PLAYER_SCORE_SOURCE, seasonYear: season.season, isStarter: true, isFinalized: true },
      select: { week: true, playerId: true, rosterId: true, points: true }, take: 10001 }),
  ])
  if (!scores.length || scores.length > 10000 || matchups.length > 1500) return null
  const playerIds = [...new Set(scores.map((item) => item.playerId))]
  const positions = await db.playerWeekPosition.findMany({ where: { sport: league.sport, season: season.season, frozen: true, playerId: { in: playerIds } },
    select: { week: true, playerId: true, position: true } })
  const seats = nativeSeatMap(rosters.map(({ id }) => id))
  const byPlayer = new Map(positions.map((row) => [row.week + ':' + row.playerId, normalizeReplayPosition(row.position)]))
  const totals: Totals = new Map()
  const unclassified = new Set<string>()
  for (const row of scores) {
    const id = row.rosterId == null ? null : seats.get(row.rosterId)
    if (!id || !Number.isFinite(row.points)) continue
    const idWeek = key(row.week, id)
    const position = byPlayer.get(row.week + ':' + row.playerId)
    if (!position && row.points !== 0) unclassified.add(idWeek)
    const total = totals.get(idWeek) ?? new Map()
    totals.set(idWeek, total)
    if (position) total.set(position, (total.get(position) ?? 0) + row.points)
  }
  const sample = new Map<string, number>()
  const invalidWeeks = new Set<number>()
  for (const row of matchups) {
    for (const [roster, points] of [[row.homeRosterId, row.homeScore], [row.awayRosterId, row.awayScore]] as const) {
      if (!roster) continue
      const id = key(row.week, roster)
      const starters = totals.get(id)
      if (!starters || unclassified.has(id) || !Number.isFinite(points) || (sample.has(id) && sample.get(id) !== points)
        || Math.abs([...starters.values()].reduce((sum, value) => sum + value, 0) - points) > .05) invalidWeeks.add(row.week)
      sample.set(id, points)
    }
  }
  const covered = matchups.filter((game) => !invalidWeeks.has(game.week))
  const weeks = [...new Set(covered.map((game) => game.week))].sort((a, b) => a - b)
  if (weeks.length < 3) return null
  const used = new Set([...sample.keys()].filter((id) => !invalidWeeks.has(Number(id.split(':', 1)[0]))))
  const types = [...new Set([...used].flatMap((id) => [...(totals.get(id)?.keys() ?? [])]))].sort()
  if (!types.length) return null
  const names = new Map(rosters.map((row) => [row.id, row.teamName || 'Team']))
  const mode = format === 'elimination' ? 'elimination' : format === 'head-to-head' ? 'matchup' : 'totals'
  return { season: season.season, weeks: weeks.length, adjustment, mode, options: types.map((position) =>
    comparePositionScores(weeks, totals, position, names, mode, covered, sample, adjustment)) }
}
