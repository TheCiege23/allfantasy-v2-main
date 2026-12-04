/**
 * Every imported league must be refreshed at least once a day, however many leagues users import.
 *
 * Three things stood in the way, measured on production 2026-12-04:
 *   1. The full lane took a FIXED 25 leagues per provider per tick — 1,200 a day per provider —
 *      with 1,036 current Sleeper leagues already imported.
 *   2. A league waiting for a credential (null attempt time) sorted FIRST in both bounded
 *      selectors, holding a slot every tick for a database read that declines it.
 *   3. Sync-state rows of deleted leagues were never removed and read as stale leagues (128 rows).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  prisma: {
    league: { groupBy: vi.fn() },
    leagueSyncState: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))

import {
  FULL_LANE_MAX_PER_PROVIDER,
  enumerateConnectedLeagues,
  fullLaneSliceSize,
} from '@/lib/import-os/collector/enumerate'
import {
  credentialSkipReason,
  isAwaitingCredentialState,
} from '@/lib/import-os/collector/credentialSkip'
import {
  ORPHAN_MIN_AGE_DAYS,
  pruneOrphanedLeagueSyncStates,
} from '@/lib/import-os/collector/pruneOrphanedSyncStates'

const AT = (iso: string) => new Date(iso)

function groups(n: number, provider = 'sleeper') {
  return Array.from({ length: n }, (_, i) => ({
    platform: provider,
    platformLeagueId: `L${String(i).padStart(4, '0')}`,
    season: 2026,
    sport: 'NFL',
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.prisma.leagueSyncState.findMany.mockResolvedValue([])
})

describe('fullLaneSliceSize — the slice grows with the portfolio', () => {
  it('reaches every league within 12 hours (24 half-hour ticks) up to the cap', () => {
    for (const eligible of [0, 1, 25, 600, 1036, 1200, 2000, 3000, 3600]) {
      const slice = fullLaneSliceSize({ eligibleForProvider: eligible, minPerProvider: 25 })
      expect(slice * 24).toBeGreaterThanOrEqual(eligible)
    }
  })

  it('never drops below the old floor and never exceeds the cap', () => {
    expect(fullLaneSliceSize({ eligibleForProvider: 3, minPerProvider: 25 })).toBe(25)
    expect(fullLaneSliceSize({ eligibleForProvider: 1036, minPerProvider: 25 })).toBe(44)
    expect(fullLaneSliceSize({ eligibleForProvider: 1_000_000, minPerProvider: 25 })).toBe(
      FULL_LANE_MAX_PER_PROVIDER,
    )
  })

  it('enumerate applies a function limit to the number of leagues found', async () => {
    h.prisma.league.groupBy.mockResolvedValue(groups(1036))
    const seen: number[] = []
    const conns = await enumerateConnectedLeagues(['sleeper'], (eligible) => {
      seen.push(eligible)
      return fullLaneSliceSize({ eligibleForProvider: eligible, minPerProvider: 25 })
    })
    expect(seen).toEqual([1036])
    expect(conns).toHaveLength(44)
  })
})

describe('a league waiting for a credential goes last, not first', () => {
  const waiting = {
    runKey: 'sleeper:L0000:2026',
    syncStatus: 'skipped',
    lastError: credentialSkipReason('sleeper'),
    lastAttemptedSyncAt: null,
  }

  it('recognises the pre-flight row, and not a gone league or a plain never-attempted one', () => {
    expect(isAwaitingCredentialState(waiting)).toBe(true)
    expect(isAwaitingCredentialState({ ...waiting, lastAttemptedSyncAt: AT('2026-12-01T00:00:00Z') })).toBe(false)
    expect(isAwaitingCredentialState({ ...waiting, lastError: 'league gone at provider: x' })).toBe(false)
    expect(isAwaitingCredentialState({ syncStatus: null, lastError: null, lastAttemptedSyncAt: null })).toBe(false)
  })

  it('🛑 does not take the slot from a league that can actually sync', async () => {
    h.prisma.league.groupBy.mockResolvedValue(groups(3))
    h.prisma.leagueSyncState.findMany.mockResolvedValue([
      waiting,
      { runKey: 'sleeper:L0001:2026', lastAttemptedSyncAt: AT('2026-12-04T10:00:00Z') },
      { runKey: 'sleeper:L0002:2026', lastAttemptedSyncAt: AT('2026-12-04T09:00:00Z') },
    ])
    const conns = await enumerateConnectedLeagues(['sleeper'], 2)
    expect(conns.map((c) => c.runKey)).toEqual(['sleeper:L0002:2026', 'sleeper:L0001:2026'])
  })

  it('is still selected when a slot is free, so a newly stored credential is picked up', async () => {
    h.prisma.league.groupBy.mockResolvedValue(groups(3))
    h.prisma.leagueSyncState.findMany.mockResolvedValue([
      waiting,
      { runKey: 'sleeper:L0001:2026', lastAttemptedSyncAt: AT('2026-12-04T10:00:00Z') },
      { runKey: 'sleeper:L0002:2026', lastAttemptedSyncAt: AT('2026-12-04T09:00:00Z') },
    ])
    // A limit at or above the portfolio keeps everyone, in base order.
    const all = await enumerateConnectedLeagues(['sleeper'], 3)
    expect(all.map((c) => c.runKey)).toContain('sleeper:L0000:2026')
  })
})

describe('pruneOrphanedLeagueSyncStates', () => {
  it('deletes only rows with no league and untouched for a week, in a bounded batch', async () => {
    h.prisma.$executeRaw.mockResolvedValue(128)
    const now = AT('2026-12-04T16:00:00Z')
    const out = await pruneOrphanedLeagueSyncStates({ now })
    expect(out).toEqual({
      ran: true,
      deleted: 128,
      cutoff: new Date(now.getTime() - ORPHAN_MIN_AGE_DAYS * 86_400_000).toISOString(),
    })
    const [strings, cutoff, batch] = h.prisma.$executeRaw.mock.calls[0]!
    const sql = (strings as string[]).join('?')
    expect(sql).toMatch(/DELETE FROM league_sync_state/)
    expect(sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM leagues l/)
    expect(sql).toMatch(/l\.season = s\.season/)
    expect(sql).toMatch(/coalesce\(s\."lastAttemptedSyncAt", s\."updatedAt"\) < \?/)
    expect(sql).toMatch(/LIMIT \?/)
    expect(cutoff).toEqual(AT('2026-11-27T16:00:00Z'))
    expect(batch).toBe(500)
  })

  it('reports a failure instead of throwing', async () => {
    h.prisma.$executeRaw.mockRejectedValue(new Error('db down'))
    await expect(pruneOrphanedLeagueSyncStates()).resolves.toEqual({ ran: false, reason: 'db down' })
  })
})
