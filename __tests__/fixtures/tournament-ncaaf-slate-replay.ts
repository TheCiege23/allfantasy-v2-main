import { createHash } from 'node:crypto'
import { expect, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { NON_SCORING_LINEUP_SLOTS } from '@/lib/redraft/nonScoringLineupSlots'
import { ingestSportStats } from '@/lib/schedule-stats'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { CFBD_GAME_LOG_SOURCE, NCAAF_WEEK_SETTLE_MS, parseCfbdGamePlayers } from '@/lib/stats/cfbdGameLogs'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonContributions, scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'
import { calculateSeasonQualifierCut, loadSeasonStage, provisionSeasonStage } from '@/lib/tournament/seasonRounds'
import { loadSeasonEntry } from '@/lib/tournament/seasonRegistration'
import { readFinalSeasonStageScores } from '@/lib/tournament/seasonStageScores'
import { deliverPendingSeasonReports, deliverSeasonReport } from '@/lib/tournament/seasonReportChat'
import { SEASON_REPORT_PUBLISHED } from '@/lib/tournament/seasonReportPublication'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { verifyFixtureCorrectedStandings, verifyFixtureCorrectionReview } from './tournament-nfl-hub-replay'
import { analyzeSeasonScoreCorrection } from '@/lib/tournament/seasonScoreRecovery'
import archive from './cfbd/games-players.2026-w3.sample.json'

const hour = 3_600_000
const positions = { QB: 'passing.YDS', RB: 'rushing.YDS', WR: 'receiving.REC', TE: 'receiving.REC', K: 'kicking.XPM' } as const
const cfbdId = (id: string) => BigInt('0x' + createHash('sha256').update(id).digest('hex').slice(0, 14)).toString()
const capturedLines = parseCfbdGamePlayers(archive)
const statLines = Object.fromEntries(Object.entries(positions).map(([position, stat]) => [
  position, capturedLines.filter(line => typeof line.statPayload[stat] === 'number' && Number(line.statPayload[stat]) > 0),
]))

export async function recordFixtureNcaafWeek(tournamentId: string, leagueId: string, rules: SeasonRules, week: number, now: Date) {
  const period = rules.calendar.periods.find(item => item.number === week)!
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, include: { rosters: { include: { players: true } } } })
  const players = season.rosters.flatMap(roster => roster.players
    .filter(player => !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase()))
    .map(player => ({ ...player, droppedAt: null })))
  expect(players).toHaveLength(12 * 8)
  await prisma.playerIdentityMap.createMany({ data: players.map(player => ({
    id: player.playerId, sport: 'NCAAF', cfbdId: cfbdId(player.playerId), canonicalName: player.playerName,
    normalizedName: player.playerName.toLowerCase(), position: player.position, currentTeam: player.team,
  })), skipDuplicates: true })

  const matchups = [['Vanderbilt', 'South Carolina'], ['Auburn', 'Arkansas']] as const
  const kickoff = matchups.map((_, index) => new Date(Date.parse(period.startsAt) + (20 + index * 2) * hour))
  const externalIds = matchups.map((_, index) => tournamentId + '-ncaaf-' + week + '-' + index)
  for (const [index, [homeTeam, awayTeam]] of matchups.entries()) {
    const sport = 'NCAAF', source = 'cfbd', externalId = externalIds[index]!
    const game = { sport, source, externalId, season: season.season, week, seasonType: 'regular',
      startTime: kickoff[index]!, status: 'final', homeTeam, awayTeam, expiresAt: new Date(now.getTime() + 24 * hour) }
    await prisma.sportsGame.upsert({ where: { sport_externalId_source: { sport, externalId, source } }, create: game, update: {} })
  }
  // Captured stat lines are mapped onto synthetic athletes and a synthetic calendar.
  const rows = players.map((player, index) => {
    const gameIndex = matchups.findIndex(teams => teams.some(team => team === player.team))
    expect(gameIndex).toBeGreaterThanOrEqual(0)
    const templates = statLines[player.position]!
    expect(templates.length).toBeGreaterThan(0)
    const line = templates[(index + week) % templates.length]!
    const statPayload = { ...line.statPayload, _team: player.team, capturedPlayerId: line.playerId }
    return { playerId: cfbdId(player.playerId), gameId: 'cfbd:' + externalIds[gameIndex]!,
      gameDate: easternCalendarDay(kickoff[gameIndex]!)!, statPayload: statPayload as unknown as Record<string, number> }
  })
  const ingest = async (clock: Date, playerStats = rows) => {
    const hubTime = vi.isFakeTimers() ? new Date() : null
    if (!hubTime) vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(clock)
      const result = await ingestSportStats({ sportType: 'NCAAF', season: season.season, weekOrRound: week,
        source: CFBD_GAME_LOG_SOURCE, playerStats })
      expect(result.playerStatCount).toBe(playerStats.length)
    } finally {
      if (hubTime) vi.setSystemTime(hubTime)
      else vi.useRealTimers()
    }
  }
  const args = { leagueId, seasonId, sport: 'NCAAF', season: season.season, week, frozenTournament: {
    players, startsAt: new Date(period.startsAt), endsAt: new Date(period.endsAt), now, minimumGames: 2,
  } }
  const settlesAt = kickoff[kickoff.length - 1]!.getTime() + NCAAF_WEEK_SETTLE_MS
  const prior = week === 1 ? await prisma.statIngestionJob.findFirst({ where: {
    sportType: 'NCAAF', season: season.season, weekOrRound: week, source: CFBD_GAME_LOG_SOURCE, status: 'completed',
    completedAt: { gte: new Date(settlesAt), lte: now },
  } }) : null
  if (week === 1 && !prior) {
    await ingest(new Date(settlesAt - 1), rows.slice(1))
    expect(await loadHistoricalPeriod(prisma, args)).toMatchObject({
      correctionsReady: false, slateFinal: false, missingPlayerIds: [players[0]!.playerId],
    })
    expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(false)
    expect(await prisma.redraftMatchup.count({ where: { seasonId, week, status: 'final' } })).toBe(0)
    console.log('College football scoring guard: a missing athlete row and a refresh before settlement held all six room matchups open.')
  }
  await ingest(now)
  if (week === 1) {
    const loaded = await loadHistoricalPeriod(prisma, args)
    expect(loaded).toMatchObject({ correctionsReady: true, slateFinal: true, missingPlayerIds: [] })
    expect(loaded.contributions).toHaveLength(players.length)
    expect(loaded.contributions.some(entry => entry.stats.pass_yds > 0)).toBe(true)
    expect(loaded.contributions.some(entry => entry.stats.fg_made > 0 || entry.stats.xp_made > 0)).toBe(true)
  }
  expect(await scoreSeasonLeaguePeriod(leagueId, week, now)).toBe(true)
}

