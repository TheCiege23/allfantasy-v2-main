import { expect, it, vi } from 'vitest'
import { resolveDraftPoolCacheContext } from '@/lib/draft-room/ensureDraftPoolReady'

const db = vi.hoisted(() => ({
  sportsDataCache: { findUnique: vi.fn().mockResolvedValue(null) },
  league: { findUnique: vi.fn() },
  draftSession: { findFirst: vi.fn().mockResolvedValue({ id: 'D', draftModeLabel: '', playerPool: 'rookies_only' }) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({ getResolvedDraftPoolForLeague: vi.fn() }))

it('separates NFL boards when scoring or season changes, using a single draft read per lookup', async () => {
  const template = { sport: 'NFL', hasPersistedRosterSchema: true, allowedPositions: new Set(['LB']),
    template: { slots: [{ slotName: 'LB', starterCount: 1, allowedPositions: ['LB'] }] } }
  async function lookup(season: number, scoring_settings: Record<string, number>) {
    db.league.findUnique.mockResolvedValue({ sport: 'NFL', season, settings: { scoring_settings } })
    return resolveDraftPoolCacheContext('L', { effectiveLeagueTemplate: template as never })
  }
  const first = await lookup(2026, { idp_sack: 4, idp_tkl: 1 })
  const same = await lookup(2026, { idp_tkl: 1, idp_sack: 4 })
  const changed = await lookup(2026, { idp_sack: 2, idp_tkl: 1 })
  const next = await lookup(2027, { idp_sack: 4, idp_tkl: 1 })
  expect(first.rosterFp).toContain('pool-rookies_only')
  expect(first.standardCacheKey).toEqual(same.standardCacheKey)
  for (const updated of [changed, next]) {
    expect(updated.rosterFp).not.toEqual(first.rosterFp)
    expect(updated.standardCacheKey).not.toEqual(first.standardCacheKey)
  }
  expect(db.draftSession.findFirst).toHaveBeenCalledTimes(4)
})
