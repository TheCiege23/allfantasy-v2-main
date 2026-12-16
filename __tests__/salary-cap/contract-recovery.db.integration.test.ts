// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { applyExtension } from '@/lib/salary-cap/ExtensionService'
import { applyCut } from '@/lib/salary-cap/DeadMoneyService'
import { applyFranchiseTag } from '@/lib/salary-cap/FranchiseTagService'
import { settleSalaryCapAcquisition } from '@/lib/salary-cap/ContractBidService'
import { runRolloverPhase } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'
import { settleTradeContracts } from '@/lib/salary-cap/TradeContractSettlement'

const state = vi.hoisted(() => ({
  enabled: process.env.RUN_SALARY_CAP_RECOVERY_DB === '1',
  failAfterEvent: false,
}))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayerByLeagueId: async () => null }))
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
    prisma.salaryCapTeamLedger.findMany({ where: { configId }, orderBy: { capYear: 'asc' } }),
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
    await prisma.salaryCapLeagueConfig.deleteMany({ where: { leagueId } })
    await prisma.roster.deleteMany({ where: { leagueId } })
    await prisma.league.deleteMany({ where: { id: leagueId } })
  })
  afterAll(async () => {
    await prisma.appUser.deleteMany({ where: { id: { in: [commissioner, owner, other] } } })
    await prisma.tenant.deleteMany({ where: { id: tenantId } })
    await prisma.$disconnect()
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
