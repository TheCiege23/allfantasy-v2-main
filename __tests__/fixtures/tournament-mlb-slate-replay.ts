import { generateKeyPairSync } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { expect, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { NON_SCORING_LINEUP_SLOTS } from '@/lib/redraft/nonScoringLineupSlots'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { coverageGameKey } from '@/lib/sports-data/statCoverage'
import { readSeasonGameStartImpact } from '@/lib/tournament/seasonActualStartImpact'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { captureSeasonOpeningLineup } from '@/lib/tournament/seasonScoreLedger'
import { mlbTournamentStatGroup } from '@/lib/tournament/seasonMlbStats'
import { captureTournamentGameLineups, readTournamentGameLineups, readTournamentGameLineupLocks } from '@/lib/tournament/seasonGameLineupEvidence'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { loadSeasonEntry } from '@/lib/tournament/seasonRegistration'
import { deliverPendingSeasonReports } from '@/lib/tournament/seasonReportChat'
import { loadSeasonStage, provisionSeasonStage } from '@/lib/tournament/seasonRounds'
import { deliverPendingSeasonSheetReport } from '@/lib/tournament/seasonReportSheets'
import type { SeasonRules } from '@/lib/tournament/seasonRules'
import { scoreSeasonContributions, scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'
import { verifyFixtureCorrectedStandings, verifyFixtureCorrectionReview } from './tournament-nfl-hub-replay'

const hour = 3_600_000
const SOURCE = 'mlb-isolated-rehearsal'
const SCHEDULE_SOURCE = 'rolling_insights'
const gameKey = (run: string, period: number) => 'mlb-' + run.slice(-12) + '-' + period
const dateAt = (value: string, hours: number) => new Date(Date.parse(value) + hours * hour)
const pitcher = { group: 'pitching', stats: { IP: 5.2, ER: 2, K: 5, H: 2 } }
const single = { group: 'batting', stats: { '1B': 1, H: 1 } }
const double = { group: 'batting', stats: { '2B': 1, H: 1 } }
const homer = { group: 'batting', stats: { HR: 1, H: 1 } }

export async function nextFixtureMlbYear() {
  const previous = await prisma.sportsGame.findFirst({ where: { source: SCHEDULE_SOURCE, sport: 'MLB', season: { gte: 2031 }, externalId: { startsWith: 'mlb-' } }, orderBy: { season: 'desc' }, select: { season: true } })
  return Math.max(2031, (previous?.season ?? 2030) + 1)
}

async function readRoom(leagueId: string) {
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, include: { rosters: { include: { players: true } } } })
  const players = season.rosters.flatMap(roster => roster.players.filter(player => !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase())).map(player => ({ ...player, droppedAt: null })))
  return { seasonId, season, players }
}

export async function verifyMlbOpeningLineupReceipts(
  tournamentId: string,
  freezeId: string,
  leagueIds: string[],
) {
  const opening = await loadSeasonStage(tournamentId, 1)
  if (!opening) throw new Error('Missing opening manifest for MLB lineup certification.')
  const { manifest } = opening
  const period = manifest.config.rules!.calendar.periods.find(item => item.number === manifest.config.startWeek)!
  // Keep the official gaps between the rainout, scheduled starts, and first pitches.
  // Move the entire sequence together onto the disposable tournament's calendar.
  const offset = Date.parse(period.startsAt) - Date.parse('2025-04-24T16:00:00Z')
  const translate = (utc: string) => new Date(Date.parse(utc) + offset).toISOString()
  const games = [
    { id: '778168', scheduled: '2025-04-26T17:10:00Z', pitched: '2025-04-26T17:11:14.110Z' },
    { id: '778180', scheduled: '2025-04-26T22:10:00Z', pitched: '2025-04-26T22:11:02.889Z' },
  ]
  const rainout = translate('2025-04-25T22:40:00Z')
  const makeUp = games[1]!
  const clock = vi.spyOn(Date, 'now')
  try {
    const rooms = await Promise.all(leagueIds.map(async leagueId => ({
      leagueId, players: (await readRoom(leagueId)).players,
    })))
    for (const game of games) {
      const startsAt = translate(game.scheduled)
      const actualPitch = Date.parse(translate(game.pitched))
      const lockedAt = Date.parse(startsAt) - 1
      expect(lockedAt).toBeLessThan(actualPitch)
      if (game === makeUp) expect(lockedAt).toBeGreaterThan(Date.parse(translate(games[0]!.pitched)))

      for (const { leagueId, players } of rooms) {
        const request = { gameId: game.id, startsAt, playerIds: [...new Set(players.map(player => player.playerId))] }
        clock.mockReturnValue(lockedAt)
        expect(await captureSeasonOpeningLineup(leagueId, request)).toMatchObject({
          repeated: false, period: period.number, launchReady: false,
        })
        clock.mockReturnValue(actualPitch)
        expect(await captureSeasonOpeningLineup(leagueId, request)).toMatchObject({ repeated: true })
        await expect(captureSeasonOpeningLineup(leagueId, { ...request, gameId: game.id + '-unsaved' }))
          .rejects.toThrow('before its lock deadline')
        if (game === makeUp) {
          await expect(captureSeasonOpeningLineup(leagueId, { ...request, startsAt: rainout }))
            .rejects.toThrow('cannot be rebound')
        }
      }

      const impact = await prisma.$transaction(tx => readSeasonGameStartImpact(
        tx, manifest, tournamentId, freezeId, game.id, period.number,
      ))
      expect(impact).toMatchObject({
        lockedLeagues: leagueIds.length,
        latestLineupLockAt: new Date(lockedAt).toISOString(),
      })
    }
  } finally {
    clock.mockRestore()
  }
  // The automated provider-scoring rehearsal below is a separate path. A room with
  // setup-ledger evidence intentionally requires a complete reviewed score.
  const fixtureReceiptIds = manifest.leagues.flatMap(pool => games.map(game =>
    seasonResourceId(freezeId, pool.key + ':scoring-lineup:' + game.id),
  ))
  const cleanup = await prisma.tournamentAuditLog.deleteMany({
    where: { tournamentId, action: 'season_lineup_locked', id: { in: fixtureReceiptIds } },
  })
  expect(cleanup.count).toBe(fixtureReceiptIds.length)
  console.log('MLB first-pitch replay: 6 distinct room/game lock receipts, late captures and the original rainout binding refused.')
}


