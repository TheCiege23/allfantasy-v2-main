import 'server-only'

import type { Prisma } from '@prisma/client'
import { POSITION_PREMIUM_PRESETS, readPositionPremium, type PositionPremium } from '@/lib/scoring/positionPremium'
import { buildLeagueStatScorer } from '@/lib/redraft/scoringEngine'
import { nativeSeatMap, NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { object } from './parityWorkflow'
import { replayScoringWeight, type ScoreReplayRow } from './scoringReplay'

type Season = { season: number }
type League = { id: string; sport: string; settings: unknown }
type Matchup = ScoreReplayRow & { lineupSnapshots: unknown }

export function positionPremiumChoices(sport: string, settings: unknown) {
  const preset = POSITION_PREMIUM_PRESETS.find((entry) => entry.sport === sport.toUpperCase())
  if (!preset) return []
  const existing = readPositionPremium(settings)
  if (existing && (existing.positions.join(',') !== preset.premium.positions.join(',') ||
    existing.stats.join(',') !== preset.premium.stats.join(','))) return []
  const before = existing?.multiplier ?? 1
  const alternatives = existing ? [before - .25, before + .25] : [preset.premium.multiplier]
  return alternatives.filter((after) => after >= 1 && after <= 2 && after !== before).map((after) => ({
    key: preset.id, label: preset.label, before, after, premium: { ...preset.premium, multiplier: after },
  }))
}

function key(week: number, rosterId: string) {
  return week + ':' + rosterId
}

function expectedStarters(game: Matchup, side: 'home' | 'away') {
  const value = object(object(object(game.lineupSnapshots).redraftScoring)[side]).starterCount
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

/** Prove the frozen lineup reconciles to the original scoring before testing alternatives. */
export async function replayPositionPremiums(db: Prisma.TransactionClient, league: League, season: Season, games: Matchup[],
  premiums: readonly PositionPremium[]) {
  if (!premiums.length || games.length < 6) return []
  const seats = nativeSeatMap([...new Set(games.flatMap((row) => row.awayRosterId ? [row.homeRosterId, row.awayRosterId] : []))])
  const weeks = [...new Set(games.map((row) => row.week))]
  const rows = await db.leaguePlayerWeeklyScore.findMany({
    where: { leagueId: league.id, source: NATIVE_PLAYER_SCORE_SOURCE, seasonYear: season.season,
      week: { in: weeks }, rosterId: { in: [...seats.keys()] }, isStarter: true, isFinalized: true },
    select: { week: true, rosterId: true, playerId: true, points: true }, take: 10001,
  })
  if (!rows.length || rows.length > 10000) return []
  const playerIds = [...new Set(rows.map((row) => row.playerId))]
  const [positions, statRows] = await Promise.all([
    db.playerWeekPosition.findMany({ where: { sport: league.sport, season: season.season, frozen: true,
      week: { in: weeks }, playerId: { in: playerIds } }, select: { week: true, playerId: true, position: true } }),
    db.playerWeeklyScore.findMany({ where: { sport: league.sport, season: season.season, isFinalized: true,
      week: { in: weeks }, playerId: { in: playerIds } }, select: { week: true, playerId: true, stats: true } }),
  ])
  const position = new Map(positions.map((row) => [key(row.week, row.playerId), row.position]))
  const rawStats = new Map(statRows.map((row) => [key(row.week, row.playerId), object(row.stats)]))
  const before = buildLeagueStatScorer({ sport: league.sport, settings: league.settings })
  if (!before) return []
  const scorers = premiums.map((premium) => buildLeagueStatScorer({ sport: league.sport,
    settings: { ...object(league.settings), positionPremium: premium } }))
  const measured = new Map<string, { known: boolean; points: number; players: Set<string>; deltas: number[] }>()
  for (const row of rows) {
    const rosterId = row.rosterId == null ? null : seats.get(row.rosterId)
    if (!rosterId) continue
    const team = key(row.week, rosterId)
    const player = key(row.week, row.playerId)
    const slot = position.get(player)
    const raw = rawStats.get(player)
    const stats = Object.fromEntries(Object.entries(raw ?? {})
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))
    const tally = measured.get(team) ?? { known: true, points: 0, players: new Set<string>(), deltas: premiums.map(() => 0) }
    measured.set(team, tally)
    if (!slot || !Object.keys(stats).length || tally.players.has(row.playerId) || !Number.isFinite(row.points) ||
      Math.abs(before(stats, slot) - row.points) > .02) {
      tally.known = false
      continue
    }
    tally.players.add(row.playerId)
    tally.points += row.points
    scorers.forEach((score, index) => {
      if (!score) return
      tally.deltas[index] += score(stats, slot) - before(stats, slot)
    })
  }
  const invalidWeeks = new Set<number>()
  function teamFor(game: Matchup, side: 'home' | 'away') {
    const id = side === 'home' ? game.homeRosterId : game.awayRosterId
    return id ? measured.get(key(game.week, id)) : undefined
  }
  for (const game of games) for (const side of ['home', 'away'] as const) {
    const team = teamFor(game, side)
    const score = side === 'home' ? game.homeScore : game.awayScore
    if (!team?.known || team.players.size !== expectedStarters(game, side) || Math.abs(team.points - score) > .05) {
      invalidWeeks.add(game.week)
    }
  }
  const provenGames = games.filter((game) => !invalidWeeks.has(game.week))
  return scorers.map((score, index) => score ? replayScoringWeight(provenGames, 1,
    (game, side) => teamFor(game as Matchup, side)?.deltas[index]) : null)
}
