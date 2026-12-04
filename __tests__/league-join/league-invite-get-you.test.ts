// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * GET /api/league/invite?token= says when the signed-in viewer already has a seat in the league — by the
 * same three checks the claim POST refuses with 409 "You already have a team in this league": a team
 * claimed by them, a LeagueManagerClaim, or a Roster they hold. /join/[token] showed such a viewer
 * "League full" (2026-12-04 UX audit).
 */

const h = vi.hoisted(() => ({
  user: null as string | null,
  findFirst: vi.fn(),
  claim: vi.fn(),
  roster: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => (h.user ? { user: { id: h.user } } : null)) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueInvite: { findFirst: h.findFirst },
    leagueManagerClaim: { findFirst: h.claim },
    roster: { findFirst: h.roster },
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

const team = (id: string, claimedByUserId: string | null, teamName: string) => ({
  id, externalId: id, teamName, ownerName: 'X', avatarUrl: null, role: 'member', isOrphan: false, platformUserId: null, claimedByUserId,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.user = 'U1'
  h.claim.mockResolvedValue(null)
  h.roster.mockResolvedValue(null)
  h.findFirst.mockResolvedValue({
    leagueId: 'L1', createdBy: 'C1', expiresAt: null, useCount: 0, maxUses: 50,
    league: { name: 'Hoops', sport: 'NBA', leagueSize: 2, platform: 'native', teams: [team('t1', 'C1', 'Boss'), team('t2', null, 'Open')] },
  })
})

describe('GET /api/league/invite — you', () => {
  it('names the viewer’s own claimed team', async () => {
    h.findFirst.mockResolvedValueOnce({
      leagueId: 'L1', createdBy: 'C1', expiresAt: null, useCount: 0, maxUses: 50,
      league: { name: 'Hoops', sport: 'NBA', leagueSize: 2, platform: 'native', teams: [team('t1', 'C1', 'Boss'), team('t2', 'U1', 'Mine ')] },
    })
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.body.you).toEqual({ teamName: 'Mine' })
    expect(h.claim).not.toHaveBeenCalled()
  })

  it('a manager claim or a held roster also counts, as the claim POST treats them', async () => {
    h.claim.mockResolvedValueOnce({ id: 'mc1' })
    expect((await get()).body.you).toEqual({ teamName: null })
    h.roster.mockResolvedValueOnce({ id: 'r1' })
    expect((await get()).body.you).toEqual({ teamName: null })
    expect(h.claim).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L1', afUserId: 'U1' } }))
    expect(h.roster).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L1', platformUserId: 'U1' } }))
  })

  it('CONTROL: a viewer with no seat gets you: null', async () => {
    expect((await get()).body.you).toBeNull()
  })

  it('signed out: you is null and no membership query runs', async () => {
    h.user = null
    expect((await get()).body.you).toBeNull()
    expect(h.claim).not.toHaveBeenCalled()
    expect(h.roster).not.toHaveBeenCalled()
  })

  it('a failed membership lookup leaves the invite working (you: null), never a 500', async () => {
    h.claim.mockRejectedValueOnce(new Error('db hiccup'))
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.body.you).toBeNull()
    expect(res.body.leagueName).toBe('Hoops')
  })
})
