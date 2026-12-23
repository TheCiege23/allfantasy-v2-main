// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

/** /api/user/personal-skin — the AF Pro check lives on the server, and Standard is always free. */

const h = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  hasPro: true,
  proThrows: false,
  set: vi.fn(async () => undefined),
  get: vi.fn(async () => 'cyberpunk' as string | null),
}))

vi.mock('@/lib/auth-guard', () => ({
  requireAuth: async () =>
    h.userId ? { ok: true, userId: h.userId } : { ok: false, response: new Response('{}', { status: 401 }) },
}))
vi.mock('@/lib/entitlements/afAccess', () => ({
  getUserAfProStatus: async () => {
    if (h.proThrows) throw new Error('entitlements down')
    return h.hasPro
  },
}))
vi.mock('@/lib/league/personalSkinStore', () => ({ setPersonalSkin: h.set, getPersonalSkin: h.get }))
vi.mock('@/lib/rate-limit', () => ({
  consumeRateLimit: () => ({ success: true, retryAfterSec: 0 }),
  buildRateLimit429: () => ({}),
}))

import { GET, POST } from '@/app/api/user/personal-skin/route'

const post = (body: unknown) =>
  POST(
    new NextRequest('http://localhost/api/user/personal-skin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )

beforeEach(() => {
  h.userId = 'u1'
  h.hasPro = true
  h.proThrows = false
  h.set.mockClear()
})

describe('personal skin route', () => {
  it('saves a skin for an AF Pro account', async () => {
    const res = await post({ skin: 'cyberpunk' })
    expect(res.status).toBe(200)
    expect(h.set).toHaveBeenCalledWith('u1', 'cyberpunk')
  })

  it('refuses a skin without AF Pro, and saves nothing', async () => {
    h.hasPro = false
    const res = await post({ skin: 'cyberpunk' })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('PERSONAL_SKIN_REQUIRES_AF_PRO')
    expect(h.set).not.toHaveBeenCalled()
  })

  it('going back to Standard is free', async () => {
    h.hasPro = false
    const res = await post({ skin: 'standard' })
    expect(res.status).toBe(200)
    expect(h.set).toHaveBeenCalledWith('u1', null)
  })

  it('refuses a skin name outside the list, whatever the plan', async () => {
    expect((await post({ skin: 'vaporwave' })).status).toBe(400)
    expect((await post({ skin: '__proto__' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
    expect((await post({ skin: null })).status).toBe(400)
    expect(h.set).not.toHaveBeenCalled()
  })

  it('does not save when the plan check fails', async () => {
    h.proThrows = true
    expect((await post({ skin: 'cyberpunk' })).status).toBe(503)
    expect(h.set).not.toHaveBeenCalled()
  })

  it('needs a session', async () => {
    h.userId = null
    expect((await post({ skin: 'cyberpunk' })).status).toBe(401)
    expect(h.set).not.toHaveBeenCalled()
  })

  it('GET returns the saved skin', async () => {
    const res = await GET()
    expect(await res.json()).toEqual({ skin: 'cyberpunk' })
  })
})
