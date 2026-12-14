import 'server-only'
import { createHash } from 'node:crypto'
import { resolveViewingRoster } from '@/lib/league/viewerTeams'
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { simulateSeason } from '../engine/season'
import { buildHistory } from './history'

const version = 'nfl-history-v1'
const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const forecasts = new Map<string, Promise<ReturnType<typeof simulateSeason>>>()

async function persisted(leagueId: string, scenario: Record<string, string | number | boolean>,
  compute: () => ReturnType<typeof simulateSeason>) {
  const id = hash(scenario)
  const previous = await prisma.simulationRun.findUnique({ where: { id }, select: { results: true } })
  if (previous) return previous.results as ReturnType<typeof simulateSeason>
  const results = compute()
  const row = await prisma.simulationRun.upsert({
    where: { id }, update: {},
    create: { id, userId: 'system:outlook', leagueId, simulationType: 'outlook_forecast_v1',
      scenario, results, iterations: 10_000, confidence: 0 },
    select: { results: true },
  })
  return row.results as ReturnType<typeof simulateSeason>
}

export async function leagueOutlook(leagueId: string, userId?: string, now = new Date()) {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, season: true, platform: true, leagueType: true, leagueVariant: true,
      playoffTeams: true, playoffWeeksPerRound: true, playoffSeedingRule: true, playoffStartWeek: true,
      medianGame: true, updatedAt: true, settings: true, _count: { select: { divisions: true } } },
  })
  if (!league || !isNativePlatform(league.platform) || league.sport !== 'NFL' ||
    league.leagueType !== 'redraft' || !['', 'standard', 'redraft'].includes(league.leagueVariant ?? '') ||
    league._count.divisions || !league.playoffTeams || !league.playoffWeeksPerRound ||
    !['default', 'standings', 'record_then_points_for', 'reseed'].includes(league.playoffSeedingRule ?? '')) return null
  const settings = (league.settings as { playoffSettings?: Record<string, unknown> } | null)?.playoffSettings
  const byes = 2 ** Math.ceil(Math.log2(league.playoffTeams)) - league.playoffTeams
  if (settings && (settings.firstRoundByes != null && settings.firstRoundByes !== byes ||
    settings.playoffTeams != null && settings.playoffTeams !== league.playoffTeams ||
    settings.playoffStartWeek != null && settings.playoffStartWeek !== league.playoffStartWeek ||
    settings.seedingRule != null && !['default', 'standings', 'record_then_points_for', 'reseed'].includes(String(settings.seedingRule)))) return null
  const season = league.season
  const s = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    select: {
      id: true, status: true, sport: true, currentWeek: true, playoffStartWeek: true, totalWeeks: true,
      medianGame: true, updatedAt: true,
      rosters: { orderBy: { id: 'asc' }, select: { id: true, ownerId: true, managerUserId: true } },
      schedule: { where: { type: 'regular', isMedianMatchup: false, leagueId },
        orderBy: [{ week: 'asc' }, { id: 'asc' }],
        select: { week: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } },
      playoffSeeds: { orderBy: { seed: 'asc' }, select: { rosterId: true, seed: true } },
      playoffMatchups: { where: { status: 'final' }, orderBy: { id: 'asc' },
        select: { roundId: true, homeRosterId: true, awayRosterId: true, winnerRosterId: true, nextMatchupId: true } },
    },
  })
  if (!s || s.sport !== 'NFL' || !['active', 'playoffs', 'completed', 'complete'].includes(s.status) ||
    s.playoffStartWeek !== league.playoffStartWeek || s.medianGame !== league.medianGame) return null

  // Append new evidence on corrections. Never replace a prediction or store
  // manager identities, lineups or live scores. Capture outcomes before serving.
  const outcomes = { games: s.schedule.filter(g => g.status === 'final'),
    seeds: s.playoffSeeds, playoffs: s.playoffMatchups }
  if (outcomes.games.length || outcomes.seeds.length || outcomes.playoffs.length) {
    const scenario = { version, leagueId, season, seasonId: s.id, digest: hash(outcomes) }
    const id = hash(scenario)
    await prisma.simulationRun.upsert({
      where: { id }, update: {}, select: { id: true },
      create: { id, userId: 'system:outlook', leagueId, simulationType: 'outlook_results_v1',
        scenario, results: outcomes, iterations: 0, confidence: 0 },
    })
  }
  if (s.status !== 'active' || s.playoffSeeds.length || s.playoffMatchups.length) return null
  const model = buildHistory(s, { playoffTeams: league.playoffTeams, roundLength: league.playoffWeeksPerRound,
    reseed: league.playoffSeedingRule === 'reseed' || settings?.reseedAfterEachRound === true ||
      settings?.reseedBehavior === 'reseed' || settings?.seedingRule === 'reseed' })
  if (!model) return null
  const players = await prisma.redraftRosterPlayer.findMany({
    where: { roster: { seasonId: s.id }, droppedAt: null }, orderBy: { id: 'asc' },
    select: { rosterId: true, playerId: true, slotType: true, injuryStatus: true, byeWeek: true, addedAt: true },
  })
  const week = s.currentWeek
  const seed = parseInt(hash([version, leagueId, season, week]).slice(0, 8), 16)
  const scenario = { version, leagueId, season, seasonId: s.id, week, seed, day: now.toISOString().slice(0, 10),
    played: model.played, inProgress: model.inProgress,
    digest: hash([league, s.updatedAt, players, outcomes, model.season]) }
  const key = hash(scenario)
  const pending = forecasts.get(key) ?? persisted(leagueId, scenario, () => simulateSeason(model.season, seed))
  forecasts.set(key, pending)
  const results = await pending.finally(() => forecasts.delete(key))
  if (!userId) return null
  const owned = s.rosters.filter(r => (r.managerUserId ?? r.ownerId) === userId)
  const viewing = await resolveViewingRoster(leagueId, userId)
  const id = viewing?.redraftRosterId ?? (owned.length === 1 && (viewing?.heldCount ?? 1) === 1 ? owned[0].id : null)
  const team = model.season.teams.find(t => t.id === id)
  if (!team) return null
  const result = results.find(t => t.id === id)
  if (!result) return null
  return {
    playoffOdds: result.playoffOdds, byeOdds: result.byeOdds, titleOdds: result.titleOdds,
    winOdds: model.inProgress ? null : result.winOdds, state: result.state, luck: result.luck,
    played: model.played, through: week - 1, remaining: model.season.weeks.length, inProgress: model.inProgress,
    mean: team.weekly[0].mean, wins: team.wins, losses: team.losses, ties: team.ties,
    spots: league.playoffTeams, teams: s.rosters.length, median: s.medianGame, confidence: 'limited' as const,
  }
}

export type Outlook = NonNullable<Awaited<ReturnType<typeof leagueOutlook>>>
