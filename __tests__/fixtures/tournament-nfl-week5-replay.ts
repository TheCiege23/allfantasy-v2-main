import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import { parseLivePayload } from '@/lib/live/rollingInsightsAdapter'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { loadSeasonRecovery, proposeSeasonCorrection, resolveSeasonRecovery } from '@/lib/tournament/seasonRecovery'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { loadSeasonStage } from '@/lib/tournament/seasonRounds'
import { runSeasonTournament } from '@/lib/tournament/seasonTournamentAutomation'
import { defaultSeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonCanonicalStats } from '@/lib/tournament/seasonStatAdapter'
import { deliverPendingSeasonReports } from '@/lib/tournament/seasonReportChat'
import { buildMatchupCenterPayload } from '@/server/services/matchupCenterService'
import { loadTournamentMatchupScores } from '@/lib/matchup-center/tournamentMatchups'

const cutIndex = 5
const week5Games = [
  'TB-DAL', 'BAL-ATL', 'MIN-NO', 'LV-NE', 'DEN-LAC', 'NYG-WAS', 'HOU-TEN', 'CLE-NYJ',
  'CIN-MIA', 'IND-PIT', 'DET-ARI', 'SF-SEA', 'PHI-JAX', 'CHI-GB', 'BUF-LAR',
]

export function loadWeek5Replay(directory: string) {
  const days = ['2026-10-08', '2026-10-11', '2026-10-12']
  const slates = days.map(day => parseLivePayload(JSON.parse(readFileSync(join(directory, day + '.json'), 'utf8')), new Date()))
  expect(slates.map(slate => slate.length)).toEqual([1, 13, 1])
  const games = slates.flat()
  expect(games.map(game => game.teams.map(team => team.team).join('-')).sort()).toEqual([...week5Games].sort())
  expect(new Set(games.map(game => game.gameId)).size).toBe(15)
  expect(games.reduce((total, game) => total + game.players.length, 0)).toBe(1036)
  expect(games.every(game => game.status === 'final' && game.seasonType === 'Regular Season')).toBe(true)

  const rules = defaultSeasonRules('NFL', 'ppr')
  const passingRules = { ...rules, weights: rules.weights.filter(weight => weight.statKey === 'passing_yards') }
  expect(passingRules.weights).toHaveLength(1)
  const gamePoints = games.map(game => {
    const measuredYards = game.players.flatMap(({ stats }) => stats.passing_yards === undefined ? [] : [stats.passing_yards])
    expect(measuredYards.length).toBeGreaterThan(0)
    return scoreSeasonCanonicalStats(passingRules, { passing_yards: measuredYards.reduce((total, yards) => total + yards, 0) })
  })

  const london = games.find(game => game.gameId === '20261011-32-13')!
  expect(london.players.map(player => player.playerName)).not.toContain('Saquon Barkley')
  const tracy = games.find(game => game.gameId === '20261011-21-11')?.players.find(player => player.playerId === '8334')
  expect(tracy?.playerName).toBe('Tyrone Tracy Jr.')
  expect(tracy?.stats.fumbles).toBeUndefined()
  expect(tracy?.stats.fumbles_lost).toBe(0)
  // Yahoo's posted correction adds one fumble. NFL.com records one fumble and zero lost.
  // Build the before value from that delta. The Rolling Insights capture has no fumbles field.
  const fumbleRules = { ...rules, weights: [{ statKey: 'fumble', points: -1 }] }
  const before = scoreSeasonCanonicalStats(fumbleRules, { fumble: 0 })
  const after = scoreSeasonCanonicalStats(fumbleRules, { fumble: 1 })
  return {
    correctionPoints: after - before,
    fantasyMatch: (index: number) => ({
      homeScore: 110 + (gamePoints[index] ?? 0),
      awayScore: 100 - index * 0.75 + (index === cutIndex ? before : 0),
    }),
  }
}

