import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import { NON_SCORING_LINEUP_SLOTS } from '@/lib/redraft/nonScoringLineupSlots'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { normalizeRiGameBox } from '@/lib/sports-data/rollingInsightsGameLogs'
import { coverageGameKey } from '@/lib/sports-data/statCoverage'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'

const hour = 3_600_000
const source = 'rolling_insights'

export async function recordFixtureNcaabWeek(tournamentId: string, leagueId: string, rules: SeasonRules, week: number, now: Date) {
  const period = rules.calendar.periods.find(item => item.number === week)!
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, include: { rosters: { include: { players: true } } } })
  const players = season.rosters.flatMap(roster => roster.players
    .filter(player => !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase()))
    .map(player => ({ ...player, droppedAt: null })))
  const archive = JSON.parse(readFileSync('contracts/rolling-insights/fixtures/live.NCAABB.json', 'utf8')) as { data: { NCAABB: unknown[] } }
  const captured = normalizeRiGameBox(archive.data.NCAABB[0])!
  // The captured postseason box is incomplete. Use measured stat lines for a complete, simulated regular season slate.
  expect(captured.seasonType).toBe('post')
  expect(captured.lines).toHaveLength(14)
  const boxLines = captured.lines.filter(line => line.group === 'all')
  expect(boxLines.length).toBeGreaterThan(0)
  await prisma.playerIdentityMap.createMany({ data: players.map(player => ({
    id: player.playerId, sport: 'NCAAB', canonicalName: player.playerName, normalizedName: player.playerName.toLowerCase(),
    position: player.position, currentTeam: player.team,
  })), skipDuplicates: true })
  for (const [index, dayOffset] of [1, 49].entries()) {
    const externalId = tournamentId + '-ncaab-' + week + '-' + index
    const startTime = new Date(Date.parse(period.startsAt) + dayOffset * hour)
    const sport = 'NCAAB'
    const game = { sport, source, externalId, season: season.season, week, seasonType: 'regular',
      startTime, status: 'final', homeTeam: 'MICH', awayTeam: 'CONN', expiresAt: new Date(now.getTime() + 24 * hour) }
    await prisma.sportsGame.upsert({ where: { sport_externalId_source: { sport, externalId, source } }, create: game, update: {} })
    const rows = players.map((player, playerIndex) => {
      const line = boxLines[(playerIndex + week + index) % boxLines.length]!
      const stats = toPrismaJsonInput({ group: line.group, stats: line.raw, capturedPlayerId: line.providerPlayerId, gameStartTimeUtc: startTime.toISOString() })
      return { playerId: player.playerId, gameId: externalId, providerGameId: externalId, sportType: sport,
        season: season.season, weekOrRound: week, source, team: 'MICH', opponent: 'CONN', gameDate: easternCalendarDay(startTime)!,
        statPayload: stats, normalizedStatMap: stats }
    })
    const identity = { sport, source: 'rolling_insights_live', periodId: externalId }
    const prior = await prisma.sportsStatCoverage.findUnique({ where: { sport_source_periodId: identity } })
    const proof = { kind: 'game', identitySpace: 'canonical', season: season.season, week, startTime, endTime: startTime,
      teams: ['MICH', 'CONN'], gameKeys: [coverageGameKey(game, value => value)],
      participantIds: [...new Set([...(prior?.participantIds ?? []), ...players.map(player => player.playerId)])],
      firstFinalObservedAt: new Date(startTime.getTime() + 4 * hour), recordedAt: now }
    await prisma.sportsStatCoverage.upsert({ where: { sport_source_periodId: identity }, create: { ...identity, ...proof }, update: proof })
    if (week === 1 && index === 1) {
      await prisma.playerGameStat.createMany({ data: rows.slice(1), skipDuplicates: true })
      expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(false)
      expect(await prisma.redraftMatchup.count({ where: { seasonId, week, status: 'final' } })).toBe(0)
      await prisma.playerGameStat.create({ data: rows[0]! })
    } else {
      await prisma.playerGameStat.createMany({ data: rows, skipDuplicates: true })
    }
  }
  if (week === 1) {
    const replay = await loadHistoricalPeriod(prisma, { leagueId, seasonId, sport: 'NCAAB', season: season.season, week,
      frozenTournament: { players, startsAt: new Date(period.startsAt), endsAt: new Date(period.endsAt), now, minimumGames: 2 } })
    expect(replay).toMatchObject({ slateFinal: true, correctionsReady: true, missingPlayerIds: [] })
    expect(replay.contributions).toHaveLength(players.length * 2)
    expect(replay.contributions.some(entry => entry.stats.pts > 0 && entry.stats.reb > 0)).toBe(true)
  }
  expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(true)
}
