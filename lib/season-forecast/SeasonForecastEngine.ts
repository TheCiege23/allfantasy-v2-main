/**
 * SeasonForecastEngine
 *
 * Orchestrates loading league context, running many season simulations,
 * aggregating playoff/championship odds, and persisting SeasonForecastSnapshot.
 */

import { prisma } from '@/lib/prisma'
import { getRemainingSchedule } from './RemainingScheduleSimulator'
import { drawTeamStrengths, runOneSimulation } from './StandingsProjectionCalculator'
import { calculatePlayoffOdds } from './PlayoffOddsCalculator'
import { calculateChampionshipOdds } from './ChampionshipOddsCalculator'
import { leagueHasNoPlayoffs, leaguePlayoffShape } from './playoffShape'
import { scoreForecastConfidence, scoreTeamConfidence } from './ForecastConfidenceScorer'
import type { LeagueForecastContext, TeamSeasonForecast } from './types'

const DEFAULT_SIMULATIONS = 2000

export interface SeasonForecastEngineInput {
  leagueId: string
  season: number
  week: number
  simulations?: number
}

/**
 * Load standings and team projections from DB (RankingsSnapshot + LeagueTeam or LegacyRoster).
 */
async function loadContext(input: SeasonForecastEngineInput): Promise<LeagueForecastContext | null> {
  const { leagueId, season, week } = input

  const snap = await prisma.rankingsSnapshot.findMany({
    where: { leagueId, season: String(season), week },
  })
  if (!snap.length) return null

  const teamIds = [...new Set(snap.map((s) => s.rosterId))]

  const standings = new Map<string, { wins: number; losses: number; ties: number; pointsFor: number }>()
  const teamProjections = new Map<string, { mean: number; stdDev: number }>()

  const league = await prisma.league.findFirst({
    where: { OR: [{ id: leagueId }, { platformLeagueId: leagueId }] },
    // Several members can import one league. The newest copy has the current rules and records.
    orderBy: { lastSyncedAt: { sort: 'desc', nulls: 'last' } },
    include: { teams: true },
  })
  const shape = leaguePlayoffShape(league, teamIds.length)
  if (!shape) return null
  const { totalWeeks, playoffSpots, byeSpots, medianGame } = shape

  const legacyLeague = await prisma.legacyLeague.findFirst({
    where: { sleeperLeagueId: leagueId, season },
    include: { rosters: true },
  })

  for (const row of snap) {
    const tid = row.rosterId
    const composite = Number(row.composite ?? 0)
    const expectedWins = row.expectedWins != null ? Number(row.expectedWins) : 7
    let wins = 0
    let losses = 0
    let ties = 0
    let pointsFor = 0

    const lt = league?.teams.find((t) => t.externalId === tid)
    if (lt) {
      wins = lt.wins ?? 0
      losses = lt.losses ?? 0
      ties = lt.ties ?? 0
      pointsFor = lt.pointsFor ?? 0
    } else {
      const lr = legacyLeague?.rosters.find((r) => String(r.rosterId) === tid)
      if (lr) {
        wins = lr.wins ?? 0
        losses = lr.losses ?? 0
        ties = lr.ties ?? 0
        pointsFor = Number(lr.pointsFor ?? 0)
      }
    }

    standings.set(tid, { wins, losses, ties, pointsFor })
    const mean = composite > 0 ? 80 + (composite / 100) * 40 : 90 + (expectedWins / totalWeeks) * 20
    teamProjections.set(tid, { mean, stdDev: 12 })
  }

  const remainingSchedule = await getRemainingSchedule({
    leagueId,
    season,
    currentWeek: week,
    totalWeeks,
    teamIds,
  })

  return {
    leagueId,
    season,
    currentWeek: week,
    totalWeeks,
    playoffSpots,
    byeSpots,
    medianGame,
    teamCount: teamIds.length,
    standings,
    teamProjections,
    remainingSchedule,
  }
}

/**
 * Run the full forecast pipeline and persist snapshot.
 */
