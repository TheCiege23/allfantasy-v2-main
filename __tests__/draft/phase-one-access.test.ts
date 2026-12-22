import { beforeEach, it, vi, expect } from 'vitest'
import { GET, POST } from '@/app/api/leagues/[leagueId]/draft/finalization/route'

const mock = vi.hoisted(() => ({
  access: vi.fn(), commissioner: vi.fn(), findFirst: vi.fn(), retry: vi.fn(), mirror: vi.fn(),
}))
vi.mock('next/server', () => ({ NextResponse: Response }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'actor' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { draftSession: { findFirst: mock.findFirst } } }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: mock.commissioner }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: async () => null }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: mock.access }))
vi.mock('@/lib/draft-room/commissionerDraftActions', () => ({ refuseIfSleeperMirrored: mock.mirror }))
vi.mock('@/lib/live-draft-engine/finalizationJob', () => ({ prepareLeague: mock.retry }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))

const req = { nextUrl: new URL('https://example.invalid/?sessionId=draft') } as Parameters<typeof GET>[0]
const context = { params: Promise.resolve({ leagueId: 'league' }) }
const job = { state: 'blocked', step: 'board', issue: 'membership', affectedRoster: 'private' }

beforeEach(() => {
  vi.resetAllMocks()
  mock.access.mockResolvedValue(true)
  mock.commissioner.mockResolvedValue(true)
  mock.findFirst.mockResolvedValue({ id: 'draft', sessionKind: 'live', status: 'completed', finalization: job })
  mock.retry.mockResolvedValue(job)
})

it('rejects a nonmember before looking up the session', async () => {
  mock.access.mockResolvedValue(false)
  expect((await GET(req, context)).status).toBe(403)
  expect(mock.findFirst).not.toHaveBeenCalled()
})
it('redacts diagnostics and rejects manager recovery', async () => {
  mock.commissioner.mockResolvedValue(false)
  expect(await (await GET(req, context)).json()).toEqual({ state:'blocked', step:'board', graded:false })
  expect((await POST(req, context)).status).toBe(403)
  expect(mock.retry).not.toHaveBeenCalled()
})
it('passes the scoped identity and audit actor', async () => {
  expect((await POST(req, context)).status).toBe(200)
  expect(mock.commissioner).toHaveBeenCalledWith('league','actor')
  expect(mock.retry).toHaveBeenCalledWith('league','draft','actor')
})
it('rejects a replaced session', async () => {
  mock.findFirst.mockResolvedValue({id:'new', sessionKind:'live', status:'completed', finalization:job})
  expect((await POST(req, context)).status).toBe(404)
  expect(mock.retry).not.toHaveBeenCalled()
})
it('refuses mirrored mutations', async () => {
  mock.mirror.mockResolvedValue({status:409})
  expect((await POST(req, context)).status).toBe(409)
  expect(mock.retry).not.toHaveBeenCalled()
})
