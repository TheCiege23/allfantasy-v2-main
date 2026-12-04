/**
 * A product beacon sends window.location.pathname, and on /join/<token> that is a live invite token —
 * anyone holding it can claim a team. Since that page sends invite open/joined beacons (2026-12-03), the
 * beacon route stores the path with the token replaced.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { redactInvitePath } from '@/lib/analytics/redactInvitePath'

const mocks = vi.hoisted(() => ({ record: vi.fn(), session: vi.fn() }))

vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordAnalyticsEvent: mocks.record }))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

describe('redactInvitePath', () => {
  it('replaces the token and keeps everything else', () => {
    expect(redactInvitePath('/join/AbC123-xyz')).toBe('/join/[token]')
    expect(redactInvitePath('/join/AbC123/extra')).toBe('/join/[token]/extra')
    expect(redactInvitePath('/join')).toBe('/join')
    expect(redactInvitePath('/league/L1')).toBe('/league/L1')
    expect(redactInvitePath(null)).toBeNull()
  })
})

describe('/api/analytics/beacon', () => {
  beforeEach(() => {
    vi.resetModules()
    mocks.record.mockReset().mockResolvedValue(undefined)
    mocks.session.mockReset().mockResolvedValue(null)
  })

  it('stores an invite open from /join/<token> without the token', async () => {
    const { POST } = await import('@/app/api/analytics/beacon/route')
    const req = new Request('https://allfantasy.ai/api/analytics/beacon', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'product.league_invite.open', path: '/join/SECRET-TOKEN-1', meta: { leagueId: 'L1', src: 'token' } }),
    })
    const res = await (POST as unknown as (r: Request) => Promise<Response>)(req)
    expect(res.status).toBe(200)
    expect(mocks.record).toHaveBeenCalledTimes(1)
    const call = mocks.record.mock.calls[0][0]
    expect(call.path).toBe('/join/[token]')
    expect(JSON.stringify(call)).not.toContain('SECRET-TOKEN-1')
  })
})
