import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * POST /api/auth/spotify/disconnect deletes the `spotify` AuthAccount — the music token store AND
 * what "Sign in with Spotify" resolves to. It had no lockout guard: an account whose only way in
 * was Spotify could remove it in one request.
 */

const db = vi.hoisted(() => ({
  authAccount: { findMany: vi.fn(), deleteMany: vi.fn() },
  appUser: { findUnique: vi.fn() },
  userProfile: { updateMany: vi.fn() },
}))
const session = vi.hoisted(() => ({ value: { user: { id: 'u1' } } as { user?: { id?: string } } | null }))

vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => session.value) }))

import { POST } from '@/app/api/auth/spotify/disconnect/route'

beforeEach(() => {
  session.value = { user: { id: 'u1' } }
  for (const fn of [db.authAccount.findMany, db.authAccount.deleteMany, db.appUser.findUnique, db.userProfile.updateMany]) fn.mockReset()
  db.authAccount.deleteMany.mockResolvedValue({ count: 1 })
  db.userProfile.updateMany.mockResolvedValue({ count: 1 })
})

describe('POST /api/auth/spotify/disconnect', () => {
  it('refuses when Spotify is the only way to sign in, and removes nothing', async () => {
    db.authAccount.findMany.mockResolvedValue([{ provider: 'spotify' }])
    db.appUser.findUnique.mockResolvedValue({ passwordHash: null })
    const res = await POST()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('LOCKOUT_RISK')
    expect(db.authAccount.deleteMany).not.toHaveBeenCalled()
    expect(db.userProfile.updateMany).not.toHaveBeenCalled()
  })

  it('disconnects when another sign-in method exists', async () => {
    db.authAccount.findMany.mockResolvedValue([{ provider: 'spotify' }, { provider: 'google' }])
    db.appUser.findUnique.mockResolvedValue({ passwordHash: null })
    const res = await POST()
    expect(res.status).toBe(200)
    expect(db.authAccount.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', provider: 'spotify' } })
    expect(db.userProfile.updateMany).toHaveBeenCalled()
  })

  it('disconnects when a password is set', async () => {
    db.authAccount.findMany.mockResolvedValue([{ provider: 'spotify' }])
    db.appUser.findUnique.mockResolvedValue({ passwordHash: 'hash', passwordSetAt: new Date("2026-05-01") })
    expect((await POST()).status).toBe(200)
    expect(db.authAccount.deleteMany).toHaveBeenCalled()
  })

  it('disconnects the music link for someone who never signed in with Spotify (control)', async () => {
    db.authAccount.findMany.mockResolvedValue([])
    db.appUser.findUnique.mockResolvedValue({ passwordHash: null })
    expect((await POST()).status).toBe(200)
  })

  it('refuses when it cannot tell — an unreadable account is not "safe to remove"', async () => {
    db.authAccount.findMany.mockRejectedValue(new Error('db down'))
    db.appUser.findUnique.mockResolvedValue({ passwordHash: 'hash', passwordSetAt: new Date("2026-05-01") })
    const res = await POST()
    expect(res.status).toBe(503)
    expect(db.authAccount.deleteMany).not.toHaveBeenCalled()
  })

  it('needs a session', async () => {
    session.value = null
    expect((await POST()).status).toBe(401)
  })
})
