// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { applyExtension } from '@/lib/salary-cap/ExtensionService'
import { applyCut } from '@/lib/salary-cap/DeadMoneyService'
import { applyFranchiseTag } from '@/lib/salary-cap/FranchiseTagService'
import { settleSalaryCapAcquisition } from '@/lib/salary-cap/ContractBidService'
import { applySalaryCapRenewal, runRolloverPhase } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'
import { settleTradeContracts } from '@/lib/salary-cap/TradeContractSettlement'
import { applyRookieOption } from '@/lib/salary-cap/RookieOptionService'
import { addCapAdjustment, reverseCapAdjustment } from '@/lib/salary-cap/CapAdjustmentService'
import { settlePracticeSquadMove } from '@/lib/salary-cap/CapCalculationService'
import { validateTradeCap } from '@/lib/salary-cap/SalaryCapTradeValidator'

const state = vi.hoisted(() => ({
  enabled: process.env.RUN_SALARY_CAP_RECOVERY_DB === '1',
  failAfterEvent: false,
}))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayerByLeagueId: async () => null }))
// Deliberately bypass the outer lock to test the database race. Keep post-commit work off the network.
vi.mock('@/lib/draft/draftLock', async original => ({ ...await original<typeof import('@/lib/draft/draftLock')>(), withAuctionLock: async (_id: string, run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: async () => null, validateSeasonDraftPlayer: async () => null }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: async () => null }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/live-draft-engine/offlineDraft', () => ({ isOfflineDraft: async () => false }))
vi.mock('@/server/services/leagueLifecycleService', async original => ({
  ...await original<typeof import('@/server/services/leagueLifecycleService')>(),
  applyDraftingLifecycleOnDraftResetInTransaction: async () => ({ applied: false }),
  applyPostDraftLifecycleInTransaction: vi.fn(),
}))
vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({ runPostDraftFinalizationArtifacts: vi.fn() }))
vi.mock('@/lib/prisma', async () => {
  if (!state.enabled) return { prisma: {} }
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1'
    || target.pathname !== '/salary_cap_qa' || target.search || target.hash) {
    throw new Error('Use a disposable loopback PostgreSQL database named salary_cap_qa')
  }
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: target.href })
  return { prisma: db.$extends({ query: { salaryCapEventLog: {
    async create({ args, query }) {
      const event = await query(args)
      if (state.failAfterEvent) throw new Error('Injected failure after event insert')
      return event
    },
  } } }) }
})

