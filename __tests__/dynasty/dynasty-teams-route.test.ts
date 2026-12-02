/**
 * POST /api/leagues/[leagueId]/dynasty-teams — removing teams (lib/redraft/offseason/dynastyContraction.ts): signed in,
 * the commissioner or a co-commissioner, no plan needed; the engine's refusal reaches the screen with its reason.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ session: null as null | { user: { id: string } }, canAct: vi.fn(), contract: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => m.session) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: m.canAct }))
vi.mock('@/lib/redraft/offseason/dynastyContraction', async (load) => ({
  ...(await load<typeof import('@/lib/redraft/offseason/dynastyContraction')>()),
  contractDynastyLeague: m.contract,
}))

import { POST } from '@/app/api/leagues/[leagueId]/dynasty-teams/route'
import { DynastyContractionError } from '@/lib/redraft/offseason/dynastyContraction'

const post = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'L' }) })

beforeEach(() => {
  vi.clearAllMocks()
  m.session = { user: { id: 'commish' } }
  m.canAct.mockResolvedValue(true)
  m.contract.mockResolvedValue({ removedRosterIds: ['t5'], leagueSize: 5, dispersalDraftId: 'D', finalized: false })
})

describe('POST /api/leagues/[leagueId]/dynasty-teams', () => {
  it('the commissioner removes the chosen teams; no plan is asked for', async () => {
    const res = await post({ rosterIds: ['t5', 7, 't5'] })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, dispersalDraftId: 'D' })
    expect(m.contract).toHaveBeenCalledWith({ leagueId: 'L', rosterIds: ['t5', 't5'], actorUserId: 'commish' })
    expect(m.canAct).toHaveBeenCalledWith('L', 'commish', 'league')
  })

  it('🛑 signed out: 401; a manager who is not the commissioner: 403 — nothing is removed', async () => {
    m.session = null
    expect((await post({ rosterIds: ['t5'] })).status).toBe(401)
    m.session = { user: { id: 'manager' } }
    m.canAct.mockResolvedValue(false)
    expect((await post({ rosterIds: ['t5'] })).status).toBe(403)
    expect(m.contract).not.toHaveBeenCalled()
  })

  it('the engine’s refusal comes back with its reason and code', async () => {
    m.contract.mockRejectedValue(new DynastyContractionError('TOO_FEW', 'A dynasty league needs at least 4 teams.'))
    const res = await post({ rosterIds: ['t5'] })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'A dynasty league needs at least 4 teams.', code: 'TOO_FEW' })
  })
})
