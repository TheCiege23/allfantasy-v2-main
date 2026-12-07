import { readFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { getDailySportNormalizer } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { normalizeRiGameBox, type RiBoxLine } from '@/lib/sports-data/rollingInsightsGameLogs'
import { coverageGameKey } from '@/lib/sports-data/statCoverage'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { loadSeasonDraftContext } from '@/lib/tournament/seasonDraftRuntime'
import { readTournamentGameLineups, type TournamentLineupPeriod } from '@/lib/tournament/seasonGameLineupEvidence'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import { loadSeasonRecovery, proposeSeasonCorrection, resolveSeasonRecovery } from '@/lib/tournament/seasonRecovery'
import { deliverSeasonReport } from '@/lib/tournament/seasonReportChat'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { loadSeasonStage } from '@/lib/tournament/seasonRounds'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonContributions, scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'
import { toPrismaJsonInput } from '@/lib/prisma-json'

const hour = 3_600_000
const minute = 60_000
const source = 'rolling_insights'
const coverageSource = 'rolling_insights_live'
const before = (start: Date, ms: number) => new Date(start.getTime() - ms)

function readCapturedNhlSlate() {
  const archive = JSON.parse(readFileSync('contracts/rolling-insights/fixtures/live.NHL.json', 'utf8')) as { data: { NHL: unknown[] } }
  const games = archive.data.NHL.map(raw => normalizeRiGameBox(raw)!)
  expect(games.length).toBeGreaterThan(1)
  expect(games.every(game => game.lines.some(line => line.group === 'skaters') && game.lines.some(line => line.group === 'goalies'))).toBe(true)
  return games
}

async function readRoom(leagueId: string) {
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({
    where: { id: seasonId }, include: { rosters: { include: { players: true } } },
  })
  return { seasonId, season, players: season.rosters.flatMap(roster => roster.players.map(player => ({
    ...player, droppedAt: player.droppedAt?.toISOString() ?? null,
  }))) }
}

async function lineupPeriod(tournamentId: string, leagueId: string, rules: SeasonRules, week: number): Promise<TournamentLineupPeriod> {
  const context = (await loadSeasonDraftContext(leagueId))!
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, select: { season: true } })
  const period = rules.calendar.periods.find(item => item.number === week)!
  return { sport: 'NHL', tournamentId, leagueId, seasonId, season: season.season, period: week,
    manifestHash: context.manifestHash, startsAt: new Date(period.startsAt), endsAt: new Date(period.endsAt) }
}

async function verifyNhlManagerMoves(leagueId: string, scope: TournamentLineupPeriod, first: Date, second: Date) {
  const roster = await prisma.roster.findFirstOrThrow({ where: { leagueId, redraftRosterId: { not: null } } })
  const { getNormalizedLineupSections, buildPlayerDataFromSections } = await import('@/lib/roster/LineupTemplateValidation')
  const { persistRosterLineupWithEngine } = await import('@/lib/roster-lineup-engine/lineupService')
  const { resolveFullLineupLockContext } = await import('@/lib/roster-lineup-engine/lineupLockService')
  const league = await prisma.league.findUniqueOrThrow({ where: { id: leagueId } })
  const original = getNormalizedLineupSections(roster.playerData)
  function swap(data: unknown, position: string) {
    const proposal = getNormalizedLineupSections(data)
    const starter = proposal.starters.findIndex(player => player.position === position)
    const bench = proposal.bench.findIndex(player => player.position === position)
    expect(starter).toBeGreaterThanOrEqual(0)
    expect(bench).toBeGreaterThanOrEqual(0)
    const oldStarter = proposal.starters[starter]!
    const newStarter = proposal.bench[bench]!
    proposal.starters[starter] = { ...newStarter, slotIndex: oldStarter.slotIndex ?? starter }
    proposal.bench[bench] = oldStarter
    return { data: buildPlayerDataFromSections(data, proposal), newStarter: String(newStarter.id), oldStarter: String(oldStarter.id) }
  }
  const save = (data: Record<string, unknown>, actorUserId = roster.platformUserId!) => persistRosterLineupWithEngine({
    season: scope.season, week: scope.period, leagueId, rosterId: roster.id, actorUserId, source: 'user_save', nextPlayerData: data,
  })
  const lock = () => resolveFullLineupLockContext({
    leagueId, rosterId: roster.id, sport: 'NHL', settings: league.settings, leagueVariant: league.leagueVariant,
    leagueWeek: scope.period, editingWeek: scope.period, season: scope.season, lifecycleState: league.lifecycleState,
    playerData: roster.playerData,
  })
  const firstMove = swap(roster.playerData, 'D')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(before(first, 1))
    expect(await save(firstMove.data, 'unauthorized-rehearsal-user')).toMatchObject({ ok: false, status: 403 })
    expect(await save(firstMove.data)).toEqual({ ok: true })
    const receipt = [...(await readTournamentGameLineups(prisma, scope)).values()].find(row => row.scheduledAt === first.toISOString())!
    expect(receipt.players.some(player => player.playerId === firstMove.newStarter)).toBe(true)
    expect(receipt.players.some(player => player.playerId === firstMove.oldStarter)).toBe(false)
    vi.setSystemTime(first)
    expect((await lock()).lockedPlayerIds).toEqual(expect.arrayContaining([firstMove.newStarter, firstMove.oldStarter]))
    expect(await save(buildPlayerDataFromSections(roster.playerData, original))).toMatchObject({ ok: false, status: 403 })

    const laterMove = swap(firstMove.data, 'LW')
    expect((await lock()).lockedPlayerIds).not.toContain(laterMove.newStarter)
    expect(await save(laterMove.data)).toEqual({ ok: true })
    vi.setSystemTime(before(second, 1))
    expect(await scoreSeasonLeaguePeriod(leagueId, scope.period, new Date())).toBe(false)
    const receipts = [...(await readTournamentGameLineups(prisma, scope)).values()]
    expect(receipts).toHaveLength(2)
    expect(receipts.find(row => row.scheduledAt === second.toISOString())!.players.some(player => player.playerId === laterMove.newStarter)).toBe(true)
    vi.setSystemTime(second)
    expect(await save(firstMove.data)).toMatchObject({ ok: false, status: 403 })
    const after = getNormalizedLineupSections((await prisma.roster.findUniqueOrThrow({ where: { id: roster.id } })).playerData)
    expect(after.starters.map(player => String(player.id))).toEqual(getNormalizedLineupSections(laterMove.data).starters.map(player => String(player.id)))
  } finally {
    vi.useRealTimers()
  }
  console.log('NHL manager save: 1 ms before puck drop accepted, at puck drop refused, later game still editable, both scoring receipts verified.')
}

