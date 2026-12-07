import { accumulateTeamTotals, rankRotisserieTeams, type CategoryDefinition, type TeamStatTotals } from '@/lib/category-scoring'
import { object } from './parityWorkflow'

export type ScoreReplayRow = {
  week: number
  homeRosterId: string
  awayRosterId: string | null
  homeScore: number
  awayScore: number
  lineupSnapshots: unknown
}

export type RankedChange = { team: string; before: number; after: number; change: number }
type ScoreRow = { played: number; wins: number; points: number }
const rounded = (value: number) => Math.round(value * 100) / 100
const zero = () => ({ played: 0, wins: 0, points: 0 })

function rank<T>(table: ReadonlyMap<string, T>, score: (row: T) => number, second?: (row: T) => number) {
  const sorted = [...table].sort((a, b) => score(b[1]) - score(a[1]) || (second ? second(b[1]) - second(a[1]) : 0))
  let place = 1
  return new Map(sorted.map(([id, entry], i) => {
    const prior = sorted[i - 1]?.[1]
    if (i > 0 && (score(entry) !== score(prior) || second?.(entry) !== second?.(prior))) place = i + 1
    return [id, place]
  }))
}

function changes<T>(before: ReadonlyMap<string, T>, after: ReadonlyMap<string, T>, score: (row: T) => number, second?: (row: T) => number): RankedChange[] {
  const original = rank(before, score, second)
  const next = rank(after, score, second)
  return [...next].map(([team, place]) => ({ team, before: original.get(team)!, after: place, change: rounded(score(after.get(team)!) - score(before.get(team)!)) }))
    .sort((a, b) => Math.abs(b.before - b.after) - Math.abs(a.before - a.after) || Math.abs(b.change) - Math.abs(a.change))
}

export function teamStats(row: ScoreReplayRow, side: 'home' | 'away'): TeamStatTotals | null {
  const value = object(object(object(row.lineupSnapshots).redraftScoring)[side]).statTotals
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entries = Object.entries(value)
  return entries.every(([, p]) => typeof p === 'number' && Number.isFinite(p)) ? Object.fromEntries(entries) as TeamStatTotals : null
}

export function replayScoringWeight(games: readonly ScoreReplayRow[], change: number, value: (row: ScoreReplayRow, side: 'home' | 'away') => number | undefined) {
  const byWeek = new Map<number, ScoreReplayRow[]>()
  for (const game of games) {
    const week = byWeek.get(game.week) ?? []
    week.push(game)
    byWeek.set(game.week, week)
  }
  const before = new Map<string, ScoreRow>()
  const after = new Map<string, ScoreRow>()
  let weeks = 0
  const changedGames: Array<{ week: number; home: string; away: string; before: [number, number]; after: [number, number] }> = []
  let flipped = 0
  let gamesPlayed = 0
  for (const week of byWeek.values()) {
    const scores = week.map((game) => ({ game, a: value(game, 'home'), b: value(game, 'away') }))
    if (scores.length < 2 || scores.some(({ a, b, game }) => a == null || b == null || !game.awayRosterId
      || !Number.isFinite(game.homeScore) || !Number.isFinite(game.awayScore))) continue
    weeks++
    for (const { game, a, b } of scores) {
      const home = rounded(game.homeScore + a! * change)
      const away = rounded(game.awayScore + b! * change)
      const originalResult = Math.sign(game.homeScore - game.awayScore)
      const newResult = Math.sign(home - away)
      if (originalResult !== newResult) {
        flipped++
        changedGames.push({ week: game.week, home: game.homeRosterId, away: game.awayRosterId!, before: [game.homeScore, game.awayScore], after: [home, away] })
      }
      gamesPlayed++
      for (const [table, pointsA, pointsB, winner] of [[before, game.homeScore, game.awayScore, originalResult], [after, home, away, newResult]] as const) {
        for (const [id, points, result] of [[game.homeRosterId, pointsA, winner], [game.awayRosterId!, pointsB, -winner]] as const) {
          const row = table.get(id) ?? zero()
          table.set(id, { played: row.played + 1, wins: row.wins + (result + 1) / 2, points: row.points + points })
        }
      }
    }
  }
  if (weeks < 3 || before.size < 4) return null
  const winRate = (row: ScoreRow) => row.wins / row.played * 100
  const spread = (table: ReadonlyMap<string, ScoreRow>) => {
    const rates = [...table.values()].map(winRate)
    return rounded(Math.max(...rates) - Math.min(...rates))
  }
  return { weeks, games: gamesPlayed, changedResults: flipped, beforeSpread: spread(before), afterSpread: spread(after),
    teams: changes(before, after, winRate, (row) => row.points),
    changedGames: changedGames.sort((a, b) => Math.abs(a.before[0] - a.before[1]) - Math.abs(b.before[0] - b.before[1])).slice(0, 5) }
}

export type RotoReplayPeriod = { team: string; week: number; stats: TeamStatTotals }

export function rotoPeriodsFromMatchups(games: readonly ScoreReplayRow[]): RotoReplayPeriod[] {
  return games.flatMap((game) => {
    if (object(game.lineupSnapshots).categoryRecordMode !== 'roto') return []
    return ([[game.homeRosterId, 'home'], [game.awayRosterId, 'away']] as const).flatMap(([team, side]) => {
      const stats = team && teamStats(game, side)
      return team && stats ? [{ team, week: game.week, stats }] : []
    })
  })
}

export function replayRotoCategories(periods: readonly RotoReplayPeriod[], original: readonly CategoryDefinition[], candidate: readonly CategoryDefinition[]) {
  const perTeam = new Map<string, Map<number, TeamStatTotals>>()
  for (const row of periods) {
    const weeks = perTeam.get(row.team) ?? new Map()
    weeks.set(row.week, row.stats)
    perTeam.set(row.team, weeks)
  }
  const covered = [...perTeam.values()]
  const dates = covered.length ? [...covered[0].keys()].filter((week) => covered.every((rows) => rows.has(week))) : []
  if (dates.length < 3 || perTeam.size < 4 || original.length < 2 || candidate.length < 2) return null
  const totals = [...perTeam].map(([id, weeks]) => ({ id, stats: accumulateTeamTotals(dates.map((week) => weeks.get(week)!)) }))
  const table = (categories: readonly CategoryDefinition[]) =>
    new Map([...rankRotisserieTeams(totals, categories)].map(([id, row]) => [id, row.total / categories.reduce((sum, cat) => sum + (cat.rotisserieWeight ?? 1), 0)]))
  const before = table(original)
  const after = table(candidate)
  const spread = (rows: Map<string, number>) => {
    const points = [...rows.values()]
    return rounded(Math.max(...points) - Math.min(...points))
  }
  return { weeks: dates.length, games: null, changedResults: null, beforeSpread: spread(before), afterSpread: spread(after), teams: changes(before, after, (row) => row), changedGames: [] }
}
