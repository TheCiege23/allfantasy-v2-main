// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/core/league-view/route'

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), $executeRaw: vi.fn() }))
const auth = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/auth-guard', () => ({ requireAuth: auth }))
vi.mock('@/lib/rate-limit', () => ({ consumeRateLimit: () => ({ success: true }) }))

const request = (viewerId: string, view: unknown) => new NextRequest('https://example.test/api/core/league-view', {
  method: 'POST', body: JSON.stringify({ viewerId, view }),
})

describe('league view preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.mockResolvedValue({ ok: true, userId: 'current' })
  })

  it('keeps reads private and strips invalid saved values', async () => {
    db.$queryRaw.mockResolvedValue([{ view: { sport: 'NBA', full: 'no', isCommissioner: true } }])
    const response = await GET()
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(await response.json()).toEqual({ viewerId: 'current', view: { sport: 'NBA' } })
    expect(db.$queryRaw.mock.calls[0][1]).toBe('current')
  })

  it('rejects anonymous and stale account writes', async () => {
    auth.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) })
    expect((await POST(request('current', { full: true }))).status).toBe(401)
    expect((await POST(request('previous', { full: false }))).status).toBe(400)
    expect((await POST(request('current', { rail: 'admin' }))).status).toBe(400)
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })

  it('persists only the requested preferences for the session owner', async () => {
    expect((await POST(request('current', { sort: 'wins', rail: 'commissioner', isCommissioner: true }))).ok).toBe(true)
    expect(db.$executeRaw.mock.calls[0].slice(1)).toEqual(['current', JSON.stringify({ sort: 'wins', rail: 'commissioner' })])
  })
})