export async function prepareFixtureNhlWeek(tournamentId: string, leagueIds: string[], rules: SeasonRules, week: number, now: Date) {
  const scope = await lineupPeriod(tournamentId, leagueIds[0]!, rules, week)
  const games = await Promise.all([['BOS', 'NYR'], ['TOR', 'MTL']].map(async ([homeTeam, awayTeam], index) => {
    const externalId = tournamentId + '-nhl-' + week + '-' + index
    const startTime = new Date(scope.startsAt.getTime() + (1 + index * 2) * hour)
    const data = { sport: 'NHL', externalId, source, season: scope.season, week, seasonType: 'regular',
      startTime, status: 'scheduled', homeTeam, awayTeam, expiresAt: new Date(now.getTime() + 24 * hour) }
    return prisma.sportsGame.upsert({ where: { sport_externalId_source: { sport: 'NHL', externalId, source } }, create: data, update: data })
  }))
  for (const game of games) {
    for (const leagueId of leagueIds) expect(await scoreSeasonLeaguePeriod(leagueId, week, before(game.startTime!, 3 * minute))).toBe(false)
    if (week === 1) {
      const rooms = await Promise.all(leagueIds.map(leagueId => lineupPeriod(tournamentId, leagueId, rules, week)))
      for (const room of rooms) expect((await readTournamentGameLineups(prisma, room)).has(game.id)).toBe(true)
      if (game.id === games[0]!.id) await verifyNhlManagerMoves(leagueIds[0]!, scope, game.startTime!, games[1]!.startTime!)
    }
  }
  await prisma.sportsGame.updateMany({ where: { id: { in: games.map(game => game.id) } }, data: { status: 'final' } })
}

function capturedTemplates(rules: SeasonRules) {
  const games = readCapturedNhlSlate()
  const normalize = getDailySportNormalizer('NHL')!
  const skaters = games.flatMap(game => game.lines.filter(line => line.group === 'skaters'))
  const goalsAndAssists = (line: RiBoxLine) => normalize({ group: line.group, stats: line.raw }).stats
  const base = skaters.find(line => goalsAndAssists(line).g === 0 && goalsAndAssists(line).a === 0)!
  const score = (line: RiBoxLine) => Object.entries(normalize({ group: line.group, stats: line.raw }).stats)
    .reduce((total, [key, value]) => total + value * (key === 'g' ? 3 : key === 'a' ? 2 : 0), 0)
  const stronger = skaters.filter(line => goalsAndAssists(line).g >= 1).sort((a, b) => score(b) - score(a))[0]!
  const goalie = games.flatMap(game => game.lines).find(line => line.group === 'goalies' && Number(line.raw.saves) >= 15)!
  expect(rules.weights.some(weight => weight.statKey === 'assist' && weight.points > 0)).toBe(true)
  expect(base && stronger && goalie).toBeTruthy()
  return { games, base, stronger, goalie }
}

