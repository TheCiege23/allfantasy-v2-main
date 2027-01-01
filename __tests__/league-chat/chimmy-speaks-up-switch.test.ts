import { describe, expect, it } from 'vitest'

/*
 * "Chimmy speaks up in league chat" — the commissioner's choice, stored as ONE top-level boolean through the
 * commissioner-gated `PATCH /api/league/settings` settingsMerge, and kept across a re-import. Its switch is a row of
 * "What runs itself" (__tests__/commissioner-hub/runsItselfSection.test.tsx).
 */
import { buildChimmySpeaksUpMerge, readChimmySpeaksUp } from '@/lib/league-chat/chimmyIdentity'
import { AF_OWNED_LEAGUE_SETTINGS_KEYS } from '@/lib/league/afOwnedLeagueSettings'

describe('the stored switch', () => {
  it('is on unless the commissioner explicitly switched it off', () => {
    expect(readChimmySpeaksUp(null)).toBe(true)
    expect(readChimmySpeaksUp({})).toBe(true)
    expect(readChimmySpeaksUp({ chimmySpeaksUp: true })).toBe(true)
    expect(readChimmySpeaksUp({ chimmySpeaksUp: 'no' })).toBe(true)
    expect(readChimmySpeaksUp({ chimmySpeaksUp: false })).toBe(false)
  })

  it('is one top-level key, so a shallow settingsMerge cannot clobber anything else', () => {
    expect(buildChimmySpeaksUpMerge(false)).toEqual({ chimmySpeaksUp: false })
  })

  it('survives a re-import — it is an AllFantasy-owned settings key', () => {
    expect(AF_OWNED_LEAGUE_SETTINGS_KEYS).toContain('chimmySpeaksUp')
  })
})
