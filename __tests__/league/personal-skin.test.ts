// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** "My skin" (AF Pro): the reader, the which-skin-shows rule, and what a league page may show. */

const h = vi.hoisted(() => ({ hasPro: true, proThrows: false, proCalls: 0 }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/entitlements/afAccess', () => ({
  getUserAfProStatus: async () => {
    h.proCalls += 1
    if (h.proThrows) throw new Error('entitlements down')
    return h.hasPro
  },
}))

import { PERSONAL_SKIN_PREFERENCE_KEY, readPersonalSkin, resolveShownSkin } from '@/lib/league/personalSkin'
import { resolveViewerPersonalSkin } from '@/lib/league/personalSkinStore'

describe('personal skin: reader and rule', () => {
  it('reads a known skin and nothing else', () => {
    expect(readPersonalSkin({ [PERSONAL_SKIN_PREFERENCE_KEY]: 'cyberpunk' })).toBe('cyberpunk')
    expect(readPersonalSkin({ [PERSONAL_SKIN_PREFERENCE_KEY]: ' Cyberpunk ' })).toBe('cyberpunk')
    expect(readPersonalSkin({ [PERSONAL_SKIN_PREFERENCE_KEY]: 'vaporwave' })).toBeNull()
    expect(readPersonalSkin({ [PERSONAL_SKIN_PREFERENCE_KEY]: 7 })).toBeNull()
    expect(readPersonalSkin({ favoriteLeagueIds: ['a'] })).toBeNull()
    expect(readPersonalSkin(null)).toBeNull()
    expect(readPersonalSkin(['cyberpunk'])).toBeNull()
  })

  it("shows the commissioner's skin first, then the viewer's own, and none when skins are off", () => {
    expect(resolveShownSkin({ hidden: false, leagueSkin: 'cyberpunk', personalSkin: null })).toBe('cyberpunk')
    expect(resolveShownSkin({ hidden: false, leagueSkin: null, personalSkin: 'cyberpunk' })).toBe('cyberpunk')
    expect(resolveShownSkin({ hidden: false, leagueSkin: null, personalSkin: null })).toBeNull()
    expect(resolveShownSkin({ hidden: true, leagueSkin: 'cyberpunk', personalSkin: 'cyberpunk' })).toBeNull()
  })
})

describe('personal skin: what a league page may show', () => {
  beforeEach(() => {
    h.hasPro = true
    h.proThrows = false
    h.proCalls = 0
  })

  it('shows the saved skin while the account has AF Pro', async () => {
    expect(await resolveViewerPersonalSkin('u1', { personalSkin: 'cyberpunk' })).toBe('cyberpunk')
  })
  it('shows nothing once the plan lapsed', async () => {
    h.hasPro = false
    expect(await resolveViewerPersonalSkin('u1', { personalSkin: 'cyberpunk' })).toBeNull()
  })
  it('shows nothing, and does not throw, when the plan check fails', async () => {
    h.proThrows = true
    expect(await resolveViewerPersonalSkin('u1', { personalSkin: 'cyberpunk' })).toBeNull()
  })
  it('never asks about the plan when no skin is saved', async () => {
    expect(await resolveViewerPersonalSkin('u1', {})).toBeNull()
    expect(await resolveViewerPersonalSkin('u1', null)).toBeNull()
    expect(h.proCalls).toBe(0)
  })
})

import { resolveHomeSkin } from '@/lib/league/personalSkin'

describe('personal skin: the home page', () => {
  const base = { hidden: false, personalSkin: 'cyberpunk' as const, active: 'home', hasLeagueLook: false }

  it('shows on the home views', () => {
    for (const active of ['home', 'my-leagues', 'portfolio', 'players', 'notifications', 'commissioner']) {
      expect(resolveHomeSkin({ ...base, active })).toBe('cyberpunk')
    }
  })
  it('never shows on a league view, or over a league look', () => {
    expect(resolveHomeSkin({ ...base, active: 'matchup' })).toBeNull()
    expect(resolveHomeSkin({ ...base, hasLeagueLook: true })).toBeNull()
  })
  it('shows nothing with skins off on this device, or with none saved', () => {
    expect(resolveHomeSkin({ ...base, hidden: true })).toBeNull()
    expect(resolveHomeSkin({ ...base, personalSkin: null })).toBeNull()
  })
})