export async function recordFixtureNhlWeek(tournamentId: string, leagueId: string, rules: SeasonRules, week: number, now: Date, openingCut: boolean) {
  const scope = await lineupPeriod(tournamentId, leagueId, rules, week)
  const { players } = await readRoom(leagueId)
  const captures = await readTournamentGameLineups(prisma, scope)
  expect(captures.size).toBe(2)
  const games = await prisma.sportsGame.findMany({ where: { id: { in: [...captures.keys()] } }, orderBy: { startTime: 'asc' } })
  const templates = capturedTemplates(rules)
  const homeRosters = openingCut ? new Set((await prisma.redraftMatchup.findMany({ where: { leagueId, week } })).map(match => match.homeRosterId)) : new Set<string>()
  const firstSkater = new Map(players.filter(player => player.position === 'D' && player.slotType === 'D').map(player => [player.rosterId, player.id]))
  await prisma.playerIdentityMap.createMany({ data: players.map(player => ({
    id: player.playerId, sport: 'NHL', canonicalName: player.playerName, normalizedName: player.playerName.toLowerCase(),
    position: player.position, currentTeam: player.team,
  })), skipDuplicates: true })
  for (const game of games) {
    const skaters = players.filter(player => player.team === game.homeTeam)
    await prisma.playerGameStat.createMany({ data: skaters.map(player => {
      const line = player.position === 'G' ? templates.goalie
        : homeRosters.has(player.rosterId) && firstSkater.get(player.rosterId) === player.id ? templates.stronger : templates.base
      const stats = toPrismaJsonInput({ group: line.group, stats: line.raw,
        capturedPlayerId: line.providerPlayerId, gameStartTimeUtc: game.startTime!.toISOString() })
      return { playerId: player.playerId, gameId: game.externalId, providerGameId: game.externalId, sportType: 'NHL',
        season: scope.season, weekOrRound: week, source, team: player.team, opponent: game.awayTeam, gameDate: easternCalendarDay(game.startTime!)!,
        statPayload: stats, normalizedStatMap: stats }
    }), skipDuplicates: true })
    const identity = { sport: 'NHL', source: coverageSource, periodId: game.externalId }
    const prior = await prisma.sportsStatCoverage.findUnique({ where: { sport_source_periodId: identity } })
    const proof = { kind: 'game', identitySpace: 'canonical', season: scope.season, week,
      startTime: game.startTime!, endTime: game.startTime!, teams: [game.homeTeam!, game.awayTeam!], gameKeys: [coverageGameKey(game, value => value)],
      participantIds: [...new Set([...(prior?.participantIds ?? []), ...skaters.map(player => player.playerId)])],
      firstFinalObservedAt: new Date(game.startTime!.getTime() + 4 * hour), recordedAt: now }
    await prisma.sportsStatCoverage.upsert({ where: { sport_source_periodId: identity }, create: { ...identity, ...proof }, update: proof })
  }
  if (week === 1) {
    const result = await loadHistoricalPeriod(prisma, {
      leagueId, seasonId: scope.seasonId, sport: 'NHL', season: scope.season, week,
      frozenTournament: { players, gameLineups: captures, startsAt: scope.startsAt, endsAt: scope.endsAt, now, minimumGames: 2 },
    })
    expect(result).toMatchObject({ slateFinal: true, correctionsReady: true, missingPlayerIds: [] })
    expect(result.contributions).toHaveLength([...captures.values()].reduce((total, receipt) => total + receipt.players.length, 0))
    expect(result.contributions.some(entry => entry.player.position === 'G' && entry.stats.g_sv! >= 15)).toBe(true)
    expect(result.contributions.some(entry => entry.player.position !== 'G' && entry.stats.a === 0)).toBe(true)
  }
  const sealed = await scoreSeasonLeaguePeriod(leagueId, week, now)
  expect(sealed).toBe(true)
}

