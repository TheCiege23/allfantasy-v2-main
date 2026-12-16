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

const state = vi.hoisted(() => ({
  enabled: process.env.RUN_SALARY_CAP_RECOVERY_DB === '1',
  failAfterEvent: false,
}))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayerByLeagueId: async () => null }))
// Deliberately bypass the outer lock to test the database race. Keep post-commit work off the network.
vi.mock('@/lib/draft/draftLock', () => ({ withAuctionLock: async (_id: string, run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: async () => null, validateSeasonDraftPlayer: async () => null }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: async () => null }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/live-draft-engine/offlineDraft', () => ({ isOfflineDraft: async () => false }))
vi.mock('@/server/services/leagueLifecycleService', () => ({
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
  afterEach(async () => {
    state.failAfterEvent = false
    await prisma.leagueAuditLog.deleteMany({ where: { leagueId } })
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

  describe('startup auction sales', () => {
    const lot = (playerId: string | null = 'auction-player', currentBid = 25) => ({
      nominationOrderIndex: 0, currentBidderRosterId: rosterId, currentBid,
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