export async function verifyNcaafCutCorrection(
  owner: string, staff: string, tournamentId: string, leagueIds: string[], cut: number, now: Date,
  startIssuedRooms: (field: NonNullable<Awaited<ReturnType<typeof loadSeasonStage>>>, at: Date) => Promise<void>,
) {
  const opening = (await loadSeasonStage(tournamentId, 1))!
  const before = (await loadSeasonStage(tournamentId, 2))!
  const beforeIds = new Set(before.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  const rules = opening.manifest.config.rules!
  const periods = rules.calendar.periods.filter(period => period.number <= cut).map(period => period.number)
  const ledger = (await readFinalSeasonStageScores(prisma, opening.manifest, leagueIds, periods))!
  const original = await prisma.tournamentAuditLog.findFirstOrThrow({
    where: { tournamentId, roundNumber: 1, action: SEASON_REPORT_PUBLISHED,
      AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'final' } }] },
  })
  // Scheduled delivery takes one pending version per tournament on each pass.
  for (const _period of periods) await deliverPendingSeasonReports(now, tournamentId)
  expect(await deliverSeasonReport(tournamentId, original.id, { scope: 'stage' }, now)).toMatchObject({ ok: true, posted: 0, alreadyPosted: 3 })
  const weight = (key: string) => rules.weights.find(row => row.statKey === key)!.points

  // Pick the smallest sample play that changes one seat. The opening draw can vary between runs.
  const boundary = ledger.filter(row => row.period === cut && !beforeIds.has(row.entrantId))
  const candidate = [1, 10, 25, 50, 75, 95].flatMap(yards => boundary.map(target => ({ yards, target }))).find(({ yards, target }) => {
    const corrected = Math.round((target.points + weight('rushing_yards') * yards + weight('rushing_td')) * 10_000) / 10_000
    const revised = ledger.map(row => {
      if (row.matchupId !== target.matchupId) return row
      const points = row.entrantId === target.entrantId ? corrected : row.points
      const against = row.entrantId === target.entrantId ? row.against : corrected
      return { ...row, points, against, wins: (points === against ? 0.5 : points > against ? 1 : 0) as 0 | 0.5 | 1 }
    })
    const result = calculateSeasonQualifierCut(opening, periods, revised).cut
    return result.ok && result.advancing.filter(row => !beforeIds.has(row.entrantId)).map(row => row.entrantId).join() === target.entrantId
  })
  expect(candidate, 'A plausible single rushing play must change an advancement seat').toBeDefined()
  const { target, yards } = candidate!
  const match = await prisma.redraftMatchup.findUniqueOrThrow({ where: { id: target.matchupId } })
  const member = await prisma.tournamentLeagueParticipant.findFirstOrThrow({
    where: { participantId: target.entrantId, league: { leagueId: target.leagueId } },
    include: { participant: true },
  })
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: match.seasonId }, include: { rosters: { include: { players: true } } } })
  const players = season.rosters.flatMap(roster => roster.players.filter(player =>
    !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase()),
  ))
  const period = rules.calendar.periods.find(row => row.number === cut)!
  const args = { leagueId: target.leagueId, seasonId: season.id, sport: 'NCAAF', season: season.season, week: cut, frozenTournament: {
    players, startsAt: new Date(period.startsAt), endsAt: new Date(period.endsAt), now, minimumGames: 2,
  } }
  const originalBox = await loadHistoricalPeriod(prisma, args)
  const runner = originalBox.contributions.find(row => row.player.rosterId === member.redraftRosterId &&
    players.some(player => player.id === row.player.id && player.position === 'RB'))!
  const game = await prisma.sportsGame.findUniqueOrThrow({ where: { id: runner.gameId } })
  const boxKey = { playerId: cfbdId(runner.player.playerId), sportType: 'NCAAF', gameId: 'cfbd:' + game.externalId }
  const stat = await prisma.playerGameStat.findUniqueOrThrow({ where: { playerId_sportType_gameId: boxKey } })
  const payload = stat.statPayload as Record<string, number>
  const ingest = async (clock: Date, statPayload: Record<string, number>) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(clock)
      const receipt = await ingestSportStats({ sportType: 'NCAAF', season: season.season, weekOrRound: cut, source: CFBD_GAME_LOG_SOURCE,
        playerStats: [{ playerId: boxKey.playerId, gameId: boxKey.gameId, gameDate: easternCalendarDay(game.startTime!)!, statPayload }] })
      expect(receipt.playerStatCount).toBe(1)
    } finally { vi.useRealTimers() }
  }
  const updatedPayload = { ...payload, 'rushing.CAR': (payload['rushing.CAR'] ?? 0) + 1,
    'rushing.YDS': (payload['rushing.YDS'] ?? 0) + yards, 'rushing.TD': (payload['rushing.TD'] ?? 0) + 1 }
  await ingest(now, updatedPayload)
  const revisedBox = await loadHistoricalPeriod(prisma, args)
  expect(revisedBox).toMatchObject({ slateFinal: true, correctionsReady: true, missingPlayerIds: [] })
  const rosterIds = season.rosters.map(roster => roster.id)
  const oldScores = scoreSeasonContributions('NCAAF', rules, cut, rosterIds, originalBox)
  const scores = scoreSeasonContributions('NCAAF', rules, cut, rosterIds, revisedBox)
  expect(oldScores.get(match.homeRosterId)).toBe(match.homeScore)
  expect(oldScores.get(match.awayRosterId!)).toBe(match.awayScore)
  const correctedScore = scores.get(member.redraftRosterId!)!
  expect(correctedScore - target.points).toBeCloseTo(weight('rushing_yards') * yards + weight('rushing_td'))
  expect([...scores].filter(([id, value]) => oldScores.get(id) !== value).map(([id]) => id)).toEqual([member.redraftRosterId])

  const input = { matchupId: match.id, homeScore: scores.get(match.homeRosterId)!, awayScore: scores.get(match.awayRosterId!)! }
  const expected = await prisma.$transaction(tx => analyzeSeasonScoreCorrection(tx, tournamentId, 2, 'rules_published', input, now))
  const entering = member.participant.displayName
  expect(expected.impact).toMatchObject({ eligible: true, affectedStage: 2, rooms: 0, entrantsIn: [entering] })
  const [leaving] = expected.impact.entrantsOut!
  expect(expected.impact.entrantsOut).toHaveLength(1)
  await verifyFixtureCorrectionReview(tournamentId, owner, now, { ...input, period: cut, entering, leaving: leaving!, resolution: 'apply' })
  const after = (await loadSeasonStage(tournamentId, 2))!
  const afterIds = new Set(after.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  expect(afterIds.size).toBe(24)
  expect([...afterIds].filter(id => !beforeIds.has(id))).toEqual([target.entrantId])
  expect([...beforeIds].filter(id => !afterIds.has(id))).toHaveLength(1)
  expect(after.id).not.toBe(before.id)

  const corrected = await prisma.tournamentAuditLog.findFirstOrThrow({
    where: { tournamentId, roundNumber: 1, action: SEASON_REPORT_PUBLISHED,
      AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'corrected' } }] },
  })
  const report = corrected.data as unknown as SeasonReportSnapshot
  expect(report).toMatchObject({ official: true, previousId: original.id })
  expect(report.rows.find(row => row.entrantId === target.entrantId)).toMatchObject({ standing: 'Advanced', weekPoints: correctedScore })
  expect(report.rows.find(row => row.manager === leaving)).toMatchObject({ standing: 'Eliminated' })
  const messages = () => prisma.leagueChatMessage.findMany({
    where: { leagueId: { in: leagueIds }, metadata: { path: ['reportId'], equals: corrected.id } },
    orderBy: { leagueId: 'asc' },
  })
  expect(await messages()).toHaveLength(0)
  const deliveredAt = new Date(now.getTime() + 30_000)
  await deliverPendingSeasonReports(deliveredAt, tournamentId)
  const updates = await messages()
  expect(updates.map(row => row.leagueId)).toEqual([...leagueIds].sort())
  for (const update of updates) {
    expect(update.message).toContain('Advanced after correction · ' + entering)
    expect(update.message).toContain('Eliminated after correction · ' + leaving)
    expect(update.metadata).toMatchObject({ stage: 1, period: cut, revision: report.revision })
  }
  await deliverPendingSeasonReports(new Date(deliveredAt.getTime() + 1_000), tournamentId)
  expect(await messages()).toEqual(updates)
  await verifyFixtureCorrectedStandings(tournamentId, owner, deliveredAt, corrected.id, entering, leaving!, correctedScore)

  // Publish and start both assigned rooms. The next provider revision lands before either records a pick.
  await provisionSeasonStage(tournamentId, 2, deliveredAt)
  const issued = await loadSeasonEntry(member.participant.userId, tournamentId)
  expect(issued?.assignment).toMatchObject({ stage: 2, leagueId: expect.any(String), draftSlot: expect.any(Number) })
  const assignedRooms = () => prisma.tournamentLeague.findMany({
    where: { tournamentId, round: { roundNumber: 2 } }, orderBy: { slug: 'asc' },
  })
  const retiredRooms = await assignedRooms()
  const retiredIds = retiredRooms.map(room => room.draftSessionId!)
  const draftStart = new Date(rules.calendar.drafts.find(row => row.stage === 2)!.startsAt)
  await startIssuedRooms(after, draftStart)
  expect(await prisma.draftSession.count({ where: { id: { in: retiredIds }, status: 'in_progress' } })).toBe(2)
  expect(await prisma.draftPick.count({ where: { sessionId: { in: retiredIds } } })).toBe(0)
  await prisma.tournamentShellGrant.create({ data: { tournamentId, userId: staff, grantedByUserId: owner,
    role: 'co_commissioner', canAdvance: true } })

  const lateAt = new Date(draftStart.getTime() + 5_000)
  await ingest(lateAt, payload)
  const restoredBox = await loadHistoricalPeriod(prisma, { ...args, frozenTournament: { ...args.frozenTournament, now: lateAt } })
  expect(scoreSeasonContributions('NCAAF', rules, cut, rosterIds, restoredBox)).toEqual(oldScores)
  await verifyFixtureCorrectionReview(tournamentId, owner, lateAt, {
    matchupId: match.id, period: cut, homeScore: match.homeScore, awayScore: match.awayScore,
    entering: leaving!, leaving: entering, resolution: 'reissue', staff,
  })

  const revised = (await loadSeasonStage(tournamentId, 2))!
  expect(revised.id).not.toBe(after.id)
  expect(new Set(revised.manifest.leagues.flatMap(room => room.members.map(item => item.id)))).toEqual(beforeIds)
  expect(await assignedRooms()).toHaveLength(0)
  expect(await prisma.draftSession.count({ where: { id: { in: retiredIds }, status: 'cancelled', timerEndAt: null } })).toBe(2)
  expect(await prisma.league.count({ where: { id: { in: retiredRooms.map(room => room.leagueId!) }, lifecycleState: 'archived', locked: true } })).toBe(2)
  const notices = await prisma.platformNotification.findMany({ where: { type: 'tournament_draft_assignment_reissued',
    meta: { path: ['tournamentId'], equals: tournamentId } } })
  expect(notices).toHaveLength(25)
  expect(notices.find(notice => notice.userId === member.participant.userId)?.meta).toMatchObject({ advancing: false })
  expect(notices.every(notice => (notice.meta as { actionHref?: string }).actionHref === '/tournament-entry/' + tournamentId)).toBe(true)

  const provisionAt = new Date(lateAt.getTime() + 1_000)
  await provisionSeasonStage(tournamentId, 2, provisionAt)
  const replacementRooms = await assignedRooms()
  expect(replacementRooms.map(room => room.currentTeamCount)).toEqual([12, 12])
  expect(replacementRooms.map(room => room.roundId)).toEqual(retiredRooms.map(room => room.roundId))
  expect(replacementRooms.every(room => !retiredRooms.some(old => old.leagueId === room.leagueId))).toBe(true)
  await provisionSeasonStage(tournamentId, 2, provisionAt)
  expect(await assignedRooms()).toEqual(replacementRooms)
  const promoted = revised.manifest.leagues.flatMap(room => room.members).find(item => item.displayName === leaving)!
  const promotedView = await loadSeasonEntry(promoted.userId, tournamentId)
  expect(promotedView?.assignment).toMatchObject({ stage: 2, leagueId: expect.any(String), draftSlot: expect.any(Number) })
  expect(replacementRooms.map(room => room.leagueId)).toContain(promotedView!.assignment!.leagueId)
  expect(await loadSeasonEntry(member.participant.userId, tournamentId)).toMatchObject({ status: 'eliminated' })
  expect((await loadSeasonEntry(member.participant.userId, tournamentId))?.assignment).toBeUndefined()

  const reissuedReport = await prisma.tournamentAuditLog.findFirstOrThrow({
    where: { tournamentId, roundNumber: 1, action: SEASON_REPORT_PUBLISHED, data: { path: ['previousId'], equals: corrected.id } },
  })
  await deliverPendingSeasonReports(provisionAt, tournamentId)
  await verifyFixtureCorrectedStandings(tournamentId, owner, provisionAt, reissuedReport.id, leaving!, entering,
    (reissuedReport.data as unknown as SeasonReportSnapshot).rows.find(row => row.manager === leaving)!.weekPoints!)
  console.log(JSON.stringify({ scenario: 'College football owner reissued assignments', roomsReissued: replacementRooms.length,
    reissuedManagers: beforeIds.size, removedManagers: 1, notices: notices.length, priorDraftsHadNoPicks: true }))

  return {
    provisionAt,
    async verifyFirstPickCutoff(at: Date) {
      const newIds = replacementRooms.map(room => room.draftSessionId!)
      const firstPick = await prisma.draftPick.findMany({ where: { sessionId: { in: newIds } } })
      expect(firstPick).toHaveLength(1)
      await ingest(at, updatedPayload)
      await verifyFixtureCorrectionReview(tournamentId, owner, at, {
        ...input, period: cut, entering, leaving: leaving!, resolution: 'retain',
      })
      expect(await loadSeasonStage(tournamentId, 2)).toEqual(revised)
      expect(await prisma.draftPick.findMany({ where: { sessionId: { in: newIds } } })).toEqual(firstPick)
      expect(await prisma.redraftMatchup.findUnique({ where: { id: match.id } })).toMatchObject({ homeScore: match.homeScore, awayScore: match.awayScore })
      expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_draft_assignments_retired' } })).toBe(1)
      console.log(JSON.stringify({ scenario: 'College football first-pick cutoff', savedPicksPreserved: 1, roomsResumed: 2, reissueRejected: true }))
    },
  }
}
