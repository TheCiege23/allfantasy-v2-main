// @vitest-environment node
/**
 * Run with TOURNAMENT_LOCAL_REHEARSAL=1 and a disposable Postgres database initialized from prisma/schema.prisma.
 * Set DATABASE_URL, DIRECT_URL and COMMISH_APP_URL to localUrl below, and COMMISH_TENANT_ID to tenantId.
 * Set TOURNAMENT_NFL_WEEK5_REPLAY_DIR for the 36-manager historical correction replay.
 * Set TOURNAMENT_LOCAL_REHEARSAL_PARTICIPANTS to 12 or 24 for a small NFL field.
 * Set TOURNAMENT_LOCAL_REHEARSAL_FULL_FIELD=1 for the separate synthetic 240-manager field.
 * Set TOURNAMENT_LOCAL_REHEARSAL_SPORT to NBA, MLB, NHL, NCAAB, NCAAF, or SOCCER for another 12-manager-room field.
 * Set TOURNAMENT_LOCAL_REHEARSAL_SEED_DRAFT_PICKS=1 to load draft picks for a scoring rehearsal.
 * For NCAAF, TOURNAMENT_LOCAL_REISSUE_DRAFT_MODE selects auction, offline, or auto and stops after the first-pick cutoff.
 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { submitPick } from '@/lib/live-draft-engine/PickSubmissionService'
import { fillAutoDraftBoard } from '@/lib/live-draft-engine/autoDraftFill'
import { getAuctionStateFromSession, nominatePlayer, placeBid, resolveAuctionWin } from '@/lib/live-draft-engine/auction/AuctionEngine'
import { prisma } from '@/lib/prisma'
import { buildSeasonBlueprint, defaultKbiSeasonBlueprint } from '@/lib/tournament/seasonBlueprint'
import { loadSeasonBlueprint, saveSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { confirmSeasonOffseason, loadSeasonOffseason } from '@/lib/tournament/seasonOffseason'
import { seasonContractHash } from '@/lib/tournament/seasonCalendarVerification'
import { completeSeasonDraft } from '@/lib/tournament/seasonDraftCompletion'
import { handoffCompletedSeasonDraft, seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { assessSeasonDraftCompletion } from '@/lib/tournament/seasonDraftReview'
import { provisionNextSeasonLeague } from '@/lib/tournament/seasonNativeProvisioning'
import { freezeSeasonOpeningField, joinSeasonTournament, loadSeasonRegistration, openSeasonRegistration } from '@/lib/tournament/seasonRegistration'
import { deliverPendingSeasonReports, deliverSeasonReport } from '@/lib/tournament/seasonReportChat'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { activateSeasonStage, advanceSeasonStage, loadSeasonStage, provisionSeasonStage } from '@/lib/tournament/seasonRounds'
import { assessSeasonRules, defaultSeasonRules, resolveSeasonDraftWindow } from '@/lib/tournament/seasonRules'
import { persistSeasonLiveScore } from '@/lib/tournament/seasonScoreLedger'
import { scoreSeasonLeaguePeriod } from '@/lib/tournament/seasonScoring'
import { runSeasonTournament } from '@/lib/tournament/seasonTournamentAutomation'
import { prepareFixtureNhlWeek, recordFixtureNhlWeek, verifyNhlCutCorrection } from './fixtures/tournament-nhl-slate-replay'
import { recordFixtureNcaabWeek } from './fixtures/tournament-ncaab-slate-replay'
import { recordFixtureNcaafWeek, verifyNcaafCutCorrection } from './fixtures/tournament-ncaaf-slate-replay'
import { fixtureSoccerCalendar, prepareFixtureSoccerSchedule, recordFixtureSoccerWeek } from './fixtures/tournament-soccer-slate-replay'
import { loadHistoricalPeriod } from '@/lib/tournament/seasonProviderScores'
import { hydrateRedraftLineupLocks } from '@/lib/redraft/lineupLock'
import { assignSeasonRoomStaff, loadSeasonRoomOperations } from '@/lib/tournament/seasonRoomOperations'
import { nextFixtureMlbYear, recordFixtureMlbWeek, verifyMlbSheetDestinations, verifyMlbCutCorrection, verifyMlbRotoCutCorrection, verifyMlbOpeningLineupReceipts, verifyMlbAutomaticLineups } from './fixtures/tournament-mlb-slate-replay'
import { loadWeek5Replay, verifyWeek5CutCorrection } from './fixtures/tournament-nfl-week5-replay'
import { startScheduledFixtureDrafts } from './fixtures/tournament-nfl-full-field'
import { verifyFixtureChampionReport, fixtureCommissionerAlerts, verifyDraftDeadlineAlert, verifyDraftStartAlert, verifyFixtureInvite, verifyFixtureRoomTable, verifyLateFixtureCorrection, verifyMissingFixtureScore, verifyOtherSportFormatPlans, verifyOverdueDraftRooms } from './fixtures/tournament-nfl-hub-replay'

const localPort = Number(process.env.TOURNAMENT_LOCAL_REHEARSAL_PORT ?? 54936)
const localUrl = 'postgresql://af_tournament_rehearsal@127.0.0.1:' + localPort + '/tournament_rehearsal?schema=public'
const tenantId = 'tournament-rehearsal'
const hour = 60 * 60 * 1000
const requestedSport = process.env.TOURNAMENT_LOCAL_REHEARSAL_SPORT
const sport = requestedSport === 'NBA' || requestedSport === 'MLB' || requestedSport === 'NHL' || requestedSport === 'NCAAB' || requestedSport === 'NCAAF' || requestedSport === 'SOCCER' ? requestedSport : 'NFL'
const positions = sport === 'MLB'
  ? ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'DH', 'SP', 'RP', 'P', 'C', 'SS', 'OF', 'RP', 'SP']
  : (sport === 'NBA' || sport === 'NCAAB') ? ['PG', 'SG', 'SF', 'PF', 'C', 'PG', 'SF', 'C', 'PG', 'SG', 'SF', 'C']
  : sport === 'NHL' ? ['C', 'C', 'LW', 'LW', 'RW', 'RW', 'D', 'D', 'D', 'D', 'C', 'G', 'G', 'LW', 'RW', 'D', 'G']
  : sport === 'SOCCER' ? ['GK', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD', 'GK', 'DEF', 'MID', 'FWD']
  : sport === 'NCAAF' ? ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR', 'WR', 'K']
  : ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB', 'K', 'DST', 'QB', 'RB', 'WR', 'TE', 'RB', 'WR']
const rehearsal = process.env.TOURNAMENT_LOCAL_REHEARSAL === '1' ? describe : describe.skip
const requestedReissueMode = process.env.TOURNAMENT_LOCAL_REISSUE_DRAFT_MODE
const reissueMode = sport === 'NCAAF' && (requestedReissueMode === 'auction' ||
  requestedReissueMode === 'offline' || requestedReissueMode === 'auto') ? requestedReissueMode : null

const mlbRotoReplay = sport === 'MLB' && process.env.TOURNAMENT_LOCAL_REHEARSAL_MLB_ROTO === '1'

function makeConfig(participants: number, epoch = Date.now() + 24 * 21 * hour) {

  const aligned = new Date(epoch)
  if (sport === 'NHL' || sport === 'NCAAB' || sport === 'NCAAF' || sport === 'SOCCER') aligned.setUTCHours(16, 0, 0, 0)
  const at = (hours: number) => new Date(aligned.getTime() + hours * hour).toISOString()
  const config = defaultKbiSeasonBlueprint(participants, sport)
  if (mlbRotoReplay) Object.assign(config, { mlbRoto: 'mlb_6x6_roto', firstCutWeek: 2, secondCutWeek: 4, finalWeek: 6 })
  const rules = defaultSeasonRules(sport, config.scoring)
  rules.calendar = {
    timezone: 'America/New_York', seasonLabel: 'Synthetic local rehearsal',
    sourceUrl: 'https://example.invalid/' + sport.toLowerCase() + '-rehearsal', scheduleReviewed: true,
    regularSeasonStartsAt: at(0), regularSeasonEndsAt: at(config.finalWeek * 168),
    periods: Array.from({ length: config.finalWeek }, (_, index) => ({
      number: index + 1, startsAt: at(index * 168), endsAt: at(index * 168 + 120), finalizesAt: at(index * 168 + 144),
    })),
    drafts: [
      { stage: 1, startsAt: at(-72), completeBy: at(-36) },
      { stage: 2, startsAt: at(config.firstCutWeek * 168 + 12), completeBy: at(config.firstCutWeek * 168 + 36) },
      { stage: 3, startsAt: at(config.secondCutWeek * 168 + 12), completeBy: at(config.secondCutWeek * 168 + 36) },
    ],
    draftOverrides: participants === 240 ? [
      { stage: 1, scope: 'league', target: 'stage-1-league-1', startsAt: at(-72), completeBy: at(-60) },
    ] : [],
  }
  return { ...config, name: sport + ' Local Rehearsal' + (reissueMode ? ' · ' + reissueMode : ''), draftType: reissueMode ?? config.draftType, rules }
}

type Field = NonNullable<Awaited<ReturnType<typeof loadSeasonStage>>>

async function fixtureDraft(leagueId: string, field: Field) {
  const binding = await prisma.tournamentLeague.findUniqueOrThrow({ where: { leagueId } })
  const pool = field.manifest.leagues.find(room => room.key === binding.slug)!
  const stage = field.manifest.stage ?? 1
  const window = resolveSeasonDraftWindow(field.manifest.config.rules!.calendar, stage, pool)!
  const startsAt = new Date(window.startsAt)
  const pickedAt = new Date(startsAt.getTime() + hour)
  const session = await prisma.draftSession.findUniqueOrThrow({ where: { id: binding.draftSessionId! } })
  const slotOrder = session.slotOrder as { slot: number; rosterId: string }[]
  const players = positions.flatMap((position, index) => slotOrder.map(order => ({
    playerId: (sport === 'MLB' || sport === 'NHL' || sport === 'NCAAB' || sport === 'NCAAF' || sport === 'SOCCER' ? 'fixture-' + leagueId.slice(0, 16) : 'fixture-player') + '-' + index + '-' + order.slot,
    playerName: 'Fixture ' + position + ' ' + index + ' ' + order.slot,
    position, team: sport === 'NFL' ? 'BUF' : sport === 'SOCCER' ? ['AVL', 'ARS'][index % 2]! : sport === 'NCAAF' ? ['Vanderbilt', 'Auburn'][index % 2]! : sport === 'NCAAB' ? 'MICH' : sport === 'NHL' && (position === 'LW' || position === 'RW') ? 'TOR' : 'BOS',
  })))
  const picks = players.map((player, index) => {
    const round = Math.floor(index / pool.slots) + 1
    const slot = index % pool.slots + 1
    const overall = (round - 1) * pool.slots + (session.draftType === 'snake' && round % 2 === 0 ? pool.slots + 1 - slot : slot)
    return { ...player, sessionId: session.id, rosterId: slotOrder[slot - 1]!.rosterId, overall, slot, round, pickedAt }
  })
  return { pool, stage, window, startsAt, pickedAt, session, players, picks }
}

async function prepareFixtureDraft(tournamentId: string, leagueId: string, field: Field) {
  const { pool, stage, window, session, players } = await fixtureDraft(leagueId, field)
  await prisma.$transaction(async tx => {
    await tx.tournamentAuditLog.create({ data: { tournamentId, actorType: 'system', action: 'season_draft_pool_checked',
      targetType: 'league', targetId: leagueId,
      data: { version: 1, manifestHash: field.manifest.manifestHash, ready: true, expiresAt: window.completeBy, players, source: 'synthetic-local-rehearsal' },
    } })
    if (stage !== 1) return
    await tx.tournamentAuditLog.create({ data: { tournamentId, actorType: 'system', action: 'season_opening_draft_released',
      targetType: 'league', targetId: leagueId, data: { version: 1, manifestHash: field.manifest.manifestHash,
        freezeId: field.id, publicationId: field.manifest.publicationId, draftId: session.id, key: pool.key, leagueId, seasonLaunchReady: false },
    } })
    await tx.league.update({ where: { id: leagueId }, data: { lifecycleState: 'pre_draft' } })
    await tx.tournamentLeague.update({ where: { leagueId }, data: { status: 'season_draft_ready' } })
    await tx.draftSession.update({ where: { id: session.id }, data: { status: 'pre_draft' } })
  })
}

async function completeFixtureDraft(leagueId: string, field: Field) {
  const { pickedAt, picks, startsAt, session } = await fixtureDraft(leagueId, field)
  if (!reissueMode && sport !== 'NFL' && process.env.TOURNAMENT_LOCAL_REHEARSAL_SEED_DRAFT_PICKS !== '1') {
    const saved = await prisma.draftPick.findMany({ where: { sessionId: session.id }, select: { overall: true, pickedAt: true } })
    const savedSlots = new Set(saved.map(pick => pick.overall))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Math.max(startsAt.getTime(), ...saved.map(pick => pick.pickedAt?.getTime() ?? 0)) + 1000))
    try {
      for (const pick of picks.filter(pick => !savedSlots.has(pick.overall)).sort((a, b) => a.overall - b.overall)) {
        expect(await submitPick({
          leagueId, rosterId: pick.rosterId, playerId: pick.playerId, playerName: pick.playerName,
          position: pick.position, team: pick.team, source: 'user', expectedOverall: pick.overall,
        })).toMatchObject({ success: true })
      }
      expect(await assessSeasonDraftCompletion(leagueId)).toMatchObject({ state: 'completed', filledPicks: picks.length })
    } finally {
      vi.useRealTimers()
    }
  } else {
    if (reissueMode === 'auction') {
      const budget = field.manifest.config.rules!.draftPolicy!.auctionBudget!
      const slotOrder = session.slotOrder as Array<{ rosterId: string }>
      await prisma.$transaction([
        prisma.draftPick.createMany({ data: picks.map(pick => ({ ...pick, amount: 1 })), skipDuplicates: true }),
        prisma.draftSession.update({ where: { id: session.id }, data: {
          auctionBudgets: Object.fromEntries(slotOrder.map(slot => [slot.rosterId, budget - session.rounds])),
          auctionState: { nominationOrderIndex: 0, currentNomination: null, currentBid: 0,
            currentBidderRosterId: null, bidTimerEndAt: null, minNextBid: 1 },
        } }),
      ])
    } else {
      await prisma.draftPick.createMany({ data: picks, skipDuplicates: true })
    }
    expect(await assessSeasonDraftCompletion(leagueId)).toMatchObject({ state: 'checkpoint_pending', filledPicks: picks.length })
  }
  expect(await completeSeasonDraft(leagueId, pickedAt)).toBe(true)
  expect(await handoffCompletedSeasonDraft(leagueId, pickedAt)).toBe(true)
  expect(await prisma.redraftRoster.count({ where: { leagueId, seasonId: seasonScoringId(leagueId) } })).toBe(12)
}

async function expectWeeklyNflStatsStayProvisional(tournamentId: string, leagueId: string, period: number, startsAt: Date, finalizesAt: Date) {
  const seasonId = seasonScoringId(leagueId)
  const season = await prisma.redraftSeason.findUniqueOrThrow({ where: { id: seasonId }, include: { league: { select: { settings: true } } } })
  const starter = await prisma.redraftRosterPlayer.findFirstOrThrow({
    where: { roster: { seasonId }, position: 'QB', slotType: 'QB' },
  })
  const slateGame = {
    sport: 'NFL', externalId: 'fixture-weekly-stats-' + tournamentId, source: 'synthetic-local-rehearsal',
    homeTeam: 'BUF', awayTeam: 'NE', season: season.season, week: period, seasonType: 'regular',
    startTime: new Date(startsAt.getTime() + hour), status: 'final', expiresAt: finalizesAt,
  }
  await prisma.sportsGame.create({ data: slateGame })
  // Give this lock check its own slate rather than reusing games saved by earlier rehearsals.
  const lockSeason = 10_000 + Math.floor(Math.random() * 1_000_000)
  const stamp = (now: Date) => hydrateRedraftLineupLocks(prisma, {
    sport: 'NFL', season: lockSeason, week: period, rosterId: starter.rosterId,
    players: [{ playerId: starter.playerId, team: 'BUF', isLocked: false }, { playerId: 'fixture-later-kickoff', team: 'KC', isLocked: false }],
    leagueSettings: season.league.settings, now,
  })
  const laterKickoff = new Date(slateGame.startTime.getTime() + hour)
  await prisma.sportsGame.createMany({ data: [
    { ...slateGame, season: lockSeason, externalId: slateGame.externalId + '-lock-early' },
    { ...slateGame, season: lockSeason, externalId: slateGame.externalId + '-lock-late', homeTeam: 'KC', awayTeam: 'LAC', startTime: laterKickoff },
  ] })
  expect((await stamp(new Date(slateGame.startTime.getTime() - 1))).players.map(row => row.isLocked)).toEqual([false, false])
  expect((await stamp(slateGame.startTime)).players.map(row => row.isLocked)).toEqual([true, false])
  expect((await stamp(laterKickoff)).players.map(row => row.isLocked)).toEqual([true, true])
  console.log('NFL lineup locks: each player locks at their own game time in the staged schedule.')
  const weeklyKey = { playerId: starter.playerId, sport: 'NFL', season: season.season, week: period }
  await prisma.playerWeeklyScore.upsert({
    where: { playerId_week_season_sport: weeklyKey },
    create: { ...weeklyKey, stats: { pass_yds: 250, pass_td: 2 }, isFinalized: true },
    update: { stats: { pass_yds: 250, pass_td: 2 }, isFinalized: true },
  })

  expect(await runSeasonTournament(tournamentId, finalizesAt)).toMatchObject({ processed: participants / 12, advanced: false, errors: [] })
  const matches = await prisma.redraftMatchup.findMany({ where: { seasonId, week: period } })
  expect(matches).toHaveLength(6)
  expect(matches.every(match => match.status === 'active')).toBe(true)
  expect(matches.some(match => match.homeScore > 0 || match.awayScore > 0)).toBe(true)
  expect(matches[0]!.lineupSnapshots).toMatchObject({
    seasonTournament: { final: false, missingPlayerIds: expect.arrayContaining([expect.any(String)]) },
  })

  // A weekly reader claiming complete coverage still cannot issue an official receipt.
  expect(await scoreSeasonLeaguePeriod(leagueId, period, finalizesAt, {
    readStats: async (db, args) => ({
      ...await loadHistoricalPeriod(db, args), slateFinal: true, correctionsReady: true, missingPlayerIds: [],
    }),
  })).toBe(false)
  const settled = await prisma.redraftMatchup.count({ where: { seasonId, week: period, status: 'final' } })
  expect(settled).toBe(0)
  expect(await prisma.redraftSeason.findUnique({ where: { id: seasonId } })).toMatchObject({ currentWeek: period })
  expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_week_finalized_live' } })).toBe(0)
}

async function recordFixtureWeek(
  tournamentId: string, leagueId: string, field: Field, period: number, now: Date,
  matchScores = (index: number) => ({ homeScore: 110 + index, awayScore: 90 + index }),
) {
  if (sport === 'MLB') {
    const config = field.manifest.config
    return recordFixtureMlbWeek(tournamentId, leagueId, config.rules!, period, config.firstCutWeek, now, field.manifest.stage === 3 ? config.secondCutWeek + 2 : undefined, Boolean(config.mlbRoto))
  }
  if (sport === 'NHL') {
    const config = field.manifest.config
    return recordFixtureNhlWeek(tournamentId, leagueId, config.rules!, period, now,
      (field.manifest.stage ?? 1) === 1 && period === config.firstCutWeek)
  }
  if (sport === 'SOCCER') return recordFixtureSoccerWeek(tournamentId, leagueId, field.manifest.config.rules!, period, now)
  if (sport === 'NCAAF') return recordFixtureNcaafWeek(tournamentId, leagueId, field.manifest.config.rules!, period, now)
  if (sport === 'NCAAB') return recordFixtureNcaabWeek(tournamentId, leagueId, field.manifest.config.rules!, period, now)
  if (sport === 'NBA') {
    expect(await scoreSeasonLeaguePeriod(leagueId, period, now, {
      readStats: async (_db, { frozenTournament: slate }) => {
        const players = [...slate.players].sort((a, b) => a.id.localeCompare(b.id))
        return {
          contributions: players.map((player, index) => ({
            player, stats: { pts: 10 + index % 26, reb: 2 + index % 5, ast: index % 9 },
            gameId: 'fixture-nba-' + period, gameStartsAt: slate.startsAt.getTime() + hour,
          })),
          eligible: players, missingPlayerIds: [], slateFinal: true, correctionsReady: true, end: slate.endsAt,
        }
      },
    })).toBe(true)
    return
  }
  const matches = await prisma.redraftMatchup.findMany({
    where: { seasonId: seasonScoringId(leagueId), week: period }, orderBy: { id: 'asc' },
  })
  expect(matches).toHaveLength(6)
  await prisma.$transaction(async tx => {
    const outcomes = matches.map((match, index) => ({ match, ...matchScores(index) }))
    const score = await persistSeasonLiveScore(tx, {
      tournamentId, leagueId, stage: field.manifest.stage ?? 1, period, now,
      manifestHash: field.manifest.manifestHash,
      proof: { source: 'verified_provider', evidenceHash: seasonContractHash(['synthetic-local-rehearsal', leagueId, period]) },
      scores: outcomes.flatMap(({ match, homeScore, awayScore }) => [
        { rosterId: match.homeRosterId, points: homeScore }, { rosterId: match.awayRosterId!, points: awayScore },
      ]),
    })
    const saved = new Map(score.scores.map(row => [row.rosterId, row.points]))
    for (const { match } of outcomes) {
      await tx.redraftMatchup.update({ where: { id: match.id }, data: {
        homeScore: saved.get(match.homeRosterId)!, awayScore: saved.get(match.awayRosterId!)!, status: 'final',
        lineupSnapshots: { seasonTournament: { manifestHash: field.manifest.manifestHash, week: period, final: true,
          revision: score.revision, officialScoreId: score.id } },
      } })
    }
    await tx.redraftSeason.update({ where: { id: seasonScoringId(leagueId) }, data: { currentWeek: period + 1 } })
  })
}

const fullField = sport === 'NFL' && process.env.TOURNAMENT_LOCAL_REHEARSAL_FULL_FIELD === '1'
const requestedSize = Number(process.env.TOURNAMENT_LOCAL_REHEARSAL_PARTICIPANTS)
const smallField = sport === 'NFL' && !fullField && (requestedSize === 12 || requestedSize === 24)
const participants = fullField ? 240 : smallField ? requestedSize : 36

rehearsal(participants + '-manager ' + sport + ' Tournament on isolated Postgres', () => {
  const scenario = reissueMode ? 'reissues ' + reissueMode + ' draft assignments until the first pick'
    : mlbRotoReplay ? 'applies an MLB roto correction through the Hub and republishes the cut'
      : 'registers the field, starts drafts, advances twice and publishes the points champion'
  it(scenario, async () => {
    for (const key of ['DATABASE_URL', 'DIRECT_URL', 'COMMISH_APP_URL']) {
      const url = new URL(process.env[key] ?? 'postgresql://unconfigured')
      url.searchParams.delete('connection_limit')
      url.searchParams.delete('pool_timeout')
      expect(url.href === localUrl, key + ' must target the disposable rehearsal database').toBe(true)
    }
    expect(process.env.COMMISH_TENANT_ID).toBe(tenantId)
    const [identity] = await prisma.$queryRaw<{ database: string; port: number }[]>`SELECT current_database() AS database, inet_server_port() AS port`
    expect(identity).toEqual({ database: 'tournament_rehearsal', port: localPort })

    const run = randomUUID().slice(0, 8)
    const owner = 'fixture-' + run + '-owner'
    const entrants = Array.from({ length: participants }, (_, index) => 'fixture-' + run + '-' + (index + 1))
    await prisma.tenant.upsert({ where: { id: tenantId }, update: {},
      create: { id: tenantId, slug: tenantId, name: 'Synthetic Tournament Rehearsal' } })
    const avatarFor = (id: string) => 'https://example.invalid/avatars/' + id + '.png'
    await prisma.appUser.createMany({ data: [owner, ...entrants].map(id => ({
      id, email: id + '@example.invalid', username: id, displayName: id, avatarUrl: avatarFor(id),
    })) })
    const slateDirectory = fullField || smallField || sport !== 'NFL' ? undefined : process.env.TOURNAMENT_NFL_WEEK5_REPLAY_DIR
    const week5Replay = slateDirectory ? loadWeek5Replay(slateDirectory) : null
    let epoch: number | undefined
    if (sport === 'MLB') epoch = Date.UTC(await nextFixtureMlbYear(), 2, 25, 16)
    if (sport === 'NCAAF' || sport === 'NCAAB' || sport === 'NHL' || sport === 'SOCCER') {
      // Schedule evidence is sport- and season-wide. A fresh tournament ID alone still reads
      // games and cached fixtures left by an earlier replay on the same dates.
      const [games, leagues] = await Promise.all([
        prisma.sportsGame.aggregate({ where: { sport }, _max: { season: true } }),
        prisma.league.aggregate({ where: { sport, leagueVariant: 'season_tournament' }, _max: { season: true } }),
      ])
      const year = Math.max(games._max.season ?? 0, leagues._max.season ?? 0, new Date().getUTCFullYear()) + 1
      const firstMonth = { NCAAF: 7, NCAAB: 10, NHL: 9, SOCCER: 7 }[sport]
      epoch = Date.UTC(year, firstMonth, 15, 16)
    }
    const config = makeConfig(participants, epoch)
    const plan = buildSeasonBlueprint(config)
    expect(plan.stages.map(stage => stage.participants)).toEqual(fullField ? [240, 120, 12] : smallField ? [participants, participants, 12] : [36, 24, 12])
    expect(assessSeasonRules(plan.config)).toEqual({ ready: true, blockers: [] })
    const tournamentId = await saveSeasonBlueprint(owner, plan.config)
    if (sport === 'NHL') vi.stubEnv('TOURNAMENT_NHL_LOCK_EVIDENCE_TOURNAMENT_ID', tournamentId)
    if (sport === 'SOCCER') await prepareFixtureSoccerSchedule(tournamentId, config.rules)
    const hash = seasonContractHash({ config: plan.config, source: 'synthetic-local-rehearsal' })
    const publication = await prisma.$transaction(async tx => {
      await tx.tournamentShell.update({ where: { id: tournamentId }, data: { status: 'rules_published' } })
      return tx.tournamentAuditLog.create({ data: {
        tournamentId, action: 'season_rules_published', actorType: 'commissioner', actorId: owner,
        targetType: 'tournament', targetId: tournamentId,
        data: { version: 1, config: plan.config, hash,
          calendar: { digest: 'synthetic-local-rehearsal', checkedAt: new Date().toISOString(), regularGames: 0,
            pendingGames: 0, excludedGames: [],
            ...(sport === 'SOCCER' ? {
              periods: config.rules.calendar.periods.map(period => ({ number: period.number, games: period.number === 1 ? 3 : 2 })),
              assignments: fixtureSoccerCalendar(tournamentId, config.rules).assignments,
            } : {}),
            ...((sport === 'NHL' || sport === 'NCAAB' || sport === 'NCAAF') ? { periods: config.rules.calendar.periods.map(period => ({ number: period.number, games: 2 })) } : {}),
          }, sourceRevision: 'synthetic-local-rehearsal' },
      } })
    })
    const invite = await openSeasonRegistration(owner, tournamentId, publication.id, new Date(Date.now() + 24 * hour).toISOString(), 0)
    const token = new URL(invite.invitePath, 'https://example.invalid').searchParams.get('invite')!
    const syntheticSeats = fullField ? entrants : entrants.slice(1)
    if (!fullField) await verifyFixtureInvite(tournamentId, entrants[0]!, token, publication.id, hash)
    for (const entrant of syntheticSeats) {
      expect((await joinSeasonTournament(entrant, tournamentId, token, publication.id, hash)).status).toBe('registered')
    }
    if (!fullField && !mlbRotoReplay) await verifyOtherSportFormatPlans(owner, entrants[0]!)
    expect(await loadSeasonRegistration(owner, tournamentId)).toMatchObject({ capacity: participants, registered: participants, fullField: true })
    const { freezeId } = await freezeSeasonOpeningField(owner, tournamentId, publication.id)
    for (let index = 0; index < plan.stages[0]!.leagueCount; index++) {
      expect((await provisionNextSeasonLeague(owner, tournamentId, freezeId)).created).toBe(true)
    }
    expect(await provisionNextSeasonLeague(owner, tournamentId, freezeId)).toMatchObject({ created: false, complete: true })
    await assignSeasonRoomStaff(tournamentId, owner, 'stage-1-league-1', entrants[0]!)
    expect((await loadSeasonRoomOperations(tournamentId, entrants[0]!))?.rooms).toHaveLength(1)

    let firstOpeningRoom = ''
    let verifyMlbFirstPick: Awaited<ReturnType<typeof verifyMlbCutCorrection>> | undefined
    let ncaafReissue: Awaited<ReturnType<typeof verifyNcaafCutCorrection>> | undefined
    for (const stage of plan.stages) {
      const draftWindow = config.rules.calendar.drafts[stage.number - 1]!
      const field = await provisionSeasonStage(tournamentId, stage.number, new Date(draftWindow.startsAt))
      expect(field?.manifest.leagues.map(room => room.members.length)).toEqual(Array(stage.leagueCount).fill(12))
      if (fullField) {
        const divisions = field!.manifest.leagues.flatMap(room => room.members.map(member => member.division ?? room.division))
        expect(divisions.filter(division => division === 'Black')).toHaveLength(stage.participants / 2)
        expect(divisions.filter(division => division === 'Gold')).toHaveLength(stage.participants / 2)
      }
      if (stage.number > 1) {
        const stageSeeds = field!.manifest.leagues.flatMap(room => room.members.map(member => member.previousSeed))
        expect([...stageSeeds].sort((a, b) => a! - b!)).toEqual(Array.from({ length: stage.leagueCount * 12 }, (_, index) => index + 1))
        for (const room of field!.manifest.leagues) {
          const roomSeeds = room.members.map(member => member.previousSeed)
          expect(roomSeeds).toEqual([...roomSeeds].sort((a, b) => a! - b!))
        }
      }
      const bindings = await prisma.tournamentLeague.findMany({
        where: { tournamentId, round: { roundNumber: stage.number } }, orderBy: { slug: 'asc' },
      })
      expect(bindings).toHaveLength(stage.leagueCount)
      for (const binding of bindings) await prepareFixtureDraft(tournamentId, binding.leagueId!, field!)
      const draftStartsAt = stage.number === 2 && ncaafReissue ? ncaafReissue.provisionAt : new Date(draftWindow.startsAt)
      if (fullField && stage.number === 1) {
        await verifyFixtureRoomTable(tournamentId, owner, 1, 20, new Date(draftStartsAt.getTime() - 60_000), 'Draft scheduled', true)
        await verifyOverdueDraftRooms(tournamentId, owner, draftStartsAt, 'Draft start overdue', field!.manifest.leagues.map(room => room.key))
      }
      const delayedOpeningLeagueId = fullField && stage.number === 1 ? bindings.find(room => room.slug === 'stage-1-league-1')?.leagueId : null
      if (fullField && stage.number === 1) expect(await fixtureCommissionerAlerts(tournamentId, owner, 'tournament_draft_overdue')).toHaveLength(0)
      await startScheduledFixtureDrafts(tournamentId, owner, bindings, draftStartsAt, delayedOpeningLeagueId ?? undefined)
      if (fullField) await verifyFixtureRoomTable(tournamentId, owner, stage.number, bindings.length, draftStartsAt, 'Draft in progress')
      if (stage.number === 1) firstOpeningRoom = bindings[0]!.leagueId!
      if (fullField && stage.number === 1) {
        await verifyDraftStartAlert(tournamentId, owner, draftStartsAt, 'stage-1-league-1')
        // Inspect a missed deadline before restoring the on-time draft path for the scoring replay.
        const overdueAt = new Date(draftStartsAt.getTime() + 13 * hour)
        await verifyOverdueDraftRooms(tournamentId, owner, overdueAt, 'Completion deadline passed', ['stage-1-league-1'])
        await verifyDraftDeadlineAlert(tournamentId, owner, overdueAt, 'stage-1-league-1')
      }
      if (fullField && stage.number === 2) {
        const { picks, startsAt } = await fixtureDraft(bindings[0]!.leagueId!, field!)
        await prisma.draftPick.create({ data: { ...picks[0]!, pickedAt: new Date(startsAt.getTime() + 20_000) } })
        await verifyLateFixtureCorrection(tournamentId, owner, entrants[0]!, firstOpeningRoom, bindings, new Date(startsAt.getTime() + 30_000))
      }
      if (stage.number === 2 && verifyMlbFirstPick) {
        const leagueId = bindings[0]!.leagueId!
        const { picks } = await fixtureDraft(leagueId, field!)
        const first = picks.find(pick => pick.overall === 1)!
        const at = new Date(draftStartsAt.getTime() + 1_000)
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
          vi.setSystemTime(at)
          expect(await submitPick({ leagueId, rosterId: first.rosterId, playerId: first.playerId,
            playerName: first.playerName, position: first.position, team: first.team, source: 'user', expectedOverall: 1,
          })).toMatchObject({ success: true })
        } finally { vi.useRealTimers() }
        await verifyMlbFirstPick(new Date(at.getTime() + 1_000))
      }
      if (stage.number === 2 && ncaafReissue) {
        const leagueId = bindings[0]!.leagueId!
        const { picks } = await fixtureDraft(leagueId, field!)
        const first = picks.find(pick => pick.overall === 1)!
        const at = new Date(draftStartsAt.getTime() + 1_000)
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
          vi.setSystemTime(at)
          if (reissueMode === 'auction') {
            const imageUrl = 'https://example.invalid/headshots/tournament-auction-starter.png'
            await prisma.sportsPlayer.create({ data: { sport, source: 'rolling_insights', externalId: first.playerId,
              name: first.playerName, position: first.position, team: first.team, imageUrl,
              expiresAt: new Date(at.getTime() + 24 * hour),
            } })
            expect(await nominatePlayer(leagueId, first, first.rosterId)).toMatchObject({ success: true })
            expect(await placeBid(leagueId, first.rosterId, 1)).toMatchObject({ success: true })
            const session = await prisma.draftSession.findUniqueOrThrow({ where: { id: first.sessionId } })
            const clearsAt = new Date(Date.parse(getAuctionStateFromSession(session)!.bidTimerEndAt!) + 100)
            vi.setSystemTime(clearsAt)
            expect(await resolveAuctionWin(leagueId, { now: clearsAt })).toMatchObject({ success: true, sold: true })
            expect(await prisma.draftPick.findFirst({ where: { sessionId: first.sessionId } }))
              .toMatchObject({ playerId: first.playerId, playerImageUrl: imageUrl })
            at.setTime(clearsAt.getTime())
          } else if (reissueMode === 'auto') {
            expect(await fillAutoDraftBoard(leagueId, { maxPicks: 1, deadlineAt: at.getTime() + 30_000 })).toMatchObject({ picks: 1 })
          } else {
            expect(await submitPick({ leagueId, rosterId: first.rosterId, playerId: first.playerId,
              playerName: first.playerName, position: first.position, team: first.team, expectedOverall: 1,
              ...(reissueMode === 'offline' ? { source: 'commissioner', commissionerOverride: true, madeByUserId: owner } : { source: 'user' }),
            })).toMatchObject({ success: true })
          }
        } finally { vi.useRealTimers() }
        await ncaafReissue.verifyFirstPickCutoff(new Date(at.getTime() + 1_000))
        if (reissueMode) return
      }
      for (const binding of bindings) await completeFixtureDraft(binding.leagueId!, field!)
      if (sport === 'MLB' && stage.number === 1) {
        await verifyMlbOpeningLineupReceipts(tournamentId, freezeId, bindings.map(binding => binding.leagueId!))
      }
      const scoringStart = new Date(config.rules.calendar.periods[stage.startWeek - 1]!.startsAt)
      expect(await activateSeasonStage(tournamentId, stage.number, scoringStart, scoringStart)).toBe(true)
      if (sport === 'MLB' && stage.number === 1) {
        await verifyMlbAutomaticLineups(tournamentId, bindings[0]!.leagueId!, config.rules)
      }
      if (sport === 'NFL' && !fullField && stage.number === 1) {
        const finalizesAt = new Date(config.rules.calendar.periods[stage.startWeek - 1]!.finalizesAt)
        await expectWeeklyNflStatsStayProvisional(tournamentId, bindings[0]!.leagueId!, stage.startWeek, scoringStart, finalizesAt)
      }
      const verifyOpeningScoreHold = stage.number === 1 && ((sport === 'MLB' && !mlbRotoReplay) || sport === 'NCAAF' || fullField)
      for (let week = stage.startWeek; week <= stage.endWeek; week++) {
        const finalizesAt = new Date(config.rules.calendar.periods[week - 1]!.finalizesAt)
        if (sport === 'NHL') await prepareFixtureNhlWeek(tournamentId, bindings.map(binding => binding.leagueId!), config.rules, week, finalizesAt)
        for (let index = 0; index < bindings.length; index++) {
          let scores: ((match: number) => { homeScore: number; awayScore: number }) | undefined
          if (stage.number === 1 && (week5Replay || fullField)) {
            if (week !== stage.endWeek) scores = () => ({ homeScore: 100, awayScore: 100 })
            else if (week5Replay) scores = match => week5Replay.fantasyMatch(index * 6 + match)
            else scores = match => ({ homeScore: 110 + (index * 6 + match) * 0.25, awayScore: 90 })
          }
          const leagueId = bindings[index]!.leagueId!
          const record = () => recordFixtureWeek(tournamentId, leagueId, field!, week, finalizesAt, scores)
          if (week === stage.endWeek && index === bindings.length - 1) {
            if (verifyOpeningScoreHold && !fullField) {
              await verifyMissingFixtureScore(tournamentId, owner, leagueId, week, finalizesAt, record, {
                openingRooms: 3, nextRooms: 2, advancers: 24, checkProvisioning: false,
              })
              continue
            }
            if (fullField && stage.number === 1) {
              await verifyMissingFixtureScore(tournamentId, owner, leagueId, week, finalizesAt, record)
              continue
            }
            expect(await advanceSeasonStage(tournamentId, stage.number, finalizesAt)).toBe(false)
            if (sport === 'MLB' && stage.number === 3) {
              expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_champion_crowned' } })).toBe(0)
            }
          }
          await record()
        }
        if (!(verifyOpeningScoreHold && week === stage.endWeek)) {
          expect(await advanceSeasonStage(tournamentId, stage.number, finalizesAt)).toBe(week === stage.endWeek)
        }
        if (fullField && stage.number === 1 && week === stage.endWeek) {
          const report = await prisma.tournamentAuditLog.findFirstOrThrow({ where: {
            tournamentId, roundNumber: 1, action: 'season_standings_report_published',
            AND: [{ data: { path: ['period'], equals: week } }, { data: { path: ['status'], equals: 'final' } }],
          } })
          const standings = report.data as unknown as SeasonReportSnapshot
          expect(standings.rows.filter(row => row.standing === 'Advanced')).toHaveLength(120)
          expect(await deliverSeasonReport(tournamentId, report.id, { scope: 'stage' }, finalizesAt)).toMatchObject({ ok: true, posted: 20 })
          expect(await deliverSeasonReport(tournamentId, report.id, { scope: 'stage' }, finalizesAt)).toMatchObject({ ok: true, posted: 0, alreadyPosted: 20 })
        }
        if (!fullField && stage.number === 1 && week === stage.startWeek) {
          const weekly = await prisma.tournamentAuditLog.findFirstOrThrow({ where: {
            tournamentId, roundNumber: 1, action: 'season_standings_report_published',
            AND: [{ data: { path: ['period'], equals: week } }, { data: { path: ['status'], equals: 'final' } }],
          } })
          const standings = weekly.data as unknown as SeasonReportSnapshot
          expect(standings.rows).toHaveLength(participants)
          expect(standings.rows.every(row => row.avatarUrl === avatarFor(row.manager))).toBe(true)
          expect(await deliverSeasonReport(tournamentId, weekly.id, { scope: 'stage' }, finalizesAt)).toMatchObject({ ok: true, posted: bindings.length })
          expect(await deliverSeasonReport(tournamentId, weekly.id, { scope: 'stage' }, finalizesAt)).toMatchObject({ ok: true, posted: 0, alreadyPosted: bindings.length })
          console.log(sport + ' weekly update: ' + participants + ' standings rows with manager images; delivered once per opening room.')
        }
        if (sport === 'MLB' && stage.number === 1 && week === stage.endWeek) {
          // Leave enough time for the points rehearsal's Hub retry to publish the restored field.
          const correctionAt = new Date(finalizesAt.getTime() + 26 * 60_000)
          if (mlbRotoReplay) {
            await verifyMlbRotoCutCorrection(owner, entrants[0]!, tournamentId, bindings.map(room => room.leagueId!), week, correctionAt)
            return
          }
          verifyMlbFirstPick = await verifyMlbCutCorrection(owner, entrants[0]!, tournamentId, bindings.map(room => room.leagueId!), week, correctionAt)
        }
        if (sport === 'NCAAF' && stage.number === 1 && week === stage.endWeek) {
          const correctionAt = new Date(finalizesAt.getTime() + 26 * 60_000)
          ncaafReissue = await verifyNcaafCutCorrection(owner, entrants[0]!, tournamentId, bindings.map(room => room.leagueId!), week, correctionAt,
            async (assignedField, at) => {
              const rooms = await prisma.tournamentLeague.findMany({ where: { tournamentId, round: { roundNumber: 2 } } })
              for (const room of rooms) await prepareFixtureDraft(tournamentId, room.leagueId!, assignedField)
              await startScheduledFixtureDrafts(tournamentId, owner, rooms, at)
            })
        }
        if (sport === 'NHL' && stage.number === 1 && week === stage.endWeek) {
          await verifyNhlCutCorrection(owner, tournamentId, week, new Date(finalizesAt.getTime() + 60_000))
        }
        if (week5Replay && stage.number === 1 && week === stage.endWeek) {
          await verifyWeek5CutCorrection(owner, tournamentId, bindings[0]!.leagueId!, week, finalizesAt, week5Replay)
        }
      }
    }
    const champion = await prisma.tournamentParticipant.findFirstOrThrow({ where: { tournamentId, status: 'champion' } })
    expect(await prisma.tournamentShell.findUnique({ where: { id: tournamentId } })).toMatchObject({ status: 'complete', currentRoundNumber: 3 })
    expect(await prisma.tournamentRound.count({ where: { tournamentId, status: 'complete' } })).toBe(3)
    if (fullField) {
      const finalizesAt = new Date(config.rules.calendar.periods[16]!.finalizesAt)
      await verifyFixtureRoomTable(tournamentId, owner, 3, 1, finalizesAt, 'Draft complete')
      const alerts = await fixtureCommissionerAlerts(tournamentId, owner, 'tournament_scoring_cleared')
      expect(alerts.map(alert => alert.meta)).toMatchObject([{ stage: 2, priorStage: 1 }])
      const history = (await loadSeasonRoomOperations(tournamentId, owner))!.scoringBlockerHistory
      expect(history).toMatchObject([{ stage: 1, name: 'Opening League 09', period: 9, clearedAt: expect.any(String) }])
      expect((await loadSeasonRoomOperations(tournamentId, entrants[0]!))?.scoringBlockerHistory).toEqual([])
    }
    const rooms = await prisma.tournamentLeague.findMany({ where: { tournamentId }, select: { leagueId: true, draftSessionId: true } })
    const leagueIds = rooms.map(room => room.leagueId!)
    const sessionIds = rooms.map(room => room.draftSessionId!)
    expect(rooms).toHaveLength(plan.stages.reduce((total, stage) => total + stage.leagueCount, 0))
    expect(await prisma.draftPick.count({ where: { sessionId: { in: sessionIds } } })).toBe(rooms.length * 12 * config.rosterSize)
    expect(await prisma.redraftMatchup.count({ where: { leagueId: { in: leagueIds }, status: 'final' } })).toBe(plan.stages.reduce((total, stage) => total + stage.leagueCount * 6 * (stage.endWeek - stage.startWeek + 1), 0))
    expect(await prisma.redraftMatchup.count({ where: { leagueId: { in: leagueIds }, week: { in: [config.firstCutWeek + 1, config.secondCutWeek + 1] } } })).toBe(0)
    const event = await prisma.tournamentAuditLog.findFirstOrThrow({ where: { tournamentId, roundNumber: 3,
      action: 'season_standings_report_published',
      AND: [{ data: { path: ['period'], equals: config.finalWeek } }, { data: { path: ['status'], equals: 'final' } }],
    } })
    const report = event.data as unknown as SeasonReportSnapshot
    if (sport === 'NFL' && process.env.TOURNAMENT_LOCAL_REHEARSAL_RENEWAL === '1') {
      const before = await loadSeasonOffseason(tournamentId)
      expect(before).toMatchObject({ reportId: event.id, archiveId: null, successorId: null })
      const close = { action: 'enter_offseason', decisionId: before!.decisionId, reportId: before!.reportId, confirmed: true } as const
      const entrant = (await prisma.tournamentParticipant.findFirstOrThrow({ where: { tournamentId, userId: { not: owner } } })).userId
      await expect(confirmSeasonOffseason(tournamentId, entrant, close)).rejects.toMatchObject({ status: 403 })
      await expect(confirmSeasonOffseason(tournamentId, owner, { action: 'prepare_next_season', archiveId: 'stale', confirmed: true })).rejects.toMatchObject({ status: 409 })
      const [archived, sameArchive] = await Promise.all([confirmSeasonOffseason(tournamentId, owner, close), confirmSeasonOffseason(tournamentId, owner, close)])
      expect(sameArchive).toEqual(archived)
      const create = { action: 'prepare_next_season', archiveId: archived.archiveId!, confirmed: true } as const
      await expect(confirmSeasonOffseason(tournamentId, entrant, create)).rejects.toMatchObject({ status: 403 })
      const [renewed, retry] = await Promise.all([confirmSeasonOffseason(tournamentId, owner, create), confirmSeasonOffseason(tournamentId, owner, create)])
      expect(retry).toEqual(renewed)
      const successor = renewed.successorId!
      expect(successor).not.toBe(tournamentId)
      const plan = (await loadSeasonBlueprint(successor, owner))!
      expect(plan.publication).toBeUndefined()
      expect(plan.config.rules!.calendar).toMatchObject({ regularSeasonStartsAt: '', sourceUrl: '', scheduleReviewed: false })
      expect(await prisma.tournamentParticipant.count({ where: { tournamentId: successor } })).toBe(0)
      expect(await prisma.tournamentLeague.count({ where: { tournamentId: successor } })).toBe(0)
      expect(await prisma.tournamentShell.findUnique({ where: { id: tournamentId } })).toMatchObject({ status: 'complete' })
      expect(await prisma.tournamentAuditLog.findUnique({ where: { id: event.id } })).toEqual(event)
      expect(await prisma.tournamentParticipant.findUnique({ where: { id: champion.id } })).toEqual(champion)
      expect(await prisma.tournamentLeague.count({ where: { tournamentId } })).toBe(rooms.length)
      expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_successor_created' } })).toBe(1)
      console.log('Offseason verified: owner-only close, concurrent retries create one private successor, completed champion, report and rooms preserved.')
      const nextYear = before!.champion.season + 1
      const calendar = makeConfig(config.participants, Date.UTC(nextYear, 8, 1, 16)).rules!.calendar
      const nextConfig = buildSeasonBlueprint({ ...plan.config, rules: { ...plan.config.rules, calendar } }).config
      const hash = seasonContractHash({ nextConfig, fixture: 'renewal' })
      const newPublication = await prisma.$transaction(async tx => {
        await tx.tournamentShell.update({ where: { id: successor }, data: { status: 'rules_published' } })
        return tx.tournamentAuditLog.create({ data: {
          tournamentId: successor, action: 'season_rules_published', actorType: 'commissioner', actorId: owner, targetType: 'tournament',
          targetId: successor, data: { config: nextConfig, hash, sourceRevision: 'renewal-fixture',
            calendar: { digest: 'renewal-fixture', checkedAt: new Date().toISOString(), regularGames: 0, pendingGames: 0, excludedGames: [] } },
        } })
      })
      const registration = await openSeasonRegistration(owner, successor, newPublication.id, new Date(Date.now() + hour).toISOString(), 0)
      const token = new URL(registration.invitePath, 'https://example.invalid').searchParams.get('invite')!
      for (const userId of entrants) {
        expect((await joinSeasonTournament(userId, successor, token, newPublication.id, hash)).status).toBe('registered')
      }
      const { freezeId } = await freezeSeasonOpeningField(owner, successor, newPublication.id)
      await provisionNextSeasonLeague(owner, successor, freezeId)
      const opening = await prisma.tournamentLeague.findFirstOrThrow({ where: { tournamentId: successor }, select: { leagueId: true } })
      expect(await prisma.league.findUnique({ where: { id: opening.leagueId! } })).toMatchObject({
        season: nextYear, settings: { previousTournamentChampion: before!.champion },
      })
      expect(await prisma.league.count({ where: { id: { in: leagueIds }, lifecycleState: 'completed', locked: true } })).toBe(rooms.length)
      console.log('Successor room verified: all returning managers join through its invite, its banner uses the archived champion, and the previous rooms remain locked.')
    }
    expect(report.revision).toBe(2)
    expect(report.rows[0]).toMatchObject({ entrantId: champion.id, standing: 'Champion' })
    const finalMatches = await prisma.redraftMatchup.findMany({
      where: { leagueId: report.leagues[0]!.id },
      include: { homeRoster: { select: { ownerId: true } }, awayRoster: { select: { ownerId: true } } },
    })
    for (const row of report.rows) {
      const total = finalMatches.reduce((sum, match) => {
        if (match.homeRoster.ownerId === row.manager) return sum + match.homeScore
        if (match.awayRoster?.ownerId === row.manager) return sum + match.awayScore
        return sum
      }, 0)
      const against = finalMatches.reduce((sum, match) => {
        if (match.homeRoster.ownerId === row.manager) return sum + match.awayScore
        if (match.awayRoster?.ownerId === row.manager) return sum + match.homeScore
        return sum
      }, 0)
      expect(row.pointsFor).toBeCloseTo(total, 4)
      expect(row.pointsAgainst).toBeCloseTo(against, 4)
      expect(row.avatarUrl).toBe(avatarFor(row.manager))
    }
    if (sport === 'MLB') {
      const [winner, runnerUp] = report.rows
      expect(winner).toMatchObject({ pointsFor: runnerUp!.pointsFor, wins: runnerUp!.wins, losses: runnerUp!.losses, ties: runnerUp!.ties })
      expect(winner!.pointsAgainst).toBeGreaterThan(runnerUp!.pointsAgainst!)
      expect(runnerUp).toMatchObject({ rank: 2, standing: 'Eliminated' })
      const finalAt = new Date(config.rules.calendar.periods[config.finalWeek - 1]!.finalizesAt)
      expect(await advanceSeasonStage(tournamentId, 3, new Date(finalAt.getTime() + 1_000))).toBe(false)
      expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_champion_crowned' } })).toBe(1)
      const receipt = { metadata: { path: ['reportId'], equals: event.id } }
      for (let attempt = 0; attempt <= config.finalWeek; attempt++) {
        expect((await deliverPendingSeasonReports(finalAt, tournamentId)).errors).toEqual([])
        if (await prisma.leagueChatMessage.count({ where: receipt })) break
      }
      expect(await prisma.leagueChatMessage.count({ where: receipt })).toBe(1)
      await deliverPendingSeasonReports(finalAt, tournamentId)
      expect(await prisma.leagueChatMessage.count({ where: receipt })).toBe(1)
      await verifyFixtureChampionReport(tournamentId, owner, finalAt, event.id, winner!, runnerUp!.manager)
      await verifyMlbSheetDestinations(tournamentId, event.id, config.firstCutWeek, finalAt)
      console.log(JSON.stringify({ scenario: 'MLB championship tiebreak', points: winner!.pointsFor, wins: winner!.wins,
        pointsAgainst: [winner!.pointsAgainst, runnerUp!.pointsAgainst], awards: 1, finalUpdates: 1 }))
    } else {
      expect(await deliverSeasonReport(tournamentId, event.id, { scope: 'stage' }, new Date())).toMatchObject({ ok: true, posted: 1 })
    }
    expect(await deliverSeasonReport(tournamentId, event.id, { scope: 'stage' }, new Date())).toMatchObject({ ok: true, posted: 0, alreadyPosted: 1 })
    const chat = await prisma.leagueChatMessage.findFirstOrThrow({ where: {
      leagueId: report.leagues[0]!.id, metadata: { path: ['reportId'], equals: event.id },
    } })
    if (sport === 'MLB') expect(chat.message).toContain('Champion · ' + report.rows[0]!.manager + ' · ' + report.rows[0]!.pointsFor + ' points · Championship tiebreaker')
    expect(chat.metadata).toMatchObject({
      managerHighlights: expect.arrayContaining([expect.objectContaining({ avatarUrl: expect.stringContaining('/avatars/') })]),
    })
  }, sport === 'MLB' || sport === 'NHL' || sport === 'NCAAB' || sport === 'NCAAF' || sport === 'SOCCER' ? 600_000 : 300_000)
})
