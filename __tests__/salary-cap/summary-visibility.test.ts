// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import { buildSalaryCapAIContext } from '@/lib/salary-cap/ai/SalaryCapAIContext'
import { GET } from '@/app/api/leagues/[leagueId]/salary-cap/summary/route'
import { loadSalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubReads'

const auth = vi.hoisted(() => ({ user: 'private-a', allowed: true, roster: 'a' as string | null }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: auth.user } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', async () => ({ prisma: (await import('../helpers/inMemoryPrisma')).inMemoryPrisma.client }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: async () => false }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: async () => false }))
vi.mock('@/lib/live-draft-engine/auth', () => ({
  canAccessLeagueDraft: async () => auth.allowed,
  getCurrentUserRosterIdForLeague: async () => auth.roster,
}))

const db = inMemoryPrisma.client
const leagueId = 'salary'
const read = () => GET({} as never, { params: Promise.resolve({ leagueId }) })
const scope = { leagueId, configId: 'cfg' }

describe('salary cap member summary', () => {
  beforeEach(async () => {
    inMemoryPrisma.reset()
    Object.assign(auth, { user: 'private-a', allowed: true, roster: 'a' })
    await db.league.create({ data: { id: leagueId, leagueType: 'salary_cap', platform: 'allfantasy',
      sport: 'NFL', season: 2031, settings: { capStartYear: 2030 } } })
    await db.salaryCapLeagueConfig.create({ data: { id: scope.configId, leagueId, startupCap: 100, capGrowthPercent: 5,
      contractMaxYears: 6, contractMinYears: 1, minimumSalary: 2, extensionsEnabled: true, rolloverEnabled: true,
      rolloverMax: 25, franchiseTagEnabled: true, offseasonPhase: 'tag' } })
    for (const id of ['a', 'b']) {
      await db.roster.create({ data: { leagueId, id, platformUserId: 'private-' + id } })
      await db.leagueTeam.create({ data: { leagueId, id: 'team-' + id, teamName: 'Club ' + id, platformUserId: 'private-' + id } })
      await db.playerContract.create({ data: { ...scope, id, rosterId: id, playerId: 'p-' + id, yearSigned: 2031,
        yearsTotal: 1, status: 'active', salary: 20, source: 'auction' } })
    }
    await db.playerContract.create({ data: { ...scope, id: 'old', rosterId: 'a', status: 'cut', deadMoneyRemaining: { 2031: 3, 2032: 7 } } })
    await db.playerContract.create({ data: { ...scope, id: 'future', rosterId: 'a', status: 'tagged', yearSigned: 2032, yearsTotal: 1, salary: 25 } })
    await db.playerContract.create({ data: { ...scope, leagueId: 'other', id: 'private-foreign', rosterId: 'b',
      status: 'active', salary: 45, yearSigned: 2031, yearsTotal: 3 } })
    await db.salaryCapTeamLedger.create({ data: { ...scope, rosterId: 'a', capYear: 2031, rolloverUsed: 8, capSpace: 999 } })
    await db.salaryCapEventLog.create({ data: { ...scope, eventType: 'contract_cut', metadata: { user: 'private-a' } } })
  })

  it('requires a signed-in member', async () => {
    auth.user = ''
    expect((await read()).status).toBe(401)
    auth.user = 'viewer'
    auth.allowed = false
    expect((await read()).status).toBe(403)
  })

  it('separates public terms from actions and computes five seasons without touching the ledger', async () => {
    const data = await (await read()).json()
    expect(JSON.stringify(data)).not.toContain('private-')
    expect(data.leagueTeams).toMatchObject([
      { teamName: 'Club a', contracts: [{ id: 'a' }] }, { teamName: 'Club b', contracts: [{ id: 'b' }] },
    ])
    expect(data.leagueTeams[0].contracts[0]).not.toHaveProperty('extension')
    expect(data.contracts).toMatchObject([{ id: 'a', canPreviewTag: true, extension: { extensionPrice: 21 } }])
    expect(data.ledger).toMatchObject({ capSpace: 90, totalCapHit: 20, deadMoneyHit: 3, rolloverUsed: 8 })
    expect(data.futureProjection).toHaveLength(5)
    expect(data.bidProjection).toHaveLength(6)
    expect(data.futureProjection[1]).toMatchObject({ capYear: 2032, projectedSpace: 78, contractCount: 1 })
    expect(data.futureProjection[4].capYear).toBe(2035)
    const context = await buildSalaryCapAIContext({ leagueId, userId: auth.user, type: 'cap_health' })
    expect(context?.futureProjection).toEqual(data.futureProjection)
    expect(context?.contracts).toHaveLength(1)
    expect(inMemoryPrisma.table('salaryCapTeamLedger')).toMatchObject([{ capSpace: 999 }])
  })

  it('keeps a read-only viewer out of management controls even with a selected team', async () => {
    auth.user = 'viewer'
    expect(await (await read()).json()).toMatchObject({ canManageContracts: false, tagCandidatesCount: 0, extensionCandidatesCount: 0 })
    auth.roster = null
    const data = await (await read()).json()
    expect(data.leagueTeams).toHaveLength(2)
    expect(data).toMatchObject({ ledger: null, contracts: [], futureProjection: [] })
  })

  it('withholds unknown budgets for partial and empty imports, including in the Hub', async () => {
    await db.league.update({ where: { id: leagueId }, data: { platform: 'sleeper' } })
    await db.playerContract.deleteMany({ where: { ...scope, rosterId: 'a' } })
    expect(await (await read()).json()).toMatchObject({ ledger: null, futureProjection: [], contractsNote: expect.stringContaining('Your team') })
    expect(await buildSalaryCapAIContext({ leagueId, userId: auth.user, type: 'cap_health' })).toBeNull()
    expect(await loadSalaryCapHubHealth(leagueId)).toMatchObject({ missingTeams: 1, teams: [{ rosterId: 'b' }] })
    await db.playerContract.deleteMany({ where: scope })
    expect((await (await read()).json()).contractsNote).toContain('Sleeper')
    expect(await loadSalaryCapHubHealth(leagueId)).toMatchObject({ missingTeams: 2, teams: [] })
  })
})