export async function runSeasonForecast(
  input: SeasonForecastEngineInput
): Promise<{ snapshotId: string; teamForecasts: TeamSeasonForecast[]; playoffSpots: number } | null> {
  const ctx = await loadContext(input)
  if (!ctx || ctx.remainingSchedule.length === 0) return null

  const league = await prisma.league.findFirst({
    where: { OR: [{ id: ctx.leagueId }, { platformLeagueId: ctx.leagueId }] },
    select: { sport: true },
  })
  const sportType = league?.sport ?? null

  const simCount = input.simulations ?? DEFAULT_SIMULATIONS
  const results: ReturnType<typeof runOneSimulation>[] = []
  const strengths: Array<typeof ctx.teamProjections> = []

  for (let i = 0; i < simCount; i++) {
    strengths[i] = drawTeamStrengths(ctx.teamProjections, ctx.currentWeek)
    results.push(
      runOneSimulation({
        standings: ctx.standings,
        teamProjections: strengths[i],
        remainingSchedule: ctx.remainingSchedule,
        medianGame: ctx.medianGame,
      })
    )
  }

  const playoffOdds = calculatePlayoffOdds({
    simulationResults: results,
    playoffSpots: ctx.playoffSpots,
    byeSpots: ctx.byeSpots,
    teamIds: Array.from(ctx.standings.keys()),
  })

  const champCount = calculateChampionshipOdds({
    simulationResults: results,
    playoffSpots: ctx.playoffSpots,
    teamProjections: ctx.teamProjections,
    strengthsBySimulation: strengths,
  })

  const baseConfidence = scoreForecastConfidence({
    simulationCount: simCount,
    dataWeeksUsed: ctx.currentWeek,
    totalWeeksInSeason: ctx.totalWeeks,
  })

  const teamForecasts: TeamSeasonForecast[] = playoffOdds.map((po) => {
    const champPct = (champCount.get(po.teamId) ?? 0) / simCount * 100
    const confidence = scoreTeamConfidence(baseConfidence)
    return {
      teamId: po.teamId,
      forecastVersion: 'season-sim-v2',
      playoffProbability: po.playoffProbability,
      firstPlaceProbability: po.firstPlaceProbability,
      championshipProbability: Math.round(champPct * 10) / 10,
      expectedWins: po.expectedWins,
      expectedFinalSeed: po.expectedFinalSeed,
      finishRange: po.finishRange,
      eliminationRisk: po.eliminationRisk,
      byeProbability: po.byeProbability,
      confidenceScore: confidence,
    }
  })

  const snapshot = await prisma.seasonForecastSnapshot.upsert({
    where: {
      uniq_season_forecast_league_season_week: {
        leagueId: ctx.leagueId,
        season: ctx.season,
        week: ctx.currentWeek,
      },
    },
    create: {
      leagueId: ctx.leagueId,
      sportType,
      season: ctx.season,
      week: ctx.currentWeek,
      teamForecasts: teamForecasts as unknown as object,
    },
    update: {
      // Keep a rerun from inheriting an earlier forecast's timestamp.
      generatedAt: new Date(),
      sportType,
      teamForecasts: teamForecasts as unknown as object,
    },
  })

  return { snapshotId: snapshot.id, teamForecasts, playoffSpots: ctx.playoffSpots }
}

/** The league's own number of playoff places, for screens that draw the cut line. Null when unknown or none. */
export async function getLeaguePlayoffSpots(leagueId: string): Promise<number | null> {
  const league = await prisma.league.findFirst({
    where: { OR: [{ id: leagueId }, { platformLeagueId: leagueId }] },
    orderBy: { lastSyncedAt: { sort: 'desc', nulls: 'last' } },
    select: { playoffTeams: true, playoffStartWeek: true },
  })
  return (!leagueHasNoPlayoffs(league) && league?.playoffTeams) || null
}

/**
 * Fetch latest forecast for a league/season/week (read-only).
 */
export async function getSeasonForecast(
  leagueId: string,
  season: number,
  week: number
): Promise<TeamSeasonForecast[] | null> {
  const row = await prisma.seasonForecastSnapshot.findUnique({
    where: {
      uniq_season_forecast_league_season_week: { leagueId, season, week },
    },
  })
  if (!row?.teamForecasts) return null
  return row.teamForecasts as unknown as TeamSeasonForecast[]
}
