import { expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import { NON_SCORING_LINEUP_SLOTS } from '@/lib/redraft/nonScoringLineupSlots'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { scheduleKeyPrefix, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { coverageGameKey } from '@/lib/sports-data/statCoverage'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import type { SeasonSoccerCalendar } from '@/lib/tournament/seasonSoccerScores'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonContributions, scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'
import archive from '@/contracts/rolling-insights/fixtures/verified-soccer-box.20261031-9-21.json'

const hour = 3_600_000
const source = 'rolling_insights_live'
const positions: Record<string, string> = { GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', FWD: 'Forward' }
const periodFor = (rules: SeasonRules, week: number) => rules.calendar.periods.find(period => period.number === week)!
const at = (date: string, hours: number) => new Date(Date.parse(date) + hours * hour)

function fixture(id: string, date: Date, homeTeam: string, awayTeam: string): ScheduleGame {
  return { gameId: id, competition: 'EPL', homeTeam, awayTeam, homeTeamId: homeTeam, awayTeamId: awayTeam,
    day: easternCalendarDay(date)!.toISOString().slice(0, 10), startTime: date.toISOString(),
    status: 'scheduled', seasonType: 'regular', eventName: null, replacedBy: null }
}

function ordinaryFixtures(tournamentId: string, rules: SeasonRules, week: number) {
  const period = periodFor(rules, week)
  return [
    fixture(tournamentId + '-soccer-' + week + '-1', at(period.startsAt, 2), 'AVL', 'FUL'),
    fixture(tournamentId + '-soccer-' + week + '-2', at(period.startsAt, 4), 'ARS', 'TOT'),
  ]
}

function movedFixture(tournamentId: string, rules: SeasonRules) {
  const original = fixture(tournamentId + '-soccer-postponed', at(periodFor(rules, 1).startsAt, 6), 'AVL', 'BHA')
  const replacement = fixture(tournamentId + '-soccer-makeup', at(periodFor(rules, 2).startsAt, 0), 'AVL', 'BHA')
  return { original, replacement }
}

export function fixtureSoccerCalendar(tournamentId: string, rules: SeasonRules): SeasonSoccerCalendar {
  const assignments = rules.calendar.periods.flatMap(period =>
    ordinaryFixtures(tournamentId, rules, period.number).map(game => ({
      gameId: game.gameId, startsAt: game.startTime!, period: period.number,
    })))
  const original = movedFixture(tournamentId, rules).original
  assignments.push({ gameId: original.gameId, startsAt: original.startTime!, period: 1 })
  return { ...rules.calendar, competition: 'EPL', assignments }
}

async function writeSchedule(season: number, games: ScheduleGame[]) {
  const expiresAt = new Date(Math.max(...games.map(game => Date.parse(game.startTime!))) + 30 * 24 * hour)
  const prefix = scheduleKeyPrefix('SOCCER', season)
  const meta = { syncedAt: new Date().toISOString() }
  await prisma.sportsDataCache.upsert({ where: { cacheKey: prefix + 'meta' },
    create: { cacheKey: prefix + 'meta', data: meta, expiresAt }, update: { data: meta, expiresAt } })
  for (const day of new Set(games.map(game => game.day))) {
    const cacheKey = prefix + day
    const rows = games.filter(game => game.day === day)
    const current = await prisma.sportsDataCache.findUnique({ where: { cacheKey } })
    const prior = (current?.data as { games?: ScheduleGame[] } | undefined)?.games ?? []
    const data = toPrismaJsonInput({ games: [...prior.filter(game => !rows.some(row => row.gameId === game.gameId)), ...rows] })
    await prisma.sportsDataCache.upsert({ where: { cacheKey },
      create: { cacheKey, data, expiresAt }, update: { data, expiresAt } })
  }
}

export async function prepareFixtureSoccerSchedule(tournamentId: string, rules: SeasonRules) {
  const season = new Date(rules.calendar.regularSeasonStartsAt).getUTCFullYear()
  const games = rules.calendar.periods.flatMap(period => ordinaryFixtures(tournamentId, rules, period.number))
  await writeSchedule(season, [...games, movedFixture(tournamentId, rules).original])
}

export async function recordFixtureSoccerWeek(tournamentId: string, leagueId: string, rules: SeasonRules, week: number, now: Date) {
  const period = periodFor(rules, week)
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, include: { rosters: { include: { players: true } } } })
  const players = season.rosters.flatMap(roster => roster.players
    .filter(player => !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase()))
    .map(player => ({ ...player, droppedAt: null })))
  const { original, replacement } = movedFixture(tournamentId, rules)
  const games = ordinaryFixtures(tournamentId, rules, week).map(game => ({ ...game, status: 'completed' }))
  if (week === 2) games.push({ ...replacement, status: 'completed' })
  await writeSchedule(season.season, week === 1 ? [...games, { ...original, status: 'postponed' }]
    : week === 2 ? [...games, { ...original, status: 'replaced', replacedBy: replacement.gameId }] : games)
  await prisma.playerIdentityMap.createMany({ data: players.map(player => ({
    id: player.playerId, sport: 'SOCCER', canonicalName: player.playerName, normalizedName: player.playerName.toLowerCase(),
    position: player.position, currentTeam: player.team,
  })), skipDuplicates: true })

  async function writeBoxes(game: ScheduleGame, stale = false) {
    const startTime = new Date(game.startTime!)
    const rosterPlayers = players.filter(player => player.team === game.homeTeam || player.team === game.awayTeam)
    expect(rosterPlayers.length).toBeGreaterThan(0)
    await prisma.playerGameStat.createMany({ data: rosterPlayers.map((player, index) => {
      const captured = archive.players.filter(row => row.position === positions[player.position])
      expect(captured.length).toBeGreaterThan(0)
      const line = captured[(index + week) % captured.length]!
      const group = line.position === 'Goalkeeper' ? 'goalkeepers' : 'fielders'
      const stats = stale ? { ...line.stats, goals: 3 } : line.stats
      const payload = toPrismaJsonInput({ group, position: line.position, stats, seasonType: 'regular',
        gameStartTimeUtc: startTime.toISOString(), capturedPlayerId: line.rollingInsightsPlayerId })
      return { playerId: player.playerId, gameId: game.gameId + ':' + group, providerGameId: game.gameId,
        sportType: 'SOCCER', season: season.season, weekOrRound: stale || game.gameId === replacement.gameId ? 1 : week, source,
        gameDate: easternCalendarDay(startTime), team: player.team, opponent: game.awayTeam,
        statPayload: payload, normalizedStatMap: payload }
    }), skipDuplicates: true })
    if (stale) return
    const identity = { sport: 'SOCCER', source, periodId: game.gameId }
    const prior = await prisma.sportsStatCoverage.findUnique({ where: { sport_source_periodId: identity } })
    const homeTeam = game.homeTeam!, awayTeam = game.awayTeam!
    const proof = { kind: 'game', identitySpace: 'canonical', season: season.season, week, startTime, endTime: startTime,
      teams: [homeTeam, awayTeam], gameKeys: [coverageGameKey({ homeTeam, awayTeam, startTime }, name => name)],
      participantIds: [...new Set([...(prior?.participantIds ?? []), ...rosterPlayers.map(player => player.playerId)])],
      firstFinalObservedAt: new Date(startTime.getTime() + 3 * hour), recordedAt: now }
    await prisma.sportsStatCoverage.upsert({ where: { sport_source_periodId: identity }, create: { ...identity, ...proof }, update: proof })
  }

  const args = (scoringWeek: number) => {
    const window = periodFor(rules, scoringWeek)
    return { leagueId, seasonId, sport: 'SOCCER', season: season.season, week: scoringWeek, frozenTournament: {
      players, startsAt: new Date(window.startsAt), endsAt: new Date(window.endsAt), now,
      minimumGames: scoringWeek === 1 ? 3 : 2, soccer: fixtureSoccerCalendar(tournamentId, rules),
    } }
  }
  if (week === 1) await writeBoxes(original, true)
  for (const game of games) await writeBoxes(game)
  const replay = week <= 2 ? await loadHistoricalPeriod(prisma, args(week)) : null
  if (replay) {
    expect(replay).toMatchObject({ slateFinal: true, correctionsReady: true, missingPlayerIds: [] })
    expect(replay.contributions.some(line => line.gameId === original.gameId)).toBe(false)
    expect(new Set(replay.contributions.map(line => line.gameId)).size).toBe(week === 1 ? 2 : 3)
  }
  if (week === 2) {
    const moved = replay!.contributions.filter(line => line.gameId === replacement.gameId)
    const expected = players.filter(player => player.team === 'AVL')
    expect(moved.map(line => line.player.id).sort()).toEqual(expected.map(player => player.id).sort())
    expect(moved.every(line => line.gameStartsAt === Date.parse(period.startsAt))).toBe(true)
    const before = await loadHistoricalPeriod(prisma, args(1))
    const ids = season.rosters.map(roster => roster.id)
    const priorTotals = scoreSeasonContributions('SOCCER', rules, 1, ids, before)
    const firstScores = await prisma.redraftMatchup.findMany({ where: { seasonId, week: 1, status: 'final' } })
    expect(firstScores).toHaveLength(6)
    for (const match of firstScores) {
      expect(priorTotals.get(match.homeRosterId)).toBe(match.homeScore)
      expect(priorTotals.get(match.awayRosterId!)).toBe(match.awayScore)
    }
    const currentTotals = scoreSeasonContributions('SOCCER', rules, 2, ids, replay!)
    const withoutMakeup = scoreSeasonContributions('SOCCER', rules, 2, ids, {
      ...replay!, contributions: replay!.contributions.filter(line => line.gameId !== replacement.gameId),
    })
    expect(ids.some(id => currentTotals.get(id)! > withoutMakeup.get(id)!)).toBe(true)
    expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(true)
    const secondScores = await prisma.redraftMatchup.findMany({ where: { seasonId, week, status: 'final' } })
    for (const match of secondScores) {
      expect(currentTotals.get(match.homeRosterId)).toBe(match.homeScore)
      expect(currentTotals.get(match.awayRosterId!)).toBe(match.awayScore)
    }
    expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(false)
    console.log('Soccer postponement: the original week stayed unchanged; the replacement scored once at the start of period 2 despite its original week number.')
  } else {
    expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(true)
  }
}
