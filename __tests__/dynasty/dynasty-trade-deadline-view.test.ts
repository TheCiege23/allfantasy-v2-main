/**
 * The dynasty settings page shows the deadline trades obey: `League.tradeDeadlineWeek`, not the dynasty config's
 * copy, which is empty for every dynasty league in production (634 of 652 have a league deadline; measured
 * 2026-12-01). And "no deadline" can be saved: a null used to keep the old week.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: null as null | Record<string, unknown>,
  existing: null as null | Record<string, unknown>,
  upsert: vi.fn(async (args: { update: Record<string, unknown> }) => ({ leagueId: 'L1', ...args.update })),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => m.league) },
    dynastyLeagueConfig: { findUnique: vi.fn(async () => m.existing), upsert: m.upsert },
  },
}))

import { getEffectiveDynastySettings, upsertDynastyConfig } from '@/lib/dynasty-core/DynastySettingsService'

beforeEach(() => {
  vi.clearAllMocks()
  m.league = { id: 'L1', leagueSize: 12, sport: 'NFL', settings: {}, userId: 'u', tradeDeadlineWeek: 13, dynastyConfig: { tradeDeadlineWeek: null } }
  m.existing = { tradeDeadlineWeek: 10, regularSeasonWeeks: 14 }
})

describe('the dynasty settings view', () => {
  it('shows the league\'s deadline', async () => {
    expect((await getEffectiveDynastySettings('L1'))?.tradeDeadlineWeek).toBe(13)
  })

  it('no league deadline reads as none, whatever the config copy says', async () => {
    m.league = { ...m.league!, tradeDeadlineWeek: null, dynastyConfig: { tradeDeadlineWeek: 9 } }
    expect((await getEffectiveDynastySettings('L1'))?.tradeDeadlineWeek).toBeNull()
  })
})

describe('the config copy', () => {
  it('null clears it; left out keeps it', async () => {
    expect((await upsertDynastyConfig('L1', { tradeDeadlineWeek: null })).tradeDeadlineWeek).toBeNull()
    expect((await upsertDynastyConfig('L1', {})).tradeDeadlineWeek).toBe(10)
  })
})