export async function verifyNhlCutCorrection(owner: string, tournamentId: string, cut: number, now: Date) {
  const prior = (await loadSeasonStage(tournamentId, 2))!
  const priorIds = new Set(prior.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  const report = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, roundNumber: 1, action: 'season_standings_report_published',
    AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'final' } }] } })
  const standings = report.data as unknown as SeasonReportSnapshot
  const challenger = standings.rows.find(row => !priorIds.has(row.entrantId))!
  const target = await prisma.tournamentLeagueParticipant.findFirstOrThrow({
    where: { league: { leagueId: challenger.leagueId }, participantId: challenger.entrantId },
  })
  const leagueId = challenger.leagueId
  const { season, players, seasonId } = await readRoom(leagueId)
  const match = await prisma.redraftMatchup.findFirstOrThrow({ where: { seasonId, week: cut, awayRosterId: target.redraftRosterId } })
  const rules = prior.manifest.config.rules!
  const scope = await lineupPeriod(tournamentId, leagueId, rules, cut)
  const gameLineups = await readTournamentGameLineups(prisma, scope)
  const args = { leagueId, seasonId, sport: 'NHL', season: season.season, week: cut, frozenTournament: {
    players, gameLineups, now, startsAt: scope.startsAt, endsAt: scope.endsAt, minimumGames: 2,
  } }
  const original = await loadHistoricalPeriod(prisma, args)
  const entry = original.contributions.find(row => row.player.rosterId === target.redraftRosterId && row.player.position !== 'G')!
  const game = await prisma.sportsGame.findUniqueOrThrow({ where: { id: entry.gameId } })
  const key = { playerId: entry.player.playerId, sportType: 'NHL', gameId: game.externalId }
  const row = await prisma.playerGameStat.findUniqueOrThrow({ where: { playerId_sportType_gameId: key } })
  const box = row.normalizedStatMap as { group: string; stats: Record<string, unknown>; capturedPlayerId: string; gameStartTimeUtc: string }
  const revised = toPrismaJsonInput({ ...box, stats: { ...box.stats, assists: Number(box.stats.assists) + 1 } })
  await prisma.playerGameStat.update({ where: { playerId_sportType_gameId: key }, data: { normalizedStatMap: revised, statPayload: revised } })
  const corrected = await loadHistoricalPeriod(prisma, args)
  expect(corrected).toMatchObject({ slateFinal: true, correctionsReady: true, missingPlayerIds: [] })
  const rosterIds = season.rosters.map(roster => roster.id)
  const oldScores = scoreSeasonContributions('NHL', rules, cut, rosterIds, original)
  const newScores = scoreSeasonContributions('NHL', rules, cut, rosterIds, corrected)
  expect(oldScores.get(match.homeRosterId)).toBe(match.homeScore)
  expect(oldScores.get(match.awayRosterId!)).toBe(match.awayScore)
  const assist = rules.weights.find(weight => weight.statKey === 'assist')!.points
  const nextScore = newScores.get(match.awayRosterId!)!
  expect(nextScore - match.awayScore).toBeCloseTo(assist)
  expect(newScores.get(match.homeRosterId)).toBe(match.homeScore)
  expect(nextScore).toBeLessThan(match.homeScore)
  const correction = await proposeSeasonCorrection(owner, tournamentId, {
    matchupId: match.id, homeScore: match.homeScore, awayScore: nextScore,
  }, 'Rehearsal: one assist added to the captured NHL stat line.', now)
  const review = (await loadSeasonRecovery(owner, tournamentId, 1, cut)).cases.find(item => item.id === correction.caseId)!
  expect(review.impact).toMatchObject({ eligible: true, affectedStage: 2, entrantsIn: [challenger.manager] })
  expect(review.impact.entrantsOut).toHaveLength(1)
  expect(await resolveSeasonRecovery(owner, tournamentId, correction.caseId, 'apply', 'Confirmed the replayed assist change.', now)).toMatchObject({ reused: false })
  expect(await resolveSeasonRecovery(owner, tournamentId, correction.caseId, 'apply', 'Confirmed the replayed assist change.', now)).toMatchObject({ reused: true })
  const next = (await loadSeasonStage(tournamentId, 2))!
  const nextIds = new Set(next.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  expect(next.id).not.toBe(prior.id)
  expect(nextIds.size).toBe(24)
  expect([...nextIds].filter(id => !priorIds.has(id))).toEqual([challenger.entrantId])
  expect([...priorIds].filter(id => !nextIds.has(id))).toHaveLength(1)
  const changed = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, roundNumber: 1, action: 'season_standings_report_published',
    AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'corrected' } }] } })
  expect((changed.data as unknown as SeasonReportSnapshot).rows.find(row => row.entrantId === challenger.entrantId)).toMatchObject({ standing: 'Advanced', weekPoints: nextScore })
  expect(await deliverSeasonReport(tournamentId, changed.id, { scope: 'stage' }, now)).toMatchObject({ ok: true, posted: 3 })
  expect(await deliverSeasonReport(tournamentId, changed.id, { scope: 'stage' }, now)).toMatchObject({ ok: true, posted: 0, alreadyPosted: 3 })
  console.log('NHL replay: a +' + assist + ' point assist moved ' + challenger.manager + ' into the next stage, replacing ' + review.impact.entrantsOut?.[0] + '.')
}
