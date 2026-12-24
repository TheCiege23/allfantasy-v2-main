import { expect, it, vi } from 'vitest'
const upsert = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('@/lib/prisma', () => ({ prisma: { userProfile: { upsert } } }))
import { updateUserProfile } from '@/lib/user-settings/UserProfileService'
it('persists live-only sports while normalizing and rejecting unknown interests', async () => {
  expect(await updateUserProfile('u1', { preferredSports: ['wnba', 'NFL', 'NCAABASE', 'WNBA', 'unknown'] })).toEqual({ ok: true })
  // In the order sent (duplicates and unknowns dropped): the first sport is the user's default.
  expect(upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { preferredSports: ['WNBA', 'NFL', 'NCAABASE'] } }))
  expect(await updateUserProfile('u1', { preferredSports: [] })).toEqual({ ok: true })
  expect(upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { preferredSports: null } }))
})

/*
 * Settings › Preferences saves `[defaultSport, ...theRest]` and reads `preferredSports[0]` back. The
 * save used to re-sort into catalog order, so with NFL and NBA followed, picking NBA as the default
 * stored [NFL, NBA] and the picker snapped back to NFL.
 */
it('keeps the chosen default sport first', async () => {
  expect(await updateUserProfile('u1', { preferredSports: ['NBA', 'NFL'] })).toEqual({ ok: true })
  expect(upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: { preferredSports: ['NBA', 'NFL'] } }))
})
