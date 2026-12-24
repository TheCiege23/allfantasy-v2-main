// @vitest-environment node
/** GET /api/leagues/import/existing says which imported league is still only a paste, for Manage imports. */
import { describe, expect, it, vi } from 'vitest'

const STAMP = { yahoo_settings: { source: 'yahoo_paste_snapshot', snapshot_updated_at: '2026-12-20T00:00:00.000Z' } }
const row = (id: string, extra: object) => ({
  id, userId: 'u1', name: id, season: 2026, sport: 'NFL', settings: null, syncStatus: 'synced', lastSyncedAt: new Date('2026-12-20T00:00:00.000Z'), ...extra,
})

vi.mock('@/lib/auth-guard', () => ({ requireAgeConfirmedUser: async () => ({ ok: true, userId: 'u1' }) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    teamCoOwner: { findMany: async () => [] },
    league: {
      findMany: async () => [
        row('pasted', { platform: 'yahoo', platformLeagueId: 'nfl.l.424242', settings: STAMP }),
        row('live', { platform: 'yahoo', platformLeagueId: '470.l.7', settings: { yahoo_settings: { scoring_type: 'head' } } }),
        row('sleeper', { platform: 'sleeper', platformLeagueId: '99' }),
        // Moved to AllFantasy since: the paste's settings came along, but it is nobody's copy of Yahoo now.
        row('moved', { platform: 'manual', platformLeagueId: 'manual-1f0c', settings: STAMP }),
      ],
    },
  },
}))
vi.mock('@/lib/core-app/resyncableLeagues', () => ({ collectResyncCandidates: async () => [] }))
vi.mock('@/lib/core-app/syncPreferences', () => ({ getPausedSyncKeys: async () => new Set() }))

import { GET } from '@/app/api/leagues/import/existing/route'

describe('imported leagues list', () => {
  it('marks the pasted one, and only that one', async () => {
    const res = await GET(new Request('http://localhost/api/leagues/import/existing?manage=1'))
    const { leagues } = (await res.json()) as { leagues: Array<{ id: string; pasted: boolean }> }
    expect(Object.fromEntries(leagues.map((l) => [l.id, l.pasted]))).toEqual({ pasted: true, live: false, sleeper: false, moved: false })
  })
})