export async function verifyWeek5CutCorrection(
  owner: string, tournamentId: string, firstLeagueId: string, period: number, now: Date,
  replay: ReturnType<typeof loadWeek5Replay>,
) {
  const matches = await prisma.redraftMatchup.findMany({
    where: { seasonId: seasonScoringId(firstLeagueId), week: period },
    include: { awayRoster: { select: { ownerName: true, ownerId: true } } }, orderBy: { id: 'asc' },
  })
  const target = matches[cutIndex]!
  const removed = target.awayRoster!.ownerName
  const beforeField = (await loadSeasonStage(tournamentId, 2))!
  const beforeNames = beforeField.manifest.leagues.flatMap(room => room.members.map(member => member.displayName))
  expect(beforeNames).toHaveLength(24)
  expect(beforeNames).toContain(removed)

  const input = { matchupId: target.id, homeScore: target.homeScore, awayScore: target.awayScore + replay.correctionPoints }
  expect([target.awayScore, input.awayScore]).toEqual([96.25, 95.25])
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: target.seasonId } })
  const viewer = target.awayRoster!.ownerId
  const roster = await prisma.roster.findFirstOrThrow({ where: { leagueId: firstLeagueId, redraftRosterId: target.awayRosterId } })
  const starter = await prisma.redraftRosterPlayer.findFirstOrThrow({ where: { rosterId: target.awayRosterId!, slotType: 'QB' } })
  await prisma.weeklyScore.create({ data: {
    leagueId: firstLeagueId, rosterId: roster.id, season: season.season, week: period,
    playerId: starter.playerId, points: target.awayScore, isStarter: true,
  } })
  const matchup = () => buildMatchupCenterPayload({ leagueId: firstLeagueId, viewerUserId: viewer, season: season.season, week: period })
  expect(await matchup()).toMatchObject({
    matchupStatus: 'final', left: { totalPoints: target.awayScore, starters: expect.arrayContaining([
      expect.objectContaining({ playerId: starter.playerId, currentPoints: target.awayScore }),
    ]) }, right: { totalPoints: target.homeScore },
  })
  const proposal = await proposeSeasonCorrection(owner, tournamentId, input, 'Week 5 published change: Tyrone Tracy Jr. +1 fumble.', now)
  const pending = await loadSeasonRecovery(owner, tournamentId, 1, period)
  const review = pending.cases.find(item => item.id === proposal.caseId)!
  expect(review.impact).toMatchObject({ eligible: true, entrantsOut: [removed], affectedStage: 2, rooms: 0 })
  const [promoted] = review.impact.entrantsIn ?? []
  expect(review.impact.entrantsIn).toHaveLength(1)
  expect(beforeNames).not.toContain(promoted)

  const approval = 'Confirmed the published fumble correction for the isolated replay.'
  expect(await resolveSeasonRecovery(owner, tournamentId, proposal.caseId, 'apply', approval, now)).toMatchObject({ reused: false })
  expect(await resolveSeasonRecovery(owner, tournamentId, proposal.caseId, 'apply', approval, now)).toMatchObject({ reused: true })
  expect(await matchup()).toMatchObject({
    matchupStatus: 'final', left: { totalPoints: input.awayScore, starters: expect.arrayContaining([
      expect.objectContaining({ playerId: starter.playerId, scoreUnavailable: true }),
    ]) }, right: { totalPoints: input.homeScore },
  })
  expect(await prisma.redraftMatchup.findUnique({ where: { id: target.id } })).toMatchObject({
    awayScore: input.awayScore, lineupSnapshots: { seasonTournament: {
      revision: 2, officialScoreId: expect.any(String), correctionId: proposal.caseId,
    } },
  })
  expect(await loadTournamentMatchupScores(firstLeagueId, season.season, period)).toEqual(expect.arrayContaining([
    expect.objectContaining({ rosterId: roster.id, totalPoints: input.awayScore, status: 'final' }),
  ]))
  const afterField = (await loadSeasonStage(tournamentId, 2))!
  expect(afterField.id).not.toBe(beforeField.id)
  expect(afterField.manifest.leagues.map(room => room.members.length)).toEqual([12, 12])
  const afterNames = afterField.manifest.leagues.flatMap(room => room.members.map(member => member.displayName))
  expect(afterNames.filter(name => !beforeNames.includes(name))).toEqual([promoted])
  expect(beforeNames.filter(name => !afterNames.includes(name))).toEqual([removed])

  expect(await runSeasonTournament(tournamentId, now)).toMatchObject({ processed: 2, advanced: false, errors: [] })
  expect(await runSeasonTournament(tournamentId, now)).toMatchObject({ processed: 2, advanced: false, errors: [] })
  const issuedRooms = await prisma.tournamentLeague.findMany({
    where: { tournamentId, round: { roundNumber: 2 } },
    include: { participants: { include: { participant: { select: { displayName: true } } } } },
  })
  expect(issuedRooms).toHaveLength(2)
  expect(issuedRooms.map(room => room.currentTeamCount)).toEqual([12, 12])
  const issuedNames = issuedRooms.flatMap(room => room.participants.map(seat => seat.participant.displayName))
  expect(issuedNames.sort()).toEqual([...afterNames].sort())
  expect(await prisma.draftPick.count({ where: { sessionId: { in: issuedRooms.map(room => room.draftSessionId!) } } })).toBe(0)

  const revisions = await prisma.tournamentAuditLog.findMany({ where: {
    tournamentId, action: 'season_standings_report_published', roundNumber: 1, data: { path: ['period'], equals: period },
  } })
  const reports = revisions.map(event => ({ id: event.id, snapshot: event.data as unknown as SeasonReportSnapshot }))
    .sort((a, b) => a.snapshot.revision - b.snapshot.revision)
  const [prior, latest] = reports.slice(-2)
  expect(prior!.snapshot.status).toBe('final')
  expect(latest!.snapshot).toMatchObject({ status: 'corrected', official: true, previousId: prior!.id, revision: prior!.snapshot.revision + 1 })
  expect(latest!.snapshot.rows.find(row => row.manager === removed)).toMatchObject({ standing: 'Eliminated', weekPoints: input.awayScore })
  expect(latest!.snapshot.rows.find(row => row.manager === promoted)).toMatchObject({ standing: 'Advanced' })
  expect(revisions.filter(event => (event.data as unknown as SeasonReportSnapshot).status === 'corrected')).toHaveLength(1)
  const messageWhere = { metadata: { path: ['reportId'], equals: latest!.id } }
  for (let attempt = 0; attempt <= period + 1; attempt++) {
    expect((await deliverPendingSeasonReports(now)).errors).toEqual([])
    if (await prisma.leagueChatMessage.count({ where: messageWhere }) === 3) break
  }
  expect(await prisma.leagueChatMessage.count({ where: messageWhere })).toBe(3)
  await deliverPendingSeasonReports(now)
  expect(await prisma.leagueChatMessage.count({ where: messageWhere })).toBe(3)
  console.log('Week 5 replay: 15 games, 1,036 player lines, ' + target.awayScore + ' → ' + input.awayScore
    + ' points, one entrant out and one in, and one corrected standings revision.')
}