describe.skipIf(!state.enabled)('Salary Cap recovery on PostgreSQL', () => {
  const season = 2031
  const tenantId = randomUUID()
  const commissioner = randomUUID()
  const owner = randomUUID()
  const other = randomUUID()
  let leagueId: string
  let configId: string
  let rosterId: string
  let rival: string
  let original: string

  const sign = (playerId: string, salary: number, yearsTotal = 1, yearSigned = season, team = rosterId) =>
    prisma.playerContract.create({ data: { leagueId, configId, rosterId: team, playerId,
      salary, yearsTotal, yearSigned, position: 'WR', source: 'startup_auction' } })
  const snapshot = async () => Promise.all([
    prisma.playerContract.findMany({ where: { configId }, orderBy: { id: 'asc' } }),
    prisma.salaryCapTeamLedger.findMany({ where: { configId }, orderBy: [{ capYear: 'asc' }, { rosterId: 'asc' }] }),
    prisma.salaryCapEventLog.findMany({ where: { configId }, orderBy: { id: 'asc' } }),
    prisma.roster.findUnique({ where: { id: rosterId } }),
  ])
  const acquire = (bid: number | null, dropPlayerId: string | null = null) =>
    prisma.$transaction(async tx => {
      await tx.roster.update({ where: { id: rosterId }, data: { playerData: { players: dropPlayerId ? ['b'] : ['a', 'b'] } } })
      await settleSalaryCapAcquisition(tx, { leagueId, rosterId, addPlayerId: 'b', dropPlayerId, bid, previousRosterData: { players: ['a'] } })
    }, { isolationLevel: 'Serializable' })

  beforeAll(async () => {
    expect(await prisma.$queryRaw`SELECT current_database() AS db`).toEqual([{ db: 'salary_cap_qa' }])
    await prisma.tenant.create({ data: { id: tenantId, slug: tenantId, name: 'Salary Cap QA' } })
    await prisma.appUser.createMany({ data: [commissioner, owner, other].map(id => ({ id, username: 'sc' + id.slice(0, 16) })) })
  })
  beforeEach(async () => {
    leagueId = randomUUID()
    rosterId = randomUUID()
    rival = randomUUID()
    await prisma.league.create({ data: { id: leagueId, tenantId, userId: commissioner, platform: 'allfantasy',
      platformLeagueId: leagueId, leagueType: 'salary_cap', season, sport: 'NFL', settings: { capStartYear: season } } })
    await prisma.roster.createMany({ data: [
      { id: rosterId, leagueId, platformUserId: owner, playerData: { players: ['a'] } },
      { id: rival, leagueId, platformUserId: other, playerData: { players: [] } },
    ] })
    configId = (await prisma.salaryCapLeagueConfig.create({ data: { leagueId, startupCap: 100,
      minimumSalary: 5, capGrowthPercent: 0, offseasonPhase: 'tag' } })).id
    original = (await sign('a', 20)).id
    await prisma.salaryCapTeamLedger.create({ data: { leagueId, configId, rosterId, capYear: season,
      totalCapHit: 20, capSpace: 83, rolloverUsed: 3 } })
  })
  it('previews dynasty conversion, rejects stale confirmation and assigns one contract per player', async () => {
    vi.doMock('next-auth', () => ({ getServerSession: async () => ({ user: { id: commissioner } }) }))
    vi.doMock('@/lib/auth', () => ({ authOptions: {} }))
    vi.doMock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: async () => true }))
    try {
      const { POST } = await import('@/app/api/leagues/[leagueId]/salary-cap/convert/route')
      await prisma.salaryCapLeagueConfig.delete({ where: { leagueId } })
      await prisma.league.update({ where: { id: leagueId }, data: { leagueType: 'dynasty', isDynasty: true, lifecycleState: 'offseason' } })
      const send = (body: object) => POST(new Request('http://localhost/convert', {
        method: 'POST', body: JSON.stringify({ cap: 200, ...body }),
      }), { params: Promise.resolve({ leagueId }) })
      const preview = await (await send({})).json()
      expect(preview.rows).toHaveLength(1)
      expect((await send({ ...preview, version: 'old', confirm: true })).status).toBe(409)
      expect(await prisma.salaryCapLeagueConfig.count({ where: { leagueId } })).toBe(0)
      const confirmed = await send({ ...preview, confirm: true })
      expect(await confirmed.json()).toEqual({ saved: true })
      expect(await prisma.playerContract.count({ where: { leagueId, playerId: 'a', rosterId } })).toBe(1)
      expect((await send({ ...preview, confirm: true })).status).toBe(409)
    } finally {
      vi.doUnmock('next-auth')
      vi.doUnmock('@/lib/auth')
      vi.doUnmock('@/lib/league/commissionerAccess')
    }
  })

  afterEach(async () => {
    state.failAfterEvent = false
    await prisma.leagueAuditLog.deleteMany({ where: { leagueId } })
    await prisma.draftPoolCache.deleteMany({ where: { leagueId } })
    await prisma.draftSession.deleteMany({ where: { leagueId } })
    await prisma.salaryCapLeagueConfig.deleteMany({ where: { leagueId } })
    await prisma.roster.deleteMany({ where: { leagueId } })
    await prisma.league.deleteMany({ where: { id: leagueId } })
  })
  afterAll(async () => {
    await prisma.appUser.deleteMany({ where: { id: { in: [commissioner, owner, other] } } })
    await prisma.tenant.deleteMany({ where: { id: tenantId } })
    await prisma.$disconnect()
  })

  const sports = ['NFL','NBA','NHL','MLB','NCAAF','NCAAB','SOCCER'] as const
  it.each(sports)('opens and schedules exactly one rookie room for %s on the calendar', async sport => {
    const { ensureDynastyNextSeason } = await import('@/lib/redraft/offseason/startDynastyNewSeason')
    const { openDynastyRookieDraftsOnCalendar } = await import('@/lib/redraft/offseason/openRookieDraftsOnCalendar')
    const method = sport === 'NBA' ? 'auction' : sport === 'NFL' ? 'linear' : 'snake'
    await prisma.league.update({ where: { id: leagueId }, data: { sport, isDynasty: true, leagueSize: 2,
      status: 'complete', lifecycleState: 'offseason', settings: { capStartYear: season,
        rosterPositions: ['BN','BN'], dynasty_rookie_draft_calendar: { autoOpen: true, autoStartDays: 7 } } } })
    await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: { futureDraftType: method } })
    await prisma.dynastyLeagueConfig.create({ data: { leagueId, rookieDraftRounds: 2, rookieDraftType: method } })
    const prior = await prisma.redraftSeason.create({ data: { leagueId, sport, season, status: 'complete',
      totalWeeks: 17, playoffStartWeek: 15 } })
    for (const [idx,id] of [rosterId,rival].entries()) {
      const ownerId = idx === 0 ? owner : other
      const teamName = 'Team ' + idx
      const roster = await prisma.redraftRoster.create({ data: { leagueId, seasonId: prior.id, ownerId, ownerName: teamName,
        teamName, wins: idx, losses: 1-idx, pointsFor: 100+idx } })
      await prisma.roster.update({ where: { id }, data: { redraftRosterId: roster.id } })
      await prisma.leagueTeam.create({ data: { leagueId, externalId: id, platformUserId: ownerId, claimedByUserId: ownerId,
        teamName, ownerName: teamName } })
    }
    await prisma.draftSession.create({ data: { leagueId, draftType: 'auction', rounds: 4, teamCount: 2, status: 'completed' } })
    const next = await ensureDynastyNextSeason(leagueId, prior.id)
    expect(next?.season).toBe(season + 1)
    const tick = () => openDynastyRookieDraftsOnCalendar({ now: new Date((season+1)+'-10-01T12:00:00Z'), limit: 10,
      actorUserId: commissioner, nativePlatforms: ['allfantasy'], resolveWeek: async () => ({ ok: true, phase: 'preseason' }) })
    const opened = await tick()
    const rooms = () => prisma.draftSession.findMany({ where: { leagueId, draftModeLabel: 'rookie' } })
    expect(await rooms(), JSON.stringify(opened)).toMatchObject([{ draftType: method, status: 'pre_draft', rounds: 2 }])
    const schedule = await prisma.leagueSettings.findUniqueOrThrow({ where: { leagueId } })
    expect(schedule.autostart).toBe(true)
    expect(schedule.draftDateUtc).toBeInstanceOf(Date)
    await tick()
    expect(await rooms()).toHaveLength(1)
    expect(await prisma.salaryCapEventLog.count({ where: { leagueId, eventType: 'salary_cap_renewed' } })).toBe(1)
    expect((await prisma.playerContract.findUniqueOrThrow({ where: { id: original } })).status).toBe('expired')
    const { getEffectiveLeagueRosterTemplate, starterEligiblePlayerPositionsFromTemplate } = await import('@/lib/league/getEffectiveLeagueRosterTemplate')
    const { resolveDraftPoolCacheContext } = await import('@/lib/draft-room/ensureDraftPoolReady')
    const template = await getEffectiveLeagueRosterTemplate(leagueId)
    const eligible = starterEligiblePlayerPositionsFromTemplate(template.template)
    const allowed = eligible.size ? eligible : new Set(template.allowedPositions)
    const { rosterFp: sourceFingerprint, standardCacheKey } = await resolveDraftPoolCacheContext(leagueId)
    const entries = Array.from({ length: 32 }, (_, i) => ({ playerId: 'fixture-' + i, name: 'Player ' + i,
      position: [...allowed][0] ?? 'F', team: 'FA', adp: i+1, isRookie: true }))
    await prisma.draftPoolCache.create({ data: { leagueId, cacheKey: standardCacheKey, sourceFingerprint, entryCount: entries.length,
      sport, poolType: 'pro', expiresAt: new Date(Date.now()+3600000), payload: { entries, sport, count: entries.length } } })
    const { startScheduledDynastyDrafts } = await import('@/lib/draft/startScheduledRedraftDrafts')
    const started = await startScheduledDynastyDrafts(schedule.draftDateUtc!)
    expect(started.started, JSON.stringify(started)).toBe(1)
    expect((await rooms())[0].status).toBe('in_progress')
    expect((await startScheduledDynastyDrafts(schedule.draftDateUtc!)).started).toBe(0)
  }, 240000)

  it.each(sports)('runs two synthetic seasons and renews exactly once per year for %s', async sport => {
    const { SPORT_CONFIGS } = await import('@/lib/sportConfig')
    const { scoreStatsWithCategories } = await import('@/lib/scoring-runtime/categoryMath')
    const { signRookieContractForPick } = await import('@/lib/salary-cap/RookieContractService')
    const { getSalaryCapConfig } = await import('@/lib/salary-cap/SalaryCapLeagueConfig')
    const { getEffectiveCap } = await import('@/lib/salary-cap/CapCalculationService')
    const { buildNflRedraftPlayoffRuntimeState, generateNflRedraftPlayoffBracket,
      advanceNflRedraftPlayoffRound, finalizeNflRedraftPlayoffChampion } = await import('@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime')
    const weeks = { NFL:14, NCAAF:11, NBA:20, NHL:21, MLB:22, NCAAB:15, SOCCER:34 }[sport]
    const category = SPORT_CONFIGS[sport].scoringCategories.find(c => c.defaultPoints > 0 && !c.minForBonus && !c.tierStatKey)!
    expect(category).toBeDefined()
    const teams = [rosterId, rival, randomUUID(), randomUUID()]
    await prisma.league.update({ where: { id: leagueId }, data: { sport, isDynasty: true, leagueSize: 4 } })
    await prisma.roster.createMany({ data: teams.slice(2).map(id => ({ id, leagueId, platformUserId: randomUUID(), playerData: { players: [] } })) })
    await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: {
      minimumSalary: 1, capGrowthPercent: 15, rookieContractYears: 3, contractMaxYears: 4, rolloverEnabled: false,
    } })
    for (const year of [season, season + 1]) {
      const cfg = (await getSalaryCapConfig(leagueId))!
      expect(getEffectiveCap(cfg, year, 0)).toBe(year === season ? 100 : 115)
      const standings = teams.map(rosterId => ({ rosterId, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 }))
      for (let week = 1; week <= weeks; week++) {
        const opponents = [1,2,3]
        const other = opponents.splice(week % 3, 1)[0]
        for (const [a,b] of [[0,other], opponents]) {
          const score = (i: number) => scoreStatsWithCategories([category], { [category.key]: week + 4 - i })
          const winner = standings[Math.min(a,b)], loser = standings[Math.max(a,b)]
          const high = score(Math.min(a,b)), low = score(Math.max(a,b))
          expect(high).toBeGreaterThan(low)
          winner.wins++
          loser.losses++
          winner.pointsFor += high
          winner.pointsAgainst += low
          loser.pointsFor += low
          loser.pointsAgainst += high
        }
      }
      expect(standings[0].wins).toBe(weeks)
      expect(standings[0].pointsFor).toBeCloseTo((weeks * (weeks + 1) / 2 + 4 * weeks) * category.defaultPoints)
      let state = buildNflRedraftPlayoffRuntimeState({ leagueId, seasonId: leagueId + year, season: year, week: weeks + 1,
        teams: standings, rules: { general: { sport }, schedule: { regularSeasonLength: weeks },
          playoffs: { teamCount: 4, startWeek: weeks + 1, thirdPlaceGameEnabled: false, consolationBracketEnabled: false } } })
      expect(state.seeds[0].rosterId).toBe(rosterId)
      state.bracket = generateNflRedraftPlayoffBracket({ state, lockBracket: true }).bracket
      expect(advanceNflRedraftPlayoffRound({ state }).ok).toBe(false)
      for (let round = 0; round < 2; round++) {
        for (const game of state.bracket.rounds[round].matchups) {
          Object.assign(game, { homeScore: 101, awayScore: 88, status: 'final' })
        }
        const advanced = advanceNflRedraftPlayoffRound({ state })
        if (!advanced.ok) throw Error(advanced.message)
        state = advanced.state
      }
      expect(finalizeNflRedraftPlayoffChampion({ state }).ok).toBe(true)
      const renew = () => prisma.$transaction(tx => applySalaryCapRenewal(tx, leagueId, year, year + 1), { timeout: 30000 })
      expect(await renew()).not.toBeNull()
      expect(await renew()).toBeNull()
      await prisma.league.update({ where: { id: leagueId }, data: { season: year + 1 } })
      const draft = () => prisma.$transaction(tx => signRookieContractForPick({ leagueId, rosterId, playerId: 'rookie-' + year,
        playerName: 'Draft class ' + year, position: 'F', overall: 1, rookieDraft: true, draftRounds: 4 }, tx), { timeout: 30000 })
      expect(await draft()).toMatchObject({ ok: true, salary: year === season ? 7 : 8, contractYears: 4 })
      await expect(draft()).rejects.toThrow(/already exists/)
      expect(await prisma.playerContract.count({ where: { leagueId, playerId: 'rookie-' + year } })).toBe(1)
    }
    expect((await prisma.playerContract.findUniqueOrThrow({ where: { id: original } })).status).toBe('expired')
  }, 90000)

  it('signs a rookie auction winner at the winning bid and applies the upper term band', async () => {
    const { signStartupAuctionPick } = await import('@/lib/salary-cap/AuctionStartupService')
    await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: {
      futureDraftType: 'auction', rookieContractYears: 3, contractMaxYears: 4,
    } })
    const room = await prisma.draftSession.create({ data: { leagueId, draftType: 'auction', rounds: 4, teamCount: 2, slotOrder: [] } })
    const result = await prisma.$transaction(async tx => {
      const pick = await tx.draftPick.create({ data: { sessionId: room.id, overall: 1, round: 1, slot: 1, rosterId,
        displayName: 'Home', playerId: 'prospect', playerName: 'Prospect', position: 'WR', amount: 12 } })
      return signStartupAuctionPick(tx, leagueId, pick, undefined, true)
    })
    expect(result).toEqual({ salary: 12, years: 4 })
    expect(await prisma.playerContract.findFirst({ where: { leagueId, playerId: 'prospect' } }))
      .toMatchObject({ salary: 12, yearsTotal: 4, source: 'rookie_draft', rosterId })
  })

  it('rolls an unaffordable slot and its draft pick back together', async () => {
    const { signRookieContractForPick } = await import('@/lib/salary-cap/RookieContractService')
    await sign('veteran', 82)
    const room = await prisma.draftSession.create({ data: { leagueId, draftType: 'linear', rounds: 4, teamCount: 2, slotOrder: [] } })
    const before = await snapshot()
    await expect(prisma.$transaction(async tx => {
      await tx.draftPick.create({ data: { sessionId: room.id, overall: 1, round: 1, slot: 1, rosterId, displayName: 'Home',
        playerId: 'prospect', playerName: 'Prospect', position: 'WR' } })
      await signRookieContractForPick({ leagueId, rosterId, playerId: 'prospect', playerName: 'Prospect', position:'WR',
        overall: 1, draftRounds: 4, rookieDraft: true },tx)
    })).rejects.toThrow(/insufficient salary cap/i)
    expect(await prisma.draftPick.count({ where: { sessionId: room.id } })).toBe(0)
    expect(await snapshot()).toEqual(before)
  })

  it('keeps unsigned traded slots reserved until signed and restores their cost on undo', async () => {
    const { pickReserves } = await import('@/lib/salary-cap/pickReserves')
    const { getSalaryCapConfig } = await import('@/lib/salary-cap/SalaryCapLeagueConfig')
    await prisma.league.update({ where: { id: leagueId }, data: { leagueSize: 2 } })
    const config = (await getSalaryCapConfig(leagueId))!
    const room = await prisma.draftSession.create({ data: { leagueId, draftModeLabel: 'rookie', draftType: 'snake',
      rounds: 2, teamCount: 2, slotOrder: [{ slot: 1, rosterId }, { slot: 2, rosterId: rival }],
      tradedPicks: [{ round: 1, originalRosterId: rosterId, newRosterId: rival }] } })
    const quote = async () => (await pickReserves(prisma, config, [rosterId, rival])).filter(row => row.year === season)
    const before = await quote()
    expect(before.find(row => row.rosterId === rival)?.amount).toBe(16)
    expect(before.find(row => row.rosterId === rosterId)?.amount).toBe(5)
    const pick = await prisma.draftPick.create({ data: { sessionId: room.id, overall: 1, round: 1, slot: 1, rosterId: rival,
      displayName: 'Rival', playerId: 'unsigned', playerName: 'Prospect', position: 'WR' } })
    expect((await quote()).find(row => row.rosterId === rival)?.amount).toBe(10)
    await prisma.draftPick.delete({ where: { id: pick.id } })
    expect(await quote()).toEqual(before)
  })

  it('prices transferred picks and blocks waivers that spend reserved room', async () => {
    const { pickReserves } = await import('@/lib/salary-cap/pickReserves')
    const { getSalaryCapConfig } = await import('@/lib/salary-cap/SalaryCapLeagueConfig')
    await prisma.futureDraftPick.create({ data: { leagueId, originalRosterId: rosterId, currentOwnerId: rosterId, round: 1, pickSeason: season + 1 } })
    const cfg = (await getSalaryCapConfig(leagueId))!
    const projected = await pickReserves(prisma, cfg, [rosterId,rival], [{ from: rosterId, to: rival, year: season+1, round: 1 }])
    expect(projected.find(r=>r.year === season+1 && r.rosterId === rival)).toMatchObject({ before:0, amount:6 })
    await sign('future', 94, 1, season+1)
    await expect(prisma.$transaction(tx => settleSalaryCapAcquisition(tx,{ leagueId, rosterId, addPlayerId:'new', dropPlayerId:null, bid:5,
      contractYears:2, previousRosterData:{players:['a']} }))).rejects.toThrow(/rookie reserves/)
  })

  describe('startup auction sales', () => {
    beforeEach(async () => {
      // $83 available minus $48 holdback leaves exactly $25 + two $5 minimums.
      await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: { auctionHoldback: 48 } })
    })
    const lot = (playerId: string | null = 'auction-player', currentBid = 25) => ({
      nominationOrderIndex: 0, currentBidderRosterId: rosterId, currentBid, currentBidYears: 3,
      currentNomination: { playerName: 'Auction Player', playerId, position: 'WR', team: null },
    })
    const open = (playerId: string | null = 'auction-player', amount = 25, rounds = 3) =>
      prisma.draftSession.create({ data: {
        leagueId, draftType: 'auction', status: 'in_progress', rounds, teamCount: 1,
        slotOrder: [{ slot: 1, rosterId, displayName: 'Team' }], auctionState: lot(playerId, amount),
        auctionBudgets: { [rosterId]: 50 }, timerEndAt: new Date(0), timerSeconds: 30,
      } })
    const capture = async () => ({
      cap: await snapshot(),
      room: await prisma.draftSession.findFirst({ where: { leagueId }, include: { picks: true } }),
      archive: await prisma.leagueAuditLog.count({ where: { leagueId } }),
    })
    beforeAll(async () => { await import('@/lib/live-draft-engine/auction/AuctionEngine') }, 300000)
    const close = async () => (await import('@/lib/live-draft-engine/auction/AuctionEngine')).resolveAuctionWin(leagueId, { force: true })

    it('rolls back the pick, bid, archive, budget, contract, roster and ledgers on a late failure, then closes exactly once', async () => {
      await open()
      const before = await capture()
      state.failAfterEvent = true
      await expect(close()).rejects.toThrow('Injected failure')
      expect(await capture()).toEqual(before)
      state.failAfterEvent = false
      const results = await Promise.all([close(), close()])
      expect(results.filter(r => r.success)).toHaveLength(1)
      const after = await capture()
      const { room, cap: [contracts, ledgers, events, roster] } = after
      expect(room?.picks).toHaveLength(1)
      expect(room?.auctionBudgets).toEqual({ [rosterId]: 25 })
      expect(room?.nextOverallPick).toBe(2)
      const pick = room!.picks[0]
      expect(contracts).toHaveLength(2)
      const signed = contracts.find(c => c.playerId === 'auction-player')!
      expect(signed).toMatchObject({ salary: 25, yearSigned: season, yearsTotal: 3, rosterId, source: 'startup_auction',
        metadata: { draftPickId: pick.id, draftSessionId: room!.id } })
      expect(pick.pickMetadata).toMatchObject({ archive: expect.any(Object), salaryCap: { contractId: signed.id } })
      expect(ledgers.map(l => l.capSpace)).toEqual([58, 75, 75])
      expect(roster?.playerData).toMatchObject({ draftPicks: [{ draftPickId: pick.id, playerId: signed.playerId }] })
      expect(events).toHaveLength(1)
      expect(events[0].metadata).toMatchObject({ draftPickId: pick.id, contractId: signed.id })
      expect((await close()).success).toBe(false)
      expect(await capture()).toEqual(after)
    })

    it('preserves enough actual cap for open slots even when the auction budget is higher', async () => {
      await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: { auctionHoldback: 49 } })
      await open()
      const before = await capture()
      expect(await close()).toMatchObject({ success: false, error: expect.stringContaining('remaining roster slot') })
      expect(await capture()).toEqual(before)
    })

    it.each(['missing ID', 'existing contract', 'holdback', 'future cap', 'wrong roster'])('preserves the open auction on %s', async kind => {
      if (kind === 'future cap') await sign('future', 76, 1, season + 1)
      if (kind === 'wrong roster') await prisma.roster.delete({ where: { id: rosterId } })
      await open(kind === 'missing ID' ? null : kind === 'existing contract' ? 'a' : 'auction-player', kind === 'holdback' ? 34 : 25)
      const before = await capture()
      const result = await close()
      expect(result.success).toBe(false)
      expect(result.error).toMatch(/player ID|already has a contract|holdback|2032|winning roster/)
      expect(await capture()).toEqual(before)
    })

    it('undo refunds the bid and removes only its own signing and draft snapshot', async () => {
      await open()
      expect((await close()).success).toBe(true)
      const { undoLastPick } = await import('@/lib/live-draft-engine/DraftSessionService')
      expect(await undoLastPick(leagueId)).toBe(true)
      const { room, cap: [contracts, ledgers, events, roster] } = await capture()
      expect(room?.picks).toHaveLength(0)
      expect(room?.auctionBudgets).toEqual({ [rosterId]: 50 })
      expect(contracts.map(c => c.id)).toEqual([original])
      expect(ledgers.map(l => l.capSpace)).toEqual([83, 100, 100])
      expect(events.map(e => e.eventType).sort()).toEqual(['auction_sale_reversed', 'contract_signed'])
      expect(roster?.playerData).toMatchObject({ players: ['a'], draftPicks: [] })
      expect(await undoLastPick(leagueId)).toBe(false)
    })

    it('refuses undo after a transfer and resets both unchanged sales together', async () => {
      const session = await open()
      expect((await close()).success).toBe(true)
      await prisma.draftSession.update({ where: { id: session.id }, data: { auctionState: lot('second', 5) } })
      expect((await close()).success).toBe(true)
      const { undoLastPick, resetDraftSession } = await import('@/lib/live-draft-engine/DraftSessionService')
      const contract = await prisma.playerContract.findFirstOrThrow({ where: { configId, playerId: 'second' } })
      await prisma.playerContract.update({ where: { id: contract.id }, data: { rosterId: rival } })
      const before = await capture()
      await expect(undoLastPick(leagueId)).rejects.toThrow('contract changed')
      await expect(resetDraftSession(leagueId)).rejects.toThrow('contract changed')
      expect(await capture()).toEqual(before)
      await prisma.playerContract.update({ where: { id: contract.id }, data: { rosterId } })
      expect(await resetDraftSession(leagueId)).toBe(true)
      const { room, cap: [contracts, ledgers] } = await capture()
      expect(room).toMatchObject({ status: 'pre_draft', picks: [] })
      expect(contracts.map(c => c.id)).toEqual([original])
      expect(ledgers.map(l => l.capSpace)).toEqual([83, 100, 100])
    })

    it('commits the final award once before finalization and cannot sell it again', async () => {
      await open('final', 25, 1)
      expect((await close()).success).toBe(true)
      const after = await capture()
      expect(after.room?.status).toBe('completed')
      expect(after.cap[0]).toHaveLength(2)
      expect((await close()).success).toBe(false)
      expect(await capture()).toEqual(after)
    })
  })

  describe('contract rules (S3)', () => {
    const rules = (data: Record<string, unknown>) => prisma.salaryCapLeagueConfig.update({ where: { id: configId }, data })
    const space = async (capYear: number, team = rosterId) => (await prisma.salaryCapTeamLedger.findUnique({
      where: { configId_rosterId_capYear: { configId, rosterId: team, capYear } } }))?.capSpace
    const bid = (amount: number | null, contractYears?: number) => prisma.$transaction(async tx => {
      await tx.roster.update({ where: { id: rosterId }, data: { playerData: { players: ['a', 'b'] } } })
      await settleSalaryCapAcquisition(tx, { leagueId, rosterId, addPlayerId: 'b', dropPlayerId: null, bid: amount,
        contractYears, previousRosterData: { players: ['a'] } })
    }, { isolationLevel: 'Serializable' })
    const squad = (taxi: string[]) => ({ players: ['a', 'rookie'], lineup_sections: { starters: [], taxi } })
    const rookie = (data: Record<string, unknown> = {}) => prisma.playerContract.create({ data: { leagueId, configId, rosterId, playerId: 'rookie',
      playerName: 'Rookie', salary: 10, yearsTotal: 3, yearSigned: season - 2, contractYear: 3, position: 'RB', source: 'rookie_draft', metadata: { rookieDraft: true }, ...data } })

    it('leaves a league that never set the new rules exactly as it was', async () => {
      expect(await prisma.salaryCapLeagueConfig.findUnique({ where: { id: configId } })).toMatchObject({
        bidDiscountPercentPerYear: 0, practiceSquadCapPercent: 100, deadMoneyCurrentPercent: 100, practiceSquadDeadPercent: 25,
        holdbackUntilDraftsFinish: false, extensionWindowEndsAt: null })
      await bid(30)
      expect((await snapshot())[0].find(c => c.playerId === 'b')).toMatchObject({ salary: 30, yearsTotal: 1 })
    })

    it('signs the years a bidder chose, at the discounted salary in every season', async () => {
      await rules({ bidDiscountPercentPerYear: 8 })
      await bid(30, 4)
      const [contracts, ledgers, events] = await snapshot()
      expect(contracts.find(c => c.playerId === 'b')).toMatchObject({ salary: 23, yearsTotal: 4, source: 'waiver_bid' }) // 30 less 24%, rounded up
      expect(ledgers.map(l => l.capSpace)).toEqual([60, 77, 77, 77])
      expect(events[0].metadata).toMatchObject({ bid: 30, salary: 23, years: 4 })
    })

    it.each([0, 5, 2.5, NaN])('refuses %s contract years and keeps the books', async years => {
      const before = await snapshot()
      await expect(bid(10, years)).rejects.toThrow('1 to 4 seasons')
      expect(await snapshot()).toEqual(before)
    })

    it('refuses a long bid that breaks a later season even though this season fits', async () => {
      await sign('future', 90, 1, season + 2)
      await expect(bid(20, 3)).rejects.toThrow(String(season + 2))
      await bid(20, 2)
      expect(await space(season + 1)).toBe(80)
    })

    it('holds the auction reserve until every draft is finished', async () => {
      await rules({ auctionHoldback: 50, holdbackUntilDraftsFinish: true })
      const draft = await prisma.draftSession.create({ data: { leagueId, draftType: 'snake', status: 'pre_draft', rounds: 4, teamCount: 2, slotOrder: [] } })
      await expect(bid(34)).rejects.toThrow('held back')
      await prisma.draftSession.update({ where: { id: draft.id }, data: { status: 'completed' } })
      await bid(34)
      expect(await space(season)).toBe(49)
    })

    it('charges a practice-squad player the league rate this season only, and a promotion must fit', async () => {
      await rules({ practiceSquadCapPercent: 25 })
      await rookie({ salary: 90, yearSigned: season, yearsTotal: 2, contractYear: 1 })
      const move = (from: string[], to: string[], enforce = true) => prisma.$transaction(async tx => {
        await tx.roster.update({ where: { id: rosterId }, data: { playerData: squad(to) } })
        const refusal = await settlePracticeSquadMove(tx, leagueId, rosterId, squad(from), squad(to), enforce)
        if (refusal) throw new Error(refusal)
      })
      await move([], ['rookie'])
      expect(await space(season)).toBe(60) // 103 less 20 less a quarter of 90, rounded up
      await addCapAdjustment(leagueId, { requestId: randomUUID(), rosterId, amount: 1, capYear: season + 1, reason: 'Reprice' }, commissioner)
      expect(await space(season + 1)).toBe(9) // next season counts all 90
      const before = await snapshot()
      await expect(move(['rookie'], [])).rejects.toThrow('adds $67')
      expect(await snapshot()).toEqual(before)
      await expect(move(['rookie'], [], false)).rejects.toThrow('adds $67')
      expect(await space(season)).toBe(60)
    })

    it('trades a practice-squad player at full salary to the team receiving them', async () => {
      await rules({ practiceSquadCapPercent: 25 })
      await prisma.roster.update({ where: { id: rosterId }, data: { playerData: squad(['rookie']) } })
      const contract = await rookie({ salary: 40, yearSigned: season, yearsTotal: 1, contractYear: 1 })
      const check = await validateTradeCap(leagueId, { fromRosterId: rosterId, toRosterId: rival,
        movingToReceiver: [{ playerId: 'rookie', contractId: contract.id, salary: 40 }], movingToSender: [] } as never)
      expect(check).toMatchObject({ fromCapHitDelta: -10, toCapHitDelta: 40, fromLegal: true, toLegal: true })
      await prisma.$transaction(tx => settleTradeContracts(tx, leagueId, [rosterId, rival], [{ playerId: 'rookie', fromRosterId: rosterId, toRosterId: rival }]))
      expect([await space(season), await space(season, rival)]).toEqual([83, 60])
    })

    it('uses the league dead-money rates', async () => {
      await rules({ deadMoneyCurrentPercent: 50 })
      expect(await applyCut(leagueId, original, season, owner)).toEqual({ ok: true })
      expect((await snapshot())[0][0].deadMoneyRemaining).toEqual({ [season]: 10 })
      expect(await space(season)).toBe(93)
    })

    it('closes extensions at the deadline', async () => {
      await rules({ extensionWindowEndsAt: new Date(Date.now() - 1000) })
      const before = await snapshot()
      expect(await applyExtension(leagueId, original, 1, 30, owner)).toMatchObject({ ok: false, error: 'The extension deadline has passed' })
      expect(await snapshot()).toEqual(before)
      await rules({ extensionWindowEndsAt: new Date(Date.now() + 60_000) })
      expect(await applyExtension(leagueId, original, 1, 30, owner)).toEqual({ ok: true })
    })

    describe('rookie option', () => {
      beforeEach(() => rules({ rookieOptionEnabled: true, capGrowthPercent: 5 }))

      it('adds exactly one season once, leaves the extension alone and carries through renewal', async () => {
        const { id } = await rookie()
        const results = await Promise.all([applyRookieOption(leagueId, id, owner), applyRookieOption(leagueId, id, owner)])
        expect(results.filter(r => r.ok)).toHaveLength(1)
        const options = await prisma.playerContract.findMany({ where: { configId, source: 'rookie_option' } })
        expect(options).toEqual([expect.objectContaining({ salary: 11, yearSigned: season + 1, yearsTotal: 1, status: 'option_exercised', rosterId })])
        expect(await space(season + 1)).toBe(94)
        expect(await applyFranchiseTag(leagueId, id, owner)).toMatchObject({ ok: false })
        expect(await applyExtension(leagueId, id, 1, 30, owner)).toMatchObject({ ok: false })
        expect(await applyExtension(leagueId, original, 1, 30, owner)).toEqual({ ok: true })
        await prisma.roster.update({ where: { id: rosterId }, data: { playerData: { players: ['a', 'rookie'] } } })
        await prisma.$transaction(async tx => {
          await applySalaryCapRenewal(tx, leagueId, season, season + 1)
          await tx.league.update({ where: { id: leagueId }, data: { season: season + 1 } })
        }, { timeout: 30000 })
        expect((await prisma.roster.findUnique({ where: { id: rosterId } }))?.playerData).toMatchObject({ players: ['a', 'rookie'] })
        expect((await prisma.playerContract.findUnique({ where: { id } }))?.status).toBe('expired')
        expect((await prisma.playerContract.findUnique({ where: { id: options[0].id } }))?.status).toBe('option_exercised')
      })

      it.each([
        ['a veteran from a snake startup', { metadata: { rookieDraft: false } }, owner, 400],
        ['a rookie with seasons left', { yearsTotal: 4 }, owner, 400],
        ['another manager', {}, other, 403],
        ['a league with options off', {}, owner, 400],
      ])('refuses %s', async (label, data, actor, status) => {
        if (label.startsWith('a league')) await rules({ rookieOptionEnabled: false })
        const { id } = await rookie(data)
        const before = await snapshot()
        expect(await applyRookieOption(leagueId, id, actor)).toMatchObject({ ok: false, status })
        expect(await snapshot()).toEqual(before)
      })

      it('refuses an option next season cannot hold, and rolls back a late failure', async () => {
        const { id } = await rookie()
        await sign('big', 100, 1, season + 1)
        expect(await applyRookieOption(leagueId, id, owner)).toMatchObject({ error: expect.stringContaining(String(season + 1)) })
        await prisma.playerContract.deleteMany({ where: { configId, playerId: 'big' } })
        const before = await snapshot()
        state.failAfterEvent = true
        await expect(applyRookieOption(leagueId, id, owner)).rejects.toThrow('Injected failure')
        expect(await snapshot()).toEqual(before)
      })

      it('leaves with the player on a cut and moves with them in a trade', async () => {
        const { id } = await rookie()
        expect(await applyRookieOption(leagueId, id, owner)).toEqual({ ok: true })
        await prisma.$transaction(tx => settleTradeContracts(tx, leagueId, [rosterId, rival], [{ playerId: 'rookie', fromRosterId: rosterId, toRosterId: rival }]))
        expect(await prisma.playerContract.findMany({ where: { configId, playerId: 'rookie', rosterId: rival } })).toHaveLength(2)
        expect([await space(season + 1), await space(season + 1, rival)]).toEqual([105, 94])
        await prisma.roster.update({ where: { id: rival }, data: { playerData: { players: ['rookie'] } } })
        expect(await applyCut(leagueId, id, season, other)).toEqual({ ok: true })
        expect((await prisma.playerContract.findFirst({ where: { configId, source: 'rookie_option' } }))?.status).toBe('expired')
        expect(await space(season + 1, rival)).toBe(105)
      })
    })

    describe('commissioner adjustments', () => {
      const request = (over: Record<string, unknown> = {}) => ({ requestId: randomUUID(), rosterId, amount: 12, capYear: season, reason: 'Missed lineup', ...over })

      it('books a charge once across retries, then undoes it once, keeping both records', async () => {
        const input = request()
        const results = await Promise.all([1, 2, 3].map(() => addCapAdjustment(leagueId, input, commissioner)))
        expect(results.some(r => r.ok)).toBe(true)
        expect(await addCapAdjustment(leagueId, input, commissioner)).toEqual({ ok: true })
        expect(await space(season)).toBe(71)
        expect(await addCapAdjustment(leagueId, { ...input, amount: 13 }, commissioner)).toMatchObject({ status: 409 })
        expect(await reverseCapAdjustment(leagueId, input.requestId, commissioner)).toEqual({ ok: true })
        expect(await reverseCapAdjustment(leagueId, input.requestId, commissioner)).toEqual({ ok: true })
        expect(await space(season)).toBe(83)
        const [, , events] = await snapshot()
        expect(events.map(e => e.eventType).sort()).toEqual(['cap_adjustment', 'cap_adjustment_reversed'])
        expect(events.find(e => e.eventType === 'cap_adjustment')?.metadata).toMatchObject({ by: commissioner, reason: 'Missed lineup', amount: 12, capYear: season })
      })

      it('credits space, and a team holding a credit can still trade', async () => {
        expect(await addCapAdjustment(leagueId, request({ amount: -10, reason: 'Retired player' }), commissioner)).toEqual({ ok: true })
        expect(await space(season)).toBe(93)
        await prisma.$transaction(tx => settleTradeContracts(tx, leagueId, [rosterId, rival], [{ playerId: 'a', fromRosterId: rosterId, toRosterId: rival }]))
        expect(await space(season)).toBe(113)
      })

      it.each([
        ['no reason', { reason: ' ' }], ['a zero amount', { amount: 0 }], ['cents', { amount: 1.5 }], ['more than the cap', { amount: 101 }],
        ['a past season', { capYear: season - 1 }], ['a season too far ahead', { capYear: season + 5 }], ['a team elsewhere', { rosterId: 'nope' }], ['no request id', { requestId: 'x' }],
      ])('refuses %s', async (_label, over) => {
        const before = await snapshot()
        expect((await addCapAdjustment(leagueId, request(over), commissioner)).ok).toBe(false)
        expect(await snapshot()).toEqual(before)
      })
    })

    it('sells an auction player on the winning bidder’s years and refunds the discounted salary on undo', async () => {
      await rules({ bidDiscountPercentPerYear: 8, startupDraftType: 'auction' })
      await prisma.draftSession.create({ data: { leagueId, draftType: 'auction', status: 'in_progress', rounds: 3, teamCount: 1,
        slotOrder: [{ slot: 1, rosterId, displayName: 'Team' }], auctionBudgets: { [rosterId]: 50 }, timerEndAt: new Date(0), timerSeconds: 30,
        auctionState: { nominationOrderIndex: 0, currentBidderRosterId: rosterId, currentBid: 25, currentBidYears: 4,
          currentNomination: { playerName: 'Auction Player', playerId: 'auction-player', position: 'WR', team: null } } } })
      const { resolveAuctionWin } = await import('@/lib/live-draft-engine/auction/AuctionEngine')
      expect((await resolveAuctionWin(leagueId, { force: true })).success).toBe(true)
      const room = async () => prisma.draftSession.findFirst({ where: { leagueId }, include: { picks: true } })
      const sold = (await snapshot())[0].find(c => c.playerId === 'auction-player')
      expect(sold).toMatchObject({ salary: 19, yearsTotal: 4 })
      expect(await room()).toMatchObject({ auctionBudgets: { [rosterId]: 31 }, picks: [expect.objectContaining({ amount: 25 })] })
      expect((await room())?.auctionState).not.toHaveProperty('currentBidYears')
      const { undoLastPick } = await import('@/lib/live-draft-engine/DraftSessionService')
      expect(await undoLastPick(leagueId)).toBe(true)
      expect((await room())?.auctionBudgets).toEqual({ [rosterId]: 50 })
      expect((await snapshot())[0].map(c => c.id)).toEqual([original])
    })
  })

  it.each(['same', 'different'])('allows only one parallel extension on %s contracts for one team', async kind => {
    if (kind === 'different') await prisma.salaryCapTeamLedger.deleteMany({ where: { configId } })
    const second = kind === 'same' ? original : (await sign('c', 10)).id
    const results = await Promise.all([original, second].map(id => applyExtension(leagueId, id, 2, 25, owner)))
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect([400, 409]).toContain(results.find(r => !r.ok)?.status)
    const [contracts, ledgers, events] = await snapshot()
    const replacements = contracts.filter(c => c.source === 'extension')
    expect(replacements).toHaveLength(1)
    expect(replacements[0]).toMatchObject({ status: 'active', yearSigned: season, yearsTotal: 3 })
    expect(contracts.filter(c => c.status === 'expired')).toHaveLength(1)
    expect(events).toHaveLength(1)
    expect(events[0].metadata).toMatchObject({ rosterId, capYear: season, newContractId: replacements[0].id })
    expect(ledgers.map(l => l.capSpace)).toEqual([(kind === 'same' ? 103 : 100) - contracts.filter(c => c.status === 'active').reduce((s, c) => s + c.salary, 0), 75, 75])
  })

  it('checks actor, price, term, and the recorded season even for commissioner overrides', async () => {
    await prisma.salaryCapLeagueConfig.update({ where: { id: configId }, data: { contractMinYears: 3, minimumSalary: 26 } })
    await prisma.salaryCapEventLog.create({ data: { leagueId, configId, eventType: 'contract_extended', metadata: { rosterId, capYear: season - 1 } } })
    const before = await snapshot()
    expect(await applyExtension(leagueId, original, 2, 26, other)).toMatchObject({ status: 403 })
    expect(await applyExtension(leagueId, original, 2, 25, owner)).toMatchObject({ status: 400 })
    expect(await applyExtension(leagueId, original, 1, 26, commissioner)).toMatchObject({ status: 400 })
    expect(await snapshot()).toEqual(before)
    expect(await applyExtension(leagueId, original, 2, 26, commissioner)).toEqual({ ok: true })
    const second = await sign('c', 30)
    expect(await applyExtension(leagueId, second.id, 2, 35, commissioner)).toMatchObject({ error: expect.stringMatching(/already used/) })
  })

  it('rolls back all writes even after the final event has been inserted', async () => {
    const before = await snapshot()
    state.failAfterEvent = true
    await expect(applyExtension(leagueId, original, 1, 32, owner)).rejects.toThrow('Injected failure')
    expect(await snapshot()).toEqual(before)
    await expect(acquire(30, 'a')).rejects.toThrow('Injected failure')
    expect(await snapshot()).toEqual(before)
  })

  it('counts dead money against future extensions and multi-year waiver bids', async () => {
    await prisma.salaryCapLeagueConfig.update({ where: { id: configId }, data: { contractMinYears: 2 } })
    const old = await sign('old', 80)
    await prisma.playerContract.update({ where: { id: old.id }, data: { status: 'cut', deadMoneyRemaining: { [season + 1]: 80 } } })
    const before = await snapshot()
    expect(await applyExtension(leagueId, original, 1, 21, owner)).toMatchObject({ error: expect.stringContaining('2032') })
    await expect(acquire(21, 'a')).rejects.toThrow('2032')
    expect(await snapshot()).toEqual(before)
    await acquire(null)
    const [contracts, ledgers, events] = await snapshot()
    expect(contracts.find(c => c.playerId === 'b')).toMatchObject({ yearsTotal: 2, salary: 5, source: 'free_agent' })
    expect(ledgers.map(l => l.capSpace)).toEqual([78, 15])
    expect(events[0].eventType).toBe('contract_signed')
  })

  it('releases a scheduled tag and updates both seasons when the player is cut', async () => {
    expect(await applyFranchiseTag(leagueId, original, owner)).toEqual({ ok: true })
    expect((await snapshot())[1].map(l => l.capSpace)).toEqual([83, 80])
    expect(await applyCut(leagueId, original, season, owner)).toEqual({ ok: true })
    const [contracts, ledgers, events, roster] = await snapshot()
    expect(contracts.find(c => c.status === 'tagged')).toBeUndefined()
    expect(ledgers.map(l => [l.totalCapHit, l.deadMoneyHit, l.capSpace])).toEqual([[0, 20, 83], [0, 0, 100]])
    expect(events).toHaveLength(2)
    expect(roster?.playerData).toMatchObject({ players: [] })
  })

  it('renews two seasons, rolls back on failure and ignores concurrent and delayed retries', async () => {
    const renew = (year: number) => prisma.$transaction(async tx => {
      const result = await applySalaryCapRenewal(tx, leagueId, year, year + 1)
      if (result) await tx.league.update({ where: { id: leagueId }, data: { season: year + 1 } })
      return result
    }, { timeout: 30000 })
    await sign('stays', 75, 2)
    const initial = await snapshot()
    state.failAfterEvent = true
    await expect(renew(season)).rejects.toThrow('Injected failure')
    state.failAfterEvent = false
    expect(await snapshot()).toEqual(initial)
    const first = await Promise.all([renew(season), renew(season)])
    expect(first.filter(Boolean)).toHaveLength(1)
    expect(first.find(Boolean)?.expired.map(c => c.playerId)).toEqual(['a'])
    const afterFirst = await snapshot()
    expect(afterFirst[1]).toContainEqual(expect.objectContaining({
      rosterId, capYear: season + 1, rolloverUsed: 8, totalCapHit: 75, capSpace: 33,
    }))
    expect((await renew(season + 1))?.expired.map(c => c.playerId)).toEqual(['stays'])
    const final = await snapshot()
    expect(final[1]).toContainEqual(expect.objectContaining({
      rosterId, capYear: season + 2, rolloverUsed: 25, totalCapHit: 0, capSpace: 125,
    }))
    expect(final[2].filter(e => e.eventType === 'salary_cap_renewed')).toHaveLength(2)
    expect(await renew(season + 1)).toBeNull()
    expect(await renew(season)).toBeNull()
    await runRolloverPhase(leagueId, season)
    expect(await snapshot()).toEqual(final)
  })

  it('applies only the capped surplus on rollover and leaves a single receipt on retry', async () => {
    expect(await applyExtension(leagueId, original, 1, 30, owner)).toEqual({ ok: true })
    await runRolloverPhase(leagueId, season)
    await runRolloverPhase(leagueId, season)
    const [, ledgers, events] = await snapshot()
    expect(ledgers[1]).toMatchObject({ capYear: season + 1, rolloverUsed: 25, totalCapHit: 30, capSpace: 95 })
    expect(events.filter(e => e.eventType === 'offseason_rollover')).toHaveLength(1)
  })

  it('restores every released year when replacing a multi-year contract through waivers', async () => {
    await prisma.playerContract.update({ where: { id: original }, data: { yearsTotal: 3 } })
    await acquire(15, 'a')
    const [contracts, ledgers, events] = await snapshot()
    expect(contracts.find(c => c.playerId === 'b')).toMatchObject({ status: 'active', salary: 15, source: 'waiver_bid' })
    expect(ledgers.map(l => [l.totalCapHit, l.deadMoneyHit, l.capSpace])).toEqual([[15, 20, 68], [0, 10, 90], [0, 0, 100]])
    expect(events.map(e => e.eventType).sort()).toEqual(['contract_cut', 'contract_signed'])
  })

  it('refuses a wrong seller or a future overage without moving trade ownership or ledger balances', async () => {
    await prisma.playerContract.update({ where: { id: original }, data: { yearsTotal: 2 } })
    await sign('b', 81, 1, season + 1, rival)
    const trade = (fromRosterId: string, toRosterId: string) => prisma.$transaction(tx =>
      settleTradeContracts(tx, leagueId, [rosterId, rival], [{ playerId: 'a', fromRosterId, toRosterId }]),
    { isolationLevel: 'Serializable' })
    const before = await snapshot()
    await expect(trade(rival, rosterId)).rejects.toThrow('exactly one')
    await expect(trade(rosterId, rival)).rejects.toThrow('2032')
    expect(await snapshot()).toEqual(before)
  })
})
