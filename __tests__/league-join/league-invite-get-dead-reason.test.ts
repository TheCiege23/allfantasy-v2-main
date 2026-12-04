// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * GET /api/league/invite?token= for a link that no longer works says WHY (2026-12-04 UX audit). Every
 * dead link used to get the same 404 "no longer valid", so someone holding a turned-off or used-up link
 * could not tell it apart from a mistyped one, and did not know who to ask for a new one.
 */

const h = vi.hoisted(() => ({ findFirst: vi.fn() }))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueInvite: { findFirst: h.findFirst },
    leagueManagerClaim: { findFirst: vi.fn(async () => null) },
    roster: { findFirst: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/league-invite/claimIdentity', () => ({
  resolveLinkedPlatformUserIds: vi.fn(async () => new Set()),
  getInviteClaimEligibility: vi.fn(() => 'open'),
}))
vi.mock('@/lib/zombie/zombieJoinPreview', () => ({ getZombieJoinPreview: vi.fn(async () => null) }))
vi.mock('@/lib/league-join/careerJoinGate', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  evaluateCareerJoinGate: vi.fn(async () => ({ canJoin: true })),
}))

import { GET } from '@/app/api/league/invite/route'

const get = async () => {
  const { NextRequest } = await import('next/server')
  const res = await GET(new NextRequest('http://localhost/api/league/invite?token=TOK123'))
  return { status: res.status, body: await res.json() }
}

const team = (id: string, claimedByUserId: string | null, ownerName: string, role = 'member') => ({
  id, externalId: id, teamName: `Team ${id}`, ownerName, avatarUrl: null, role, isOrphan: false, platformUserId: null, claimedByUserId,
})
const invite = (over: Record<string, unknown> = {}) => ({
  leagueId: 'L1', createdBy: 'C1', isActive: true, expiresAt: null, useCount: 0, maxUses: 50,
  league: { name: 'Hoops', sport: 'NBA', leagueSize: 2, platform: 'native', teams: [team('t1', 'C1', 'Mike'), team('t2', null, '')] },
  ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('GET /api/league/invite — a dead link says why', () => {
  it('looks the token up whether or not the link is still on, so a turned-off link is not "not found"', async () => {
    h.findFirst.mockResolvedValue(invite({ isActive: false }))
    const { status, body } = await get()
    expect(status).toBe(404)
    expect(body).toMatchObject({ reason: 'turned_off', inviterName: 'Mike', leagueName: 'Hoops' })
    // The lookup must not filter on isActive, or this case collapses back into not_found.
    expect(JSON.stringify(h.findFirst.mock.calls[0]?.[0] ?? {})).not.toContain('isActive')
  })

  it('expired, used up, and a token we never issued each get their own reason', async () => {
    h.findFirst.mockResolvedValue(invite({ expiresAt: new Date(Date.now() - 60_000) }))
    expect((await get()).body.reason).toBe('expired')
    h.findFirst.mockResolvedValue(invite({ useCount: 50, maxUses: 50 }))
    expect((await get()).body.reason).toBe('used_up')
    h.findFirst.mockResolvedValue(null)
    const missing = await get()
    expect(missing.status).toBe(404)
    expect(missing.body).toMatchObject({ reason: 'not_found', inviterName: null, leagueName: null })
  })

  it('with no team claimed by the link’s creator, the commissioner is who to ask', async () => {
    h.findFirst.mockResolvedValue(
      invite({ isActive: false, createdBy: 'X9', league: { name: 'Hoops', sport: 'NBA', leagueSize: 2, platform: 'native', teams: [team('t1', 'C1', 'Dana', 'commissioner'), team('t2', null, '')] } }),
    )
    expect((await get()).body.inviterName).toBe('Dana')
  })

  it('CONTROL: a live link still answers 200 with the league, and names who sent it', async () => {
    h.findFirst.mockResolvedValue(invite())
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body).toMatchObject({ leagueId: 'L1', leagueName: 'Hoops', inviterName: 'Mike' })
    expect(body.reason).toBeUndefined()
  })
})