export async function verifyMlbAutomaticLineups(tournamentId: string, leagueId: string, rules: SeasonRules) {
  const opening = await loadSeasonStage(tournamentId, 1)
  const { season, seasonId, players } = await readRoom(leagueId)
  const period = rules.calendar.periods.find(row => row.number === season.currentWeek)!
  const startsAt = new Date(period.startsAt), endsAt = new Date(period.endsAt)
  const slug = 'automatic-lock-' + tournamentId
  const first = dateAt(period.startsAt, 1), second = dateAt(period.startsAt, 4)
  const scope = { sport: 'MLB' as const, tournamentId, leagueId, seasonId, season: season.season, period: period.number,
    manifestHash: opening!.manifest.manifestHash, startsAt, endsAt }
  const minute = 60_000
  const before = (game: Date, minutes: number) => new Date(game.getTime() - minutes * minute)
  const schedule = [
    { externalId: slug + '-1', startTime: first, status: 'scheduled' },
    { externalId: slug + '-2', startTime: second, status: 'scheduled' },
    { externalId: slug + '-rain', startTime: first, status: 'postponed' },
  ]
  const source = 'rolling_insights'
  await prisma.sportsGame.createMany({ data: schedule.map(game => ({
    ...game, source, sport: 'MLB', season: season.season, seasonType: 'regular',
    homeTeam: 'BOS', awayTeam: 'NYY', expiresAt: endsAt,
  })) })
  const oldGate = process.env.TOURNAMENT_MLB_LOCK_EVIDENCE_TOURNAMENT_ID
  process.env.TOURNAMENT_MLB_LOCK_EVIDENCE_TOURNAMENT_ID = tournamentId
  try {
    const nearFirstPitch = before(first, 3)
    const lockable = await prisma.$transaction(tx => readTournamentGameLineupLocks(tx, scope, players[0]!.rosterId, before(first, 6)))
    const locked = await prisma.$transaction(tx => readTournamentGameLineupLocks(tx, scope, players[0]!.rosterId, nearFirstPitch))
    expect(lockable).toEqual([])
    expect(locked).toContain(players[0]!.playerId)

    const roster = await prisma.roster.findFirstOrThrow({ where: { leagueId, redraftRosterId: players[0]!.rosterId } })
    const { getNormalizedLineupSections, buildPlayerDataFromSections } = await import('@/lib/roster/LineupTemplateValidation')
    const { persistRosterLineupWithEngine } = await import('@/lib/roster-lineup-engine/lineupService')
    const original = getNormalizedLineupSections(roster.playerData)
    const proposal = getNormalizedLineupSections(roster.playerData)
    const starter = proposal.starters.findIndex(player => player.position === 'C')
    const bench = proposal.bench.findIndex(player => player.position === 'C')
    expect(starter).toBeGreaterThanOrEqual(0)
    expect(bench).toBeGreaterThanOrEqual(0)
    ;[proposal.starters[starter], proposal.bench[bench]] = [proposal.bench[bench]!, proposal.starters[starter]!]
    const save = (sections: typeof original) => persistRosterLineupWithEngine({
      season: season.season, week: season.currentWeek, leagueId, rosterId: roster.id,
      actorUserId: roster.platformUserId!, source: 'user_save',
      nextPlayerData: buildPlayerDataFromSections(roster.playerData, sections),
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(before(first, 6))
      expect(await save(proposal)).toEqual({ ok: true })
      expect(await save(original)).toEqual({ ok: true })
      const lockedAt = nearFirstPitch
      vi.setSystemTime(lockedAt)
      expect(await save(proposal)).toMatchObject({ ok: false, status: 403 })
      expect(getNormalizedLineupSections((await prisma.roster.findUniqueOrThrow({ where: { id: roster.id } })).playerData)
        .starters.map(player => player.id)).toEqual(original.starters.map(player => player.id))
    } finally {
      vi.useRealTimers()
    }
    const scoringTick = (at: Date) => scoreSeasonLeaguePeriod(leagueId, period.number, at)
    expect(await scoringTick(nearFirstPitch)).toBe(false)
    expect(await scoringTick(before(first, 2))).toBe(false)
    const firstReceipts = await readTournamentGameLineups(prisma, scope)
    expect(firstReceipts.size).toBe(1)
    expect([...firstReceipts.values()][0]?.players).toHaveLength(players.length)
    expect(await scoringTick(before(second, 3))).toBe(false)
    expect((await readTournamentGameLineups(prisma, scope)).size).toBe(2)
    const moved = dateAt(period.startsAt, 26)
    await prisma.sportsGame.updateMany({ where: { sport: 'MLB', source, externalId: schedule[1]!.externalId },
      data: { startTime: moved } })
    expect((await readTournamentGameLineups(prisma, scope)).size).toBe(1)
    expect(await scoringTick(new Date(moved.getTime() + minute))).toBe(false)
    expect((await readTournamentGameLineups(prisma, scope)).size).toBe(1)
    expect(await scoringTick(new Date(period.finalizesAt))).toBe(false)
    console.log('MLB scheduler: pregame lock, late move guard, two game receipts, reschedule invalidation, no backdating.')
  } finally {
    if (oldGate === undefined) delete process.env.TOURNAMENT_MLB_LOCK_EVIDENCE_TOURNAMENT_ID
    else process.env.TOURNAMENT_MLB_LOCK_EVIDENCE_TOURNAMENT_ID = oldGate
    await prisma.sportsGame.deleteMany({ where: { sport: 'MLB', source, externalId: { in: schedule.map(game => game.externalId) } } })
    await prisma.tournamentAuditLog.deleteMany({ where: { tournamentId, action: 'season_mlb_pregame_lineup_locked',
      targetId: leagueId + ':' + period.number } })
  }
}
export async function recordFixtureMlbWeek(tournamentId: string, leagueId: string, rules: SeasonRules, period: number, cut: number, now: Date, finalStart?: number, roto = false) {
  const { season, players } = await readRoom(leagueId)
  const window = rules.calendar.periods.find(item => item.number === period)!
  const key = gameKey(tournamentId, period)
  const replay = gameKey(tournamentId, cut) + '-rain'
  const isCut = period === cut
  const isMakeup = period === cut + 2
  const slate = [{ id: key, at: dateAt(window.startsAt, 1), status: 'final', batting: single },
    ...(isCut ? [{ id: key + '-game-2', at: dateAt(window.startsAt, 5), status: 'final', batting: double },
      { id: replay, at: dateAt(window.startsAt, 8), status: 'postponed', batting: homer }] : []),
    ...(isMakeup ? [{ id: replay, at: dateAt(window.startsAt, 6), status: 'final', batting: homer }] : []),
  ]
  await prisma.playerIdentityMap.createMany({ data: players.map(player => ({
    id: player.playerId, sport: 'MLB', canonicalName: player.playerName, normalizedName: player.playerName.toLowerCase(),
    currentTeam: 'BOS', position: player.position,
  })), skipDuplicates: true })
  // Two finalists have the same batting line throughout the final. Only the first
  // finalist's opening opponent scores extra, so points against breaks the tie.
  const finalMatches = finalStart === undefined ? [] : await prisma.redraftMatchup.findMany({
    where: { seasonId: season.id, week: finalStart, isMedianMatchup: false }, orderBy: { id: 'asc' }, take: 2,
    select: { homeRosterId: true, awayRosterId: true },
  })
  const favorites = new Set(finalMatches.map(match => match.homeRosterId))
  const extraOpponent = period === finalStart ? finalMatches[0]?.awayRosterId : undefined
  if (finalStart !== undefined) expect(favorites.size).toBe(2)
  const room = await prisma.tournamentLeague.findFirstOrThrow({ where: { tournamentId, leagueId }, select: { round: { select: { roundNumber: true } } } })
  const stage = await loadSeasonStage(tournamentId, room.round.roundNumber)
  if (!stage) throw new Error('Missing stage for the MLB per-game lineup replay.')
  for (const game of slate) {
    const payload = { season: season.season, week: period, startTime: game.at, status: game.status === 'postponed' ? 'postponed' : 'scheduled',
      seasonType: 'regular', homeTeam: 'BOS', awayTeam: 'NYY', expiresAt: new Date(now.getTime() + 24 * hour) }
    const scheduled = await prisma.sportsGame.upsert({
      where: { sport_externalId_source: { sport: 'MLB', externalId: game.id, source: SCHEDULE_SOURCE } },
      create: { ...payload, sport: 'MLB', externalId: game.id, source: SCHEDULE_SOURCE },
      update: payload,
    })
    if (game.status !== 'postponed') {
      const captureTime = new Date(game.at.getTime() - 3 * 60_000)
      const clock = vi.spyOn(Date, 'now').mockReturnValue(captureTime.getTime())
      try {
        await captureTournamentGameLineups(prisma, {
          sport: 'MLB', tournamentId, leagueId, seasonId: season.id, season: season.season,
          period, manifestHash: stage.manifest.manifestHash,
          startsAt: new Date(window.startsAt), endsAt: new Date(window.endsAt),
        }, captureTime)
      } finally { clock.mockRestore() }
      await prisma.sportsGame.update({ where: { id: scheduled.id }, data: { status: game.status } })
    }
    await prisma.playerGameStat.createMany({ data: players.map(player => {
      const group = mlbTournamentStatGroup(player.slotType)
      const runs = favorites.has(player.rosterId) ? 12 : player.rosterId === extraOpponent ? 4 : 0
      const batting = runs > 0 ? { ...game.batting, stats: { ...game.batting.stats, R: runs } } : game.batting
      const box = group === 'pitching' ? (roto ? { ...pitcher, stats: { ...pitcher.stats, W: 0, S: 0, BB: 1, HLD: 0 } } : pitcher)
        : roto ? { ...batting, stats: { AB: 4, R: 0, HR: 0, RBI: 0, SB: 0, ...batting.stats } } : batting
      return { sportType: 'MLB', playerId: player.playerId, season: season.season, weekOrRound: period,
        gameId: game.id + ':' + group, providerGameId: game.id, gameDate: easternCalendarDay(game.at)!, team: 'BOS', opponent: 'NYY',
        source: SOURCE, statPayload: box, normalizedStatMap: box,
      } satisfies Prisma.PlayerGameStatCreateManyInput
    }), skipDuplicates: true })
    if (game.status === 'postponed') continue
    const proof = { sport: 'MLB', source: 'rolling_insights_live', periodId: game.id }
    const prior = await prisma.sportsStatCoverage.findFirst({ where: proof, select: { participantIds: true } })
    const verified = { kind: 'game', identitySpace: 'canonical', season: season.season, week: period,
      startTime: game.at, endTime: game.at, teams: ['BOS', 'NYY'], gameKeys: [coverageGameKey(payload, value => value)],
      participantIds: [...new Set([...(prior?.participantIds ?? []), ...players.map(player => player.playerId)])],
      firstFinalObservedAt: dateAt(game.at.toISOString(), 4), recordedAt: now,
    }
    await prisma.sportsStatCoverage.upsert({ where: { sport_source_periodId: proof }, create: { ...proof, ...verified }, update: verified })
  }
  if (isCut || isMakeup) {
    const input = { ...historicalInput(leagueId, season.season, period, rules, players, now), seasonId: season.id }
    if (isCut) {
      input.frozenTournament.minimumGames = 3
      const secondGame = slate[1]!
      const proof = { sport: 'MLB', source: 'rolling_insights_live', periodId: secondGame.id }
      await prisma.sportsStatCoverage.update({
        where: { sport_source_periodId: proof }, data: { recordedAt: dateAt(secondGame.at.toISOString(), 17) },
      })
      expect(await loadHistoricalPeriod(prisma, input)).toMatchObject({ slateFinal: false, correctionsReady: false })
      await prisma.sportsStatCoverage.update({ where: { sport_source_periodId: proof }, data: { recordedAt: now } })
    }
    const result = await loadHistoricalPeriod(prisma, input)
    expect(result.slateFinal).toBe(true)
    expect(result.missingPlayerIds).toEqual([])
    expect(result.contributions).toHaveLength(players.length * 2)
    const hitter = players.find(player => mlbTournamentStatGroup(player.slotType) === 'batting')!
    const measured = result.contributions.filter(contribution => contribution.player.playerId === hitter.playerId)
    expect(new Set(measured.map(contribution => contribution.gameId)).size).toBe(2)
    if (isCut) {
      expect(measured.map(contribution => contribution.stats.tb).sort()).toEqual([1, 2])
      expect(measured.every(contribution => contribution.stats.hr === (roto ? 0 : undefined))).toBe(true)
    } else {
      expect(measured.map(contribution => contribution.stats.tb).sort()).toEqual([1, 4])
    }
    if (isMakeup) {
      const original = await prisma.tournamentLeague.findFirstOrThrow({
        where: { tournamentId, round: { roundNumber: 1 }, leagueId: { not: null } },
      })
      const prior = await readRoom(original.leagueId!)
      const rainout = await prisma.sportsGame.findFirstOrThrow({ where: { sport: 'MLB', externalId: replay, source: SCHEDULE_SOURCE } })
      const opening = await loadHistoricalPeriod(prisma, historicalInput(
        original.leagueId!, prior.season.season, cut, rules, prior.players, now,
      ))
      expect(opening).toMatchObject({ slateFinal: true, missingPlayerIds: [] })
      expect(opening.contributions).toHaveLength(prior.players.length * 2)
      expect(opening.contributions.every(contribution => contribution.gameId !== rainout.id)).toBe(true)
    }
    const line = result.contributions.find(contribution => mlbTournamentStatGroup(contribution.player.slotType) === 'pitching')!
    expect(line.stats).toMatchObject({ so: 5, outs: 17, p_h: 2 })
    expect(line.stats.h).toBeUndefined()
  }
  expect(await scoreSeasonLeaguePeriod(leagueId, period, now)).toBe(true)
}

function historicalInput(leagueId: string, year: number, period: number, rules: SeasonRules,
  players: Awaited<ReturnType<typeof readRoom>>['players'], now: Date,
) {
  const window = rules.calendar.periods.find(item => item.number === period)!
  return { leagueId, seasonId: seasonScoringId(leagueId), sport: 'MLB', season: year, week: period,
    frozenTournament: { players, startsAt: new Date(window.startsAt), endsAt: new Date(window.endsAt), now, minimumGames: 2 } }
}

export async function verifyMlbCutCorrection(owner: string, staff: string, tournamentId: string, leagueIds: string[], cut: number, now: Date) {
  const before = (await provisionSeasonStage(tournamentId, 2, now))!
  const roomAssignments = () => prisma.tournamentLeague.findMany({
    where: { tournamentId, round: { roundNumber: 2 } }, orderBy: { slug: 'asc' },
  })
  const issued = await roomAssignments()
  expect(issued.map(room => room.currentTeamCount)).toEqual([12, 12])
  const issuedDrafts = issued.map(room => room.draftSessionId!)
  expect(await prisma.draftPick.count({ where: { sessionId: { in: issuedDrafts } } })).toBe(0)
  const beforeIds = new Set(before.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  const target = await prisma.tournamentLeagueParticipant.findFirstOrThrow({
    where: { league: { tournamentId, leagueId: { in: leagueIds } }, participantId: { notIn: [...beforeIds] } },
    include: { league: true, participant: true },
  })
  const leagueId = target.league.leagueId!
  const { season, players, seasonId } = await readRoom(leagueId)
  const match = await prisma.redraftMatchup.findFirstOrThrow({ where: { seasonId, week: cut,
    OR: [{ homeRosterId: target.redraftRosterId! }, { awayRosterId: target.redraftRosterId! }] } })
  const hitter = players.find(player => player.rosterId === target.redraftRosterId && mlbTournamentStatGroup(player.slotType) === 'batting')!
  const rules = before.manifest.config.rules!
  const argument = historicalInput(leagueId, season.season, cut, rules, players, now)
  const oldBox = await loadHistoricalPeriod(prisma, argument)
  const id = { playerId: hitter.playerId, sportType: 'MLB', gameId: gameKey(tournamentId, cut) + ':batting' }
  await prisma.playerGameStat.update({ where: { playerId_sportType_gameId: id }, data: { normalizedStatMap: homer, statPayload: homer } })
  const correctedBox = await loadHistoricalPeriod(prisma, argument)
  const rosterIds = season.rosters.map(roster => roster.id)
  const beforePoints = scoreSeasonContributions('MLB', rules, cut, rosterIds, oldBox)
  const afterPoints = scoreSeasonContributions('MLB', rules, cut, rosterIds, correctedBox)
  expect(beforePoints.get(match.homeRosterId)).toBe(match.homeScore)
  expect(beforePoints.get(match.awayRosterId!)).toBe(match.awayScore)
  expect(afterPoints.get(hitter.rosterId)! - beforePoints.get(hitter.rosterId)!).toBe(3)
  const input = { matchupId: match.id, homeScore: afterPoints.get(match.homeRosterId)!, awayScore: afterPoints.get(match.awayRosterId!)! }
  const preview = await prisma.tournamentAuditLog.findFirstOrThrow({ where: {
    tournamentId, roundNumber: 1, action: 'season_standings_report_published',
    AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'final' } }],
  }, orderBy: { createdAt: 'desc' } })
  const entering = target.participant.displayName
  await prisma.tournamentShellGrant.create({ data: { tournamentId, userId: staff, grantedByUserId: owner,
    role: 'co_commissioner', canAdvance: true } })
  const reviewedLeaving = await verifyFixtureCorrectionReview(tournamentId, owner, now, { ...input, period: cut, entering,
    resolution: 'reissue', staff })
  const leaving = before.manifest.leagues.flatMap(room => room.members).find(member => member.displayName === reviewedLeaving)!

  const after = (await loadSeasonStage(tournamentId, 2))!
  const afterIds = new Set(after.manifest.leagues.flatMap(room => room.members.map(member => member.id)))
  expect(after.id).not.toBe(before.id)
  expect(afterIds.size).toBe(24)
  expect([...afterIds].filter(id => !beforeIds.has(id))).toEqual([target.participantId])
  expect([...beforeIds].filter(id => !afterIds.has(id))).toEqual([leaving.id])
  expect(await roomAssignments()).toHaveLength(0)
  expect(await prisma.draftSession.count({ where: { id: { in: issuedDrafts }, status: 'cancelled', timerEndAt: null } })).toBe(2)
  expect(await prisma.league.count({ where: { id: { in: issued.map(room => room.leagueId!) }, lifecycleState: 'archived', locked: true } })).toBe(2)
  const provisionAt = new Date(now.getTime() + 1_000)
  await provisionSeasonStage(tournamentId, 2, provisionAt)
  const replacements = await roomAssignments()
  expect(replacements.map(room => room.currentTeamCount)).toEqual([12, 12])
  expect(replacements.map(room => room.roundId)).toEqual(issued.map(room => room.roundId))
  expect(replacements.every(room => !issuedDrafts.includes(room.draftSessionId!))).toBe(true)
  await provisionSeasonStage(tournamentId, 2, provisionAt)
  expect(await roomAssignments()).toEqual(replacements)
  const assignment = (await loadSeasonEntry(target.participant.userId, tournamentId))?.assignment
  expect(assignment).toMatchObject({ stage: 2, draftSlot: expect.any(Number) })
  expect(replacements.map(room => room.leagueId)).toContain(assignment?.leagueId)
  expect(await loadSeasonEntry(leaving.userId, tournamentId)).toMatchObject({ status: 'eliminated' })
  expect((await loadSeasonEntry(leaving.userId, tournamentId))?.assignment).toBeUndefined()
  const notices = await prisma.platformNotification.findMany({
    where: { type: 'tournament_draft_assignment_reissued', meta: { path: ['tournamentId'], equals: tournamentId } },
  })
  expect(new Set(notices.map(notice => notice.userId)).size).toBe(25)
  expect(notices).toHaveLength(25)
  expect(notices.find(notice => notice.userId === leaving.userId)?.meta).toMatchObject({ advancing: false })
  expect(notices.find(notice => notice.userId === target.participant.userId)?.meta).toMatchObject({ advancing: true })

  const report = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, roundNumber: 1,
    action: 'season_standings_report_published', data: { path: ['previousId'], equals: preview.id } } })
  const standings = report.data as unknown as SeasonReportSnapshot
  expect(standings).toMatchObject({ status: 'corrected', official: true })
  const correctedScore = afterPoints.get(hitter.rosterId)!
  expect(standings.rows.find(row => row.entrantId === target.participantId)).toMatchObject({ standing: 'Advanced', weekPoints: correctedScore })
  const messages = () => prisma.leagueChatMessage.findMany({ where: { metadata: { path: ['reportId'], equals: report.id } }, orderBy: { leagueId: 'asc' } })
  for (let attempt = 0; attempt <= cut; attempt++) {
    expect((await deliverPendingSeasonReports(provisionAt, tournamentId)).errors).toEqual([])
    if ((await messages()).length === 3) break
  }
  const delivered = await messages()
  expect(delivered.map(message => message.leagueId)).toEqual([...leagueIds].sort())
  for (const message of delivered) {
    expect(message.message).toContain('Advanced after correction · ' + entering)
    expect(message.message).toContain('Eliminated after correction · ' + leaving.displayName)
  }
  await deliverPendingSeasonReports(provisionAt, tournamentId)
  expect(await messages()).toEqual(delivered)
  await verifyFixtureCorrectedStandings(tournamentId, owner, provisionAt, report.id, entering, leaving.displayName, correctedScore)
  console.log(JSON.stringify({ scenario: 'MLB issued-room correction', retiredRooms: 2, replacementRooms: 2, managers: 24, notices: 25, weeklyUpdates: 3 }))

  return async function verifyFirstPickCutoff(at: Date) {
    const pickIds = replacements.map(room => room.draftSessionId!)
    const picks = () => prisma.draftPick.findMany({ where: { sessionId: { in: pickIds } } })
    const saved = await picks()
    expect(saved).toHaveLength(1)
    await prisma.playerGameStat.update({ where: { playerId_sportType_gameId: id }, data: { normalizedStatMap: single, statPayload: single } })
    const restoredBox = await loadHistoricalPeriod(prisma, { ...argument, frozenTournament: { ...argument.frozenTournament, now: at } })
    expect(scoreSeasonContributions('MLB', rules, cut, rosterIds, restoredBox)).toEqual(beforePoints)
    await verifyFixtureCorrectionReview(tournamentId, owner, at, {
      matchupId: match.id, homeScore: match.homeScore, awayScore: match.awayScore, period: cut,
      entering: leaving.displayName, leaving: entering, resolution: 'retain',
    })
    expect(await picks()).toEqual(saved)
    expect(await loadSeasonStage(tournamentId, 2)).toEqual(after)
    expect((await roomAssignments()).map(room => room.draftSessionId)).toEqual(pickIds)
    expect(await prisma.redraftMatchup.findUnique({ where: { id: match.id } })).toMatchObject({ homeScore: input.homeScore, awayScore: input.awayScore })
    expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_draft_assignments_retired' } })).toBe(1)
    console.log(JSON.stringify({ scenario: 'MLB first-pick cutoff', savedPicksPreserved: 1, roomsPreserved: 2, reissueRejected: true }))
  }
}

