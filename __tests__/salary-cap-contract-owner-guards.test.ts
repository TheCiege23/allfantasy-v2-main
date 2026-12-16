import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ db: {} as Record<string, unknown>, config: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: mocks.db }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ getSalaryCapConfig: mocks.config }))
import { applyCut, computeDeadMoney } from '@/lib/salary-cap/DeadMoneyService'
import { applyExtension } from '@/lib/salary-cap/ExtensionService'
import { applyFranchiseTag, getFranchiseTagEligibility } from '@/lib/salary-cap/FranchiseTagService'

const rules = { leagueId: 'L', configId: 'cfg', season: 2026, extensionsEnabled: true,
  contractMaxYears: 4, startupCap: 250, capGrowthPercent: 5, offseasonPhase: 'expiration', franchiseTagEnabled: true, deadMoneyEnabled: true, deadMoneyPercentPerYear: 50 }

const original = () => ({ id: 'contract', leagueId: 'L', configId: 'cfg', rosterId: 'a', playerId: 'p',
  playerName: 'Player', position: 'RB', salary: 20, yearSigned: 2026, yearsTotal: 1, contractYear: 1,
  status: 'active', deadMoneyRemaining: null, updatedAt: new Date('2026-01-01T00:00:00Z') })

function world() {
  const state = { contracts: [original()], events: [] as unknown[],
    rosters: [{ id: 'a', leagueId: 'L', platformUserId: 'owner', playerData: {} as Record<string, unknown> },
      { id: 'b', leagueId: 'L', platformUserId: 'other', playerData: {} as Record<string, unknown> }],
    teams: [] as Array<{ id: string; leagueId: string; externalId: string; platformUserId: string;
      claimedByUserId: string; role: string; isCommissioner: boolean }> }
  const db = {
    league: { findFirst: vi.fn(async ({ where }) => where.id === 'L' ? { userId: 'commissioner' } : null) },
    leagueTeam: {
      findFirst: vi.fn(async ({ where }) => state.teams.find(t => t.leagueId === where.leagueId
        && t.claimedByUserId === where.claimedByUserId && t.isCommissioner && t.role !== 'viewer') ?? null),
      findMany: vi.fn(async () => structuredClone(state.teams)),
    },
    roster: { findFirst: vi.fn(async ({ where }) => structuredClone(state.rosters.find(r => r.id === where.id && r.leagueId === where.leagueId) ?? null)) },
    playerContract: {
      findFirst: vi.fn(async ({ where }) => structuredClone(state.contracts.find(c => c.id === where.id
        && c.leagueId === where.leagueId && c.configId === where.configId && (!where.rosterId || c.rosterId === where.rosterId)) ?? null)),
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async ({ where, data }) => {
        const contract = state.contracts.find(c => c.id === where.id && c.rosterId === where.rosterId
          && c.status === where.status && c.updatedAt.getTime() === where.updatedAt.getTime())
        if (!contract) return { count: 0 }
        Object.assign(contract, data)
        return { count: 1 }
      }),
      create: vi.fn(async ({ data }) => { state.contracts.push({ ...original(), ...data, id: 'extension' }); return data }),
    },
    salaryCapTeamLedger: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
    salaryCapEventLog: { count: vi.fn(async () => 0), create: vi.fn(async ({ data }) => { state.events.push(data); return data }) },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>, _options?: unknown) => {
      const before = structuredClone(state)
      try { return await fn(db) } catch (error) { Object.assign(state, before); throw error }
    }),
  }
  Object.assign(mocks.db, db)
  return { db, state }
}
const actions = [
  ['cut', (actor: string) => applyCut('L', 'contract', 2026, actor)],
  ['extension', (actor: string) => applyExtension('L', 'contract', 2, 30, actor)],
  ['tag', (actor: string) => applyFranchiseTag('L', 'contract', actor)],
] as const

beforeEach(() => { vi.clearAllMocks(); mocks.config.mockResolvedValue(rules) })

