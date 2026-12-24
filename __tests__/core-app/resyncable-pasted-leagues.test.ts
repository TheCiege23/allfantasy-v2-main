// @vitest-environment node
/** "Sync now" leaves a pasted Yahoo league out until somebody in it has connected Yahoo: a sync of one can only fail. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ connected: vi.fn() }))
vi.mock('@/lib/import-os/collector/normalizedLoader', () => ({ resolveStoredCredentialUserIds: h.connected }))
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ getDashboardLeagueListForUser: vi.fn() }))
vi.mock('@/lib/core-app/syncPreferences', () => ({ getPausedSyncKeys: vi.fn() }))

import { resyncableNow } from '@/lib/core-app/resyncableLeagues'

const league = (id: string, platform: string, platformLeagueId: string, pasted: object | null = null) => ({
  id, navigationLeagueId: id, name: id, platform, platformLeagueId, season: 2026, sport: 'NFL', pasted,
})
const PASTED = { yahooLeagueId: '424242', pastedAt: '2026-12-20T00:00:00.000Z' }
const keys = async (rows: unknown[], paused: string[] = []) => (await resyncableNow(rows, new Set(paused))).map((c) => c.key)

beforeEach(() => {
  h.connected.mockReset()
  h.connected.mockResolvedValue([])
})

describe('resyncableNow', () => {
  it('leaves out only the pasted league nobody can read', async () => {
    h.connected.mockImplementation(async ({ externalLeagueId }: { externalLeagueId: string }) => (externalLeagueId === 'nfl.l.7' ? ['u2'] : []))
    const rows = [
      league('a', 'yahoo', 'nfl.l.424242', PASTED),
      league('b', 'yahoo', 'nfl.l.7', { ...PASTED, yahooLeagueId: '7' }),
      league('c', 'yahoo', '470.l.9'),
      league('d', 'sleeper', '123'),
    ]
    expect(await keys(rows)).toEqual(['yahoo:nfl.l.7', 'yahoo:470.l.9', 'sleeper:123'])
    expect(h.connected).toHaveBeenCalledTimes(2)
    expect(h.connected).toHaveBeenCalledWith({
      runKey: 'yahoo:nfl.l.424242:2026', provider: 'yahoo', externalLeagueId: 'nfl.l.424242', season: 2026, sport: 'NFL',
    })
  })

  it('still leaves out what the account paused, and asks nothing when no league is a paste', async () => {
    expect(await keys([league('c', 'yahoo', '470.l.9'), league('d', 'sleeper', '123')], ['sleeper:123'])).toEqual(['yahoo:470.l.9'])
    expect(h.connected).not.toHaveBeenCalled()
  })
})