export async function verifyMlbSheetDestinations(tournamentId: string, championshipId: string, cut: number, now: Date) {
  const spreadsheetId = 'isolated-mlb-sheet'
  const currentTab = 41
  const cutTab = 42
  const correction = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, roundNumber: 1,
    action: 'season_standings_report_published', AND: [{ data: { path: ['period'], equals: cut } },
      { data: { path: ['status'], equals: 'corrected' } }],
  } })
  const target = { tournamentId, spreadsheetId }
  vi.stubEnv('TOURNAMENT_SHEETS_TARGET', JSON.stringify({ ...target, sheetId: cutTab, stage: 1, period: cut }))
  vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', JSON.stringify([{ ...target, sheetId: currentTab }]))
  vi.stubEnv('TOURNAMENT_SHEETS_SERVICE_ACCOUNT', JSON.stringify({
    client_email: 'mlb-rehearsal@example.invalid',
    private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }))
  const writes = new Map<number, (string | number | null)[][]>()
  let tokenCalls = 0
  vi.stubGlobal('fetch', async (resource: string, init?: RequestInit) => {
    if (resource === 'https://oauth2.googleapis.com/token') {
      tokenCalls++
      return Response.json({ access_token: 'isolated-rehearsal-token' })
    }
    expect(resource).toBe('https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheetId + ':batchUpdate')
    const { updateCells } = JSON.parse(String(init?.body)).requests[0]
    const values = updateCells.rows.map((row: { values: { userEnteredValue?: { stringValue?: string; numberValue?: number } }[] }) =>
      row.values.map(cell => cell.userEnteredValue?.numberValue ?? cell.userEnteredValue?.stringValue ?? null))
    expect(writes.has(updateCells.range.sheetId)).toBe(false)
    writes.set(updateCells.range.sheetId, values)
    return Response.json({ replies: [{}] })
  })
  try {
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 2, errors: [] })
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    expect(tokenCalls).toBe(1)
    const last = writes.get(currentTab)!
    expect(last).toHaveLength(13)
    expect(last[1]![0]).toBe(championshipId)
    const championship = await prisma.tournamentAuditLog.findUniqueOrThrow({ where: { id: championshipId }, select: { data: true } })
    const winner = (championship.data as { rows: Array<{ pointsAgainst: number | null }> }).rows[0]!
    // Opening rooms and draft slots are shuffled. The final opponent totals are verified against the matchup ledger.
    expect(last[1]!.slice(20, 25)).toEqual([316, winner.pointsAgainst, 0, 'Champion', 'Championship tiebreaker'])
    const earlier = writes.get(cutTab)!
    expect(earlier).toHaveLength(37)
    expect(earlier[1]![0]).toBe(correction.id)
    expect(earlier[1]!.slice(2, 3)).toEqual(['corrected'])
    const receipts = await prisma.tournamentAuditLog.findMany({ where: { tournamentId, action: 'season_report_sheet_delivered' } })
    expect(receipts.map(receipt => receipt.targetId).sort()).toEqual([championshipId, correction.id].sort())
    console.log(JSON.stringify({ scenario: 'MLB standings Sheets routing', championshipRows: 12, correctedCutRows: 36, tabUpdates: 2, duplicates: 0 }))
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
}