describe('salary contract mutation ownership', () => {
  it.each(actions)('rejects another manager’s %s without writing', async (_name, action) => {
    const { db } = world()
    expect(await action('other')).toMatchObject({ ok: false, status: 403 })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
    expect(db.playerContract.create).not.toHaveBeenCalled()
    expect(db.salaryCapEventLog.create).not.toHaveBeenCalled()
  })

  it.each(actions)('allows the native owner to %s', async (_name, action) => {
    const { db } = world()
    expect(await action('owner')).toEqual({ ok: true })
    expect(db.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable', timeout: 20_000 })
    expect(db.playerContract.updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'contract', leagueId: 'L', configId: 'cfg', rosterId: 'a', status: 'active', updatedAt: original().updatedAt,
    })
  })

  it.each(actions)('allows the league commissioner to %s', async (_name, action) => {
    world()
    expect(await action('commissioner')).toEqual({ ok: true })
  })

  it.each(actions)('rejects stale ownership after a trade before %s', async (_name, action) => {
    const { db, state } = world()
    state.contracts[0].rosterId = 'b'
    expect(await action('owner')).toMatchObject({ ok: false, status: 403 })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it.each(actions)('returns a conflict when the guarded %s write lost its version', async (_name, action) => {
    const { db } = world()
    db.playerContract.updateMany.mockResolvedValue({ count: 0 })
    expect(await action('owner')).toMatchObject({ ok: false, status: 409 })
    expect(db.playerContract.create).not.toHaveBeenCalled()
    expect(db.salaryCapEventLog.create).not.toHaveBeenCalled()
  })

  it('accepts a claimed provider owner through the roster’s durable source identity', async () => {
    const { state } = world()
    state.rosters[0].platformUserId = 'unresolved-platform-owner'
    state.rosters[0].playerData.source_manager_id = 'platform-owner'
    state.teams.push({ id: 'team', leagueId: 'L', externalId: '1', platformUserId: 'platform-owner',
      claimedByUserId: 'claimant', role: 'member', isCommissioner: false })
    expect(await applyCut('L', 'contract', 2026, 'claimant')).toEqual({ ok: true })
  })

  it('rejects a viewer claim even when its provider identity matches', async () => {
    const { state } = world()
    state.rosters[0].platformUserId = 'platform-owner'
    state.rosters[0].playerData.source_manager_id = 'platform-owner'
    state.teams.push({ id: 'team', leagueId: 'L', externalId: '1', platformUserId: 'platform-owner',
      claimedByUserId: 'viewer', role: 'viewer', isCommissioner: false })
    expect(await applyCut('L', 'contract', 2026, 'viewer')).toMatchObject({ ok: false, status: 403 })
  })

  it('does not authorize a provider claim in another league', async () => {
    const { state } = world()
    state.rosters[0].platformUserId = 'platform-owner'
    state.rosters[0].playerData.source_manager_id = 'platform-owner'
    state.teams.push({ id: 'a', leagueId: 'elsewhere', externalId: 'a', platformUserId: 'platform-owner',
      claimedByUserId: 'claimant', role: 'member', isCommissioner: false })
    expect(await applyCut('L', 'contract', 2026, 'claimant')).toMatchObject({ ok: false, status: 403 })
  })

  it('keeps an active contract when creating its extension fails', async () => {
    const { db, state } = world()
    db.playerContract.create.mockRejectedValue(new Error('insert failed'))
    await expect(applyExtension('L', 'contract', 2, 30, 'owner')).rejects.toThrow('insert failed')
    expect(state.contracts).toEqual([original()])
  })

  it('rolls back a cut if its event cannot be recorded', async () => {
    const { db, state } = world()
    db.salaryCapEventLog.create.mockRejectedValue(new Error('event failed'))
    await expect(applyCut('L', 'contract', 2026, 'owner')).rejects.toThrow('event failed')
    expect(state.contracts).toEqual([original()])
  })

  it.each([NaN, Infinity, 1.5])('rejects invalid extension years %s without expiring the original', async newYears => {
    const { db } = world()
    expect(await applyExtension('L', 'contract', newYears, 30, 'owner')).toMatchObject({ ok: false, status: 400 })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it.each([NaN, Infinity, 30.5])('rejects invalid extension salary %s', async newSalary => {
    const { db } = world()
    expect(await applyExtension('L', 'contract', 2, newSalary, 'owner')).toMatchObject({ ok: false, status: 400 })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it('charges salary this year and groups all future dead money into one charge', () => {
    const config = { deadMoneyEnabled: true, deadMoneyPercentPerYear: 25 } as Parameters<typeof computeDeadMoney>[0]
    expect(computeDeadMoney(config, 20, 3, 2026)).toEqual({ 2026: 20, 2027: 10 })
    expect(computeDeadMoney(config, 5, 2, 2026, true)).toEqual({ 2026: 2 })
    expect(computeDeadMoney(config, 20, 1, 2026)).toEqual({ 2026: 20 })
  })

  it('prices the tag from the eight positional salaries and leaves the current salary intact', async () => {
    const { db, state } = world()
    const market = [45, 40, 38, 35, 32, 30, 28, 26, 25].map(salary => ({ salary, yearSigned: 2026, yearsTotal: 1 }))
    db.playerContract.findMany.mockResolvedValueOnce(market as never)
    expect(await getFranchiseTagEligibility('L', 'a', 'contract')).toMatchObject({ eligible: true, tagCost: 34 })
    db.playerContract.findMany.mockResolvedValueOnce(market as never)
    expect(await applyFranchiseTag('L', 'contract', 'owner')).toEqual({ ok: true })
    expect(state.contracts[0]).toMatchObject({ salary: 20, yearSigned: 2026, status: 'active' })
    expect(state.contracts[1]).toMatchObject({ salary: 34, yearSigned: 2027, yearsTotal: 1, status: 'tagged' })
  })

  it('prevents backdating dead money into a different season', async () => {
    const { db } = world()
    expect(await applyCut('L', 'contract', 2020, 'owner')).toMatchObject({ ok: false, status: 400 })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })
})

describe('extension rules (2026-12 audit)', () => {
  it('adds seasons instead of replacing the final one, and logs the extension', async () => {
    const { db, state } = world()
    expect(await applyExtension('L', 'contract', 2, 30, 'owner')).toEqual({ ok: true })
    // 2026 was the final season; two added seasons means the contract now runs 2026-2028.
    expect(db.playerContract.create.mock.calls[0][0].data).toMatchObject({ yearSigned: 2026, yearsTotal: 3, salary: 30, source: 'extension' })
    expect(state.events).toEqual([expect.objectContaining({
      eventType: 'contract_extended', metadata: expect.objectContaining({ rosterId: 'a', capYear: 2026, addedYears: 2 }),
    })])
  })

  it('enforces a league minimum above the default extension price', async () => {
    const { db } = world()
    mocks.config.mockResolvedValue({ ...rules, minimumSalary: 35 })
    expect(await applyExtension('L', 'contract', 2, 30, 'owner')).toMatchObject({ ok: false, error: 'Salary must be at least 35' })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it('allows one extension per team per season', async () => {
    const { db } = world()
    db.salaryCapEventLog.count.mockResolvedValue(1)
    expect(await applyExtension('L', 'contract', 2, 30, 'owner')).toMatchObject({ ok: false, error: expect.stringMatching(/already used/) })
    expect(db.salaryCapEventLog.count.mock.calls[0][0].where).toMatchObject({ eventType: 'contract_extended', configId: 'cfg' })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it('refuses an extension that puts the team over the cap in a later season, naming the season', async () => {
    const { db } = world()
    mocks.config.mockResolvedValue({ ...rules, capStartYear: 2026 })
    // $240 already committed for 2027; cap then is floor(250 * 1.05) = 262, and 240 + 30 > 262.
    db.playerContract.findMany.mockImplementation(async ({ where }: { where: { status: unknown } }) =>
      where.status === 'cut' ? [] : [{ salary: 240, yearSigned: 2027, yearsTotal: 1 }])
    expect(await applyExtension('L', 'contract', 2, 30, 'owner')).toMatchObject({ ok: false, error: expect.stringMatching(/\$8 over the 2027 cap/) })
    expect(db.playerContract.updateMany).not.toHaveBeenCalled()
  })

  it('never extends past the longest contract the league allows', async () => {
    world()
    mocks.config.mockResolvedValue({ ...rules, contractMaxYears: 2 })
    expect(await applyExtension('L', 'contract', 2, 30, 'owner')).toMatchObject({ ok: false, error: 'Years must be 1-1' })
    expect(await applyExtension('L', 'contract', 1, 30, 'owner')).toEqual({ ok: true })
  })
})
