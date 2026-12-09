import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  session: vi.fn(), commissioner: vi.fn(), member: vi.fn(), transaction: vi.fn(), read: vi.fn(),
  findLeague: vi.fn(), updateLeague: vi.fn(), audit: vi.fn(), findImports: vi.fn(), findUniverse: vi.fn(), link: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: mocks.commissioner }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: mocks.member }))
vi.mock('@/lib/league/competitionTracker', () => ({ readCompetitionTracker: mocks.read }))
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mocks.transaction } }))

import { GET, POST } from '@/app/api/leagues/[leagueId]/competition-tracker/route'
const context = { params: Promise.resolve({ leagueId: 'source' }) }
const league = { id: 'source', userId: 'owner', season: 2026, sport: 'NBA', platform: 'manual', leagueSize: 12,
  lockAllMoves: false, settings: { untouched: true }, commissionerNetworkMembers: [{ networkId: 'n1' }],
  zombieLeague: null, tournamentShellLeague: null }
function request(body: Record<string, unknown>) {
  return new Request('https://test.invalid/competition-tracker', { method: 'POST', body: JSON.stringify({ season: 2026, ...body }) })
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.session.mockResolvedValue({ user: { id: 'owner' } })
  mocks.commissioner.mockResolvedValue(true)
  mocks.member.mockResolvedValue(true)
  mocks.findLeague.mockResolvedValue(league)
  mocks.findUniverse.mockResolvedValue({ id: 'u1' })
  mocks.findImports.mockResolvedValue([
    { id: 'source', platform: 'sleeper', leagueSize: 12, zombieLeague: null },
    { id: 'second', platform: 'fantrax', leagueSize: 12, zombieLeague: null },
  ])
  mocks.transaction.mockImplementation(callback => callback({
    league: { findUnique: mocks.findLeague, update: mocks.updateLeague, findMany: mocks.findImports },
    zombieUniverse: { findFirst: mocks.findUniverse }, zombieLeague: { create: mocks.link },
    auditFeedEntry: { create: mocks.audit },
  }))
})
describe('competition tracker permissions and writes', () => {
  it('allows member reads and refuses non-members before reading data', async () => {
    mocks.commissioner.mockResolvedValue(false)
    mocks.read.mockResolvedValue({ name: 'League' })
    const url = new Request('https://test.invalid/competition-tracker')
    expect((await GET(url, context)).status).toBe(200)
    expect(mocks.read).toHaveBeenCalledWith('source', 'owner', false)
    mocks.member.mockResolvedValue(false)
    expect((await GET(url, context)).status).toBe(404)
    expect(mocks.read).toHaveBeenCalledTimes(1)
  })

  it('closes with explicit confirmation, preserves the old move lock, and audits the change', async () => {
    expect((await POST(request({ action: 'close', reason: 'Completed the handoff', confirmed: true }), context)).status).toBe(200)
    expect(mocks.updateLeague).toHaveBeenCalledWith(expect.objectContaining({ data: {
      lockAllMoves: true,
      settings: { untouched: true, competitionClosure: expect.objectContaining({ season: 2026, closedBy: 'owner', previousLockAllMoves: false }) },
    } }))
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: 'competition.close', actorId: 'owner' }) }))
  })

  it('links the owned imports and keeps the external outbreak off the scoring schedule', async () => {
    expect((await POST(request({ action: 'linkZombie', universeId: 'u1', leagueIds: ['source', 'second'] }), context)).status).toBe(200)
    expect(mocks.link).toHaveBeenCalledTimes(2)
    expect(mocks.link).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'external', weeklyUpdateAutoPost: false, universeId: 'u1', season: 2026 }) })
  })
})
