import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Commissioner OS → Settings opens the active league's shared Settings page (2026-12-02). Its read-only rules list
 * repeated what that page shows and edits, in a different look.
 */
const state = { active: null as string | null }
const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT ${url}`)
})
vi.mock('next/navigation', () => ({ redirect: (url: string) => redirect(url) }))
vi.mock('@/lib/commissioner-ui/resolveActiveLeagueId', () => ({ resolveActiveLeagueId: async () => state.active }))
const getSnapshot = vi.fn(async () => ({ data: null, error: null }))
vi.mock('@/lib/commissioner-ui/adapter', () => ({ getDecisionOSAdapter: async () => ({ mode: 'live', settings: { getSnapshot } }) }))
vi.mock('@/components/commissioner-os/shell/CommissionerPageContainer', () => ({ CommissionerPageContainer: () => null }))
vi.mock('@/components/commissioner-os/settings/LeagueSettingsView', () => ({ LeagueSettingsView: () => null }))

import SettingsPage from '@/app/commissioner-os/settings/page'

beforeEach(() => {
  redirect.mockClear()
  getSnapshot.mockClear()
})

describe('Commissioner OS settings', () => {
  it('sends the active league to its shared Settings page, reading nothing first', async () => {
    state.active = 'lg 1'
    await expect(SettingsPage()).rejects.toThrow('REDIRECT /league/lg%201?view=settings')
    expect(getSnapshot).not.toHaveBeenCalled()
  })

  it('with no league to open, still draws the list', async () => {
    state.active = null
    await SettingsPage()
    expect(redirect).not.toHaveBeenCalled()
    expect(getSnapshot).toHaveBeenCalledTimes(1)
  })
})