/** Replays an earlier-period box revision after the opening cut has already issued draft rooms. */
export async function verifyMlbRotoCutCorrection(owner: string, staff: string, tournamentId: string, leagueIds: string[], cut: number, now: Date) {
  const before = (await provisionSeasonStage(tournamentId, 2, now))!
  const oldField = new Set(before.manifest.leagues.flatMap(league => league.members.map(member => member.id)))
  const target = await prisma.tournamentLeagueParticipant.findFirstOrThrow({
    where: { league: { tournamentId, leagueId: { in: leagueIds } }, participantId: { notIn: [...oldField] } },
    include: { league: true, participant: true },
  })
  const leagueId = target.league.leagueId!
  const { players, seasonId } = await readRoom(leagueId)
  const period = cut - 1
  const match = await prisma.redraftMatchup.findFirstOrThrow({
    where: { seasonId, week: period, status: 'final', isMedianMatchup: false }, orderBy: { id: 'desc' },
  })
  const original = await prisma.tournamentAuditLog.findFirstOrThrow({
    where: { tournamentId, roundNumber: 1, action: 'season_standings_report_published',
      AND: [{ data: { path: ['period'], equals: cut } }, { data: { path: ['status'], equals: 'final' } }] },
  })
  const hitter = players.find(player => player.rosterId === target.redraftRosterId && mlbTournamentStatGroup(player.slotType) === 'batting')!
  const corrected = { group: 'batting', stats: { AB: 4, H: 1, HR: 1, R: 1, RBI: 1, SB: 0 } }
  const id = { playerId: hitter.playerId, sportType: 'MLB', gameId: gameKey(tournamentId, period) + ':batting' }
  const updateBox = (box: typeof corrected) => prisma.playerGameStat.update({
    where: { playerId_sportType_gameId: id }, data: { normalizedStatMap: box, statPayload: box },
  })
  await updateBox(corrected)
  await prisma.tournamentShellGrant.create({ data: { tournamentId, userId: staff, grantedByUserId: owner, role: 'co_commissioner', canAdvance: true } })
  const entering = target.participant.displayName
  let previewIn: string[] = [], previewOut: string[] = []
  await verifyFixtureCorrectionReview(tournamentId, owner, now, {
    matchupId: match.id, period, entering, resolution: 'reissue', staff, roto: true,
    onMovement: (entered, exited) => { previewIn = entered; previewOut = exited },
    staleCorrection: async () => {
      await updateBox({ ...corrected, stats: { ...corrected.stats, RBI: 2 } })
      return () => updateBox(corrected)
    },
  })
  const field = (await loadSeasonStage(tournamentId, 2))!
  expect(field.id).not.toBe(before.id)
  const qualifiers = field.manifest.leagues.flatMap(league => league.members)
  expect(qualifiers).toHaveLength(24)
  const qualifiedNow = new Set(qualifiers.map(member => member.id))
  const advanced = qualifiers.filter(member => !oldField.has(member.id)).map(member => member.displayName).sort()
  const eliminated = before.manifest.leagues.flatMap(league => league.members)
    .filter(member => !qualifiedNow.has(member.id)).map(member => member.displayName).sort()
  expect(advanced).toContain(entering)
  expect(advanced).toEqual([...previewIn].sort())
  expect(eliminated).toEqual([...previewOut].sort())
  expect(eliminated).toHaveLength(advanced.length)
  const leaving = eliminated[0]!

  const report = await prisma.tournamentAuditLog.findFirstOrThrow({
    where: { tournamentId, roundNumber: 1, action: 'season_standings_report_published', data: { path: ['previousId'], equals: original.id } },
  })
  const standings = report.data as unknown as SeasonReportSnapshot
  expect(standings).toMatchObject({ status: 'corrected', official: true, scoringMode: 'mlb_roto', period: cut })
  expect(standings.rows).toHaveLength(36)
  const manager = standings.rows.find(row => row.manager === entering)!
  expect(manager).toMatchObject({ standing: 'Advanced', weekPoints: expect.any(Number), pointsFor: expect.any(Number) })
  expect(manager.weekPoints).toBe(manager.pointsFor)
  const roster = await prisma.redraftRoster.findUniqueOrThrow({ where: { id: hitter.rosterId } })
  expect(roster.pointsFor).toBe(manager.pointsFor)

  const messages = () => prisma.leagueChatMessage.findMany({
    where: { metadata: { path: ['reportId'], equals: report.id } }, orderBy: { leagueId: 'asc' },
  })
  for (let attempt = 0; attempt <= cut + 1; attempt++) {
    expect((await deliverPendingSeasonReports(new Date(now.getTime() + 2_000), tournamentId)).errors).toEqual([])
    if ((await messages()).length === 3) break
  }
  const delivered = await messages()
  expect(delivered.map(message => message.leagueId)).toEqual([...leagueIds].sort())
  for (const message of delivered) {
    const changes = message.message.split('\n')
    expect(changes.find(line => line.startsWith('Advanced after correction'))?.split(' · ').slice(1).sort()).toEqual(advanced)
    expect(changes.find(line => line.startsWith('Eliminated after correction'))?.split(' · ').slice(1).sort()).toEqual(eliminated)
  }
  expect(delivered.find(message => message.leagueId === leagueId)?.message).toContain(entering + ' ' + manager.pointsFor)
  await verifyFixtureCorrectedStandings(tournamentId, owner, now, report.id, entering, leaving, manager.pointsFor!, true)

  const targetSheet = { tournamentId, spreadsheetId: 'isolated-mlb-roto', sheetId: 42, stage: 1, period: cut }
  vi.stubEnv('TOURNAMENT_SHEETS_TARGET', JSON.stringify(targetSheet))
  vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', '')
  vi.stubEnv('TOURNAMENT_SHEETS_SERVICE_ACCOUNT', JSON.stringify({
    client_email: 'mlb-roto-rehearsal@example.invalid',
    private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }))
  let requestBody = ''
  vi.stubGlobal('fetch', async (resource: string, init?: RequestInit) => {
    if (resource === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'isolated-roto-token' })
    expect(resource).toBe('https://sheets.googleapis.com/v4/spreadsheets/isolated-mlb-roto:batchUpdate')
    expect(requestBody).toBe('')
    requestBody = String(init?.body)
    return Response.json({ replies: [{}] })
  })
  try {
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: [] })
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    const { updateCells } = JSON.parse(requestBody).requests[0]
    const values = updateCells.rows.map((row: { values: { userEnteredValue?: { stringValue?: string; numberValue?: number } }[] }) =>
      row.values.map(cell => cell.userEnteredValue?.numberValue ?? cell.userEnteredValue?.stringValue ?? null))
    expect(values).toHaveLength(37)
    expect(values[0][20]).toBe('Round roto points')
    expect(values.slice(1).map((row: (string | number | null)[]) => [row[0], row[10], row[20], row[23]])).toEqual(
      standings.rows.map(row => [report.id, row.manager, row.pointsFor, row.standing]),
    )
    const output = process.env.TOURNAMENT_LOCAL_ROTO_SHEETS_CAPTURE
    if (output) await writeFile(output, JSON.stringify({ request: JSON.parse(requestBody), values, entering, leaving, period, cut,
      reportId: report.id, tournamentId, points: manager.pointsFor, advanced, eliminated }), 'utf8')
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
  console.log(JSON.stringify({ scenario: 'MLB roto correction', period, cut, entering, leaving, advanced: advanced.length, eliminated: eliminated.length, points: manager.pointsFor, weeklyUpdates: 3, sheetRows: 36 }))
}
