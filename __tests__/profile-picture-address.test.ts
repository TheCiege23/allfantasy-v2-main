import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * A profile picture is loaded by everyone who sees the member: chat, league pages, the public profile.
 * Every upload stores the picture and writes its address itself, and every screen's only other write is
 * "remove it". But the profile save took any string as the address, so a member could point theirs at a
 * server of their own and log who looked. These hold that shut, without breaking removal.
 */

const h = vi.hoisted(() => ({
  save: vi.fn(),
  current: null as string | null,
  persist: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/user-settings', () => ({
  getSettingsSnapshot: vi.fn(),
  getSettingsProfile: async () => ({ profileImageUrl: h.current, notificationPreferences: null }),
  saveSettingsOrchestrated: h.save,
}))
vi.mock('@/lib/user-profile/ensureUserProfileForUserId', () => ({ ensureUserProfileForUserId: async () => undefined }))
vi.mock('@/lib/auth-guard', () => ({ requireAuth: async () => ({ ok: true, userId: 'u1' }) }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/avatar/profileImageStorageConfigured', () => ({ profileImageStorageConfigured: () => true }))
vi.mock('@/lib/avatar/ProfileImageUploadStorageService', async () => ({
  ...(await vi.importActual<typeof import('@/lib/avatar/profileImageLimits')>('@/lib/avatar/profileImageLimits')),
  persistProfileImageBytes: h.persist,
}))

import { PATCH } from '@/app/api/user/profile/route'
import { POST } from '@/app/api/user/profile/avatar/route'
import { describeAvatarUploadError } from '@/lib/avatar/AvatarUploadErrorCopy'

const patch = (body: unknown) =>
  PATCH(new Request('http://localhost/api/user/profile', { method: 'PATCH', body: JSON.stringify(body) }))
const savedProfile = () => h.save.mock.calls[0]?.[0]?.payload?.profile

beforeEach(() => {
  h.save.mockReset().mockResolvedValue({ ok: true })
  h.persist.mockReset()
  h.current = 'https://pictures.example.test/avatars/mine.png'
})

describe('PATCH /api/user/profile and the picture address', () => {
  it.each(['https://tracker.example.test/pixel.gif', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', 42])(
    'refuses %s and saves nothing',
    async (avatarUrl) => {
      const res = await patch({ avatarUrl, displayName: 'New name' })
      expect(res.status).toBe(400)
      expect(h.save).not.toHaveBeenCalled()
    },
  )

  it.each([null, ''])('still removes the picture (%j)', async (avatarUrl) => {
    expect((await patch({ avatarUrl })).status).toBe(200)
    expect(savedProfile()).toEqual({ avatarUrl: null })
  })

  it('a form that sends the picture it was given back changes nothing about it', async () => {
    expect((await patch({ avatarUrl: h.current, displayName: 'New name' })).status).toBe(200)
    expect(savedProfile()).toEqual({ displayName: 'New name' })
  })
})

describe('POST /api/user/profile/avatar', () => {
  it('keeps a storage failure’s own words off the page', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    h.persist.mockRejectedValue(new Error('PUT https://acct.r2.example.test/bucket failed: AccessDenied key=AKIA123'))
    const form = new FormData()
    form.append('file', new File([new Uint8Array([1, 2, 3])], 'me.png', { type: 'image/png' }))
    const res = await POST(new Request('http://localhost/api/user/profile/avatar', { method: 'POST', body: form }) as never)
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toMatch(/r2|bucket|AccessDenied|AKIA/i)
    expect(describeAvatarUploadError(JSON.parse(text).error)).toMatch(/try again/i)
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})
