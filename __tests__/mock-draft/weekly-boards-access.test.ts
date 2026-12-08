// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ session: vi.fn(), membership: vi.fn(), entitlement: vi.fn(), archive: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: h.membership }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({ EntitlementResolver: class { resolveForUser = h.entitlement } }))
vi.mock('@/lib/mock-draft/weeklyBoardStore', () => ({ readWeeklyMockBoards: h.archive }))
vi.mock('@/lib/mock-draft/native-league', () => ({ getNativeLeagueMock: vi.fn() }))
vi.mock('@/lib/mock-draft/leagueMockRoomFacts', () => ({ leagueMockRoomFacts: vi.fn() }))

import { GET } from '@/app/api/mock-draft/route'

const request = () => new NextRequest('https://allfantasy.ai/api/mock-draft?view=weekly-boards&leagueId=private-league')

beforeEach(() => {
  vi.resetAllMocks()
  h.session.mockResolvedValue({ user: { id: 'member' } })
  h.membership.mockResolvedValue({ ok: true })
  h.entitlement.mockResolvedValue({ hasAccess: true })
  h.archive.mockResolvedValue({ status: 'ready', boards: [] })
})

describe('private weekly boards', () => {
  it('requires a signed-in league member and the paid draft entitlement on each read', async () => {
    h.session.mockResolvedValueOnce(null)
    expect((await GET(request())).status).toBe(401)
    h.membership.mockResolvedValueOnce({ ok: false, status: 403 })
    expect((await GET(request())).status).toBe(404)
    expect(h.entitlement).not.toHaveBeenCalled()
    h.entitlement.mockResolvedValueOnce({ hasAccess: false })
    expect((await GET(request())).status).toBe(403)
    expect(h.archive).not.toHaveBeenCalled()
  })

  it('serves the requested league only and prevents shared caches from holding the board', async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toEqual({ status: 'ready', boards: [] })
    expect(h.membership).toHaveBeenCalledWith('private-league', 'member')
    expect(h.entitlement).toHaveBeenCalledWith('member', 'pro_draft_ai')
    expect(h.archive).toHaveBeenCalledWith('private-league', true)
  })
})
