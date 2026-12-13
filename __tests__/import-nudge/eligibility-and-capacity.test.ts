import { beforeEach, describe, expect, it, vi } from 'vitest'

const { leagueFindFirst, leagueFindUnique, membership } = vi.hoisted(() => ({
  leagueFindFirst: vi.fn(),
  leagueFindUnique: vi.fn(),
  membership: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findFirst: leagueFindFirst, findUnique: leagueFindUnique } } }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: membership }))

import { isImportNudgeEligible } from '@/lib/import-nudge/eligibility'
import {
  FULL_TIER_TARGET_MINUTES,
  MIN_ALERT_SAMPLE,
  RECENT_TIER_TARGET_MINUTES,
  checkSyncCapacityAndAlert,
  summarizeSyncCapacity,
  type SyncCapacity,
  type SyncStateRow,
} from '@/lib/import-os/syncCapacity'

describe('isImportNudgeEligible', () => {
  beforeEach(() => {
    leagueFindFirst.mockReset().mockResolvedValue(null)
    leagueFindUnique.mockReset().mockResolvedValue({ userId: 'owner' })
    membership.mockReset().mockResolvedValue({ ok: true })
  })

  it('a member who does not own the league and imported nothing', async () => {
    expect(await isImportNudgeEligible('me', 'L1')).toBe(true)
    expect(leagueFindFirst).toHaveBeenCalledWith({ where: { userId: 'me', importedAt: { not: null } }, select: { id: true } })
  })
  it('not the owner', async () => {
    leagueFindUnique.mockResolvedValue({ userId: 'me' })
    expect(await isImportNudgeEligible('me', 'L1')).toBe(false)
  })
  it('not someone who already imported a league', async () => {
    leagueFindFirst.mockResolvedValue({ id: 'mine' })
    expect(await isImportNudgeEligible('me', 'L1')).toBe(false)
    expect(await isImportNudgeEligible('me', null)).toBe(false)
  })
  it('a non-member learns nothing — just false', async () => {
    membership.mockResolvedValue({ ok: false, status: 403 })
    expect(await isImportNudgeEligible('me', 'L1')).toBe(false)
    expect(leagueFindUnique).not.toHaveBeenCalled()
  })
})

const NOW = new Date('2026-12-12T18:00:00Z')
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000)
const full = (i: number, ageMin: number | null, provider = 'sleeper'): SyncStateRow => ({
  provider,
  leagueKey: `${provider}:${i}:2026`,
  lane: 'full',
  lastSuccessfulSyncAt: ageMin == null ? null : ago(ageMin),
})

describe('summarizeSyncCapacity', () => {
  it('counts on-time against each tier target, per platform', () => {
    const rows = [full(1, 60), full(2, FULL_TIER_TARGET_MINUTES + 1), full(3, null), full(4, 30, 'espn')]
    const c = summarizeSyncCapacity(rows, new Set(), NOW)
    expect(c.uniqueLeagues).toBe(4)
    expect(c.full).toMatchObject({ leagues: 4, onTime: 2, neverSynced: 1, onTimeShare: 0.5 })
    expect(c.providers.map((p) => [p.provider, p.leagues, p.full.onTime])).toEqual([
      ['sleeper', 3, 1],
      ['espn', 1, 1],
    ])
    expect(c.recent.onTimeShare).toBeNull()
  })

  it('a recently opened league is on time when either lane refreshed it', () => {
    const rows: SyncStateRow[] = [
      full(1, 300),
      { provider: 'sleeper', leagueKey: 'sleeper:1:2026', lane: 'active', lastSuccessfulSyncAt: ago(4) },
      full(2, 300),
    ]
    const c = summarizeSyncCapacity(rows, new Set(['sleeper:1:2026', 'sleeper:2:2026']), NOW)
    expect(c.uniqueLeagues).toBe(2)
    expect(c.recent).toMatchObject({ targetMinutes: RECENT_TIER_TARGET_MINUTES, leagues: 2, onTime: 1 })
  })

  it('below target only with a big enough sample', () => {
    const late = (n: number) => Array.from({ length: n }, (_, i) => full(i, FULL_TIER_TARGET_MINUTES * 2))
    expect(summarizeSyncCapacity(late(MIN_ALERT_SAMPLE - 1), new Set(), NOW).belowTarget).toBe(false)
    expect(summarizeSyncCapacity(late(MIN_ALERT_SAMPLE), new Set(), NOW).belowTarget).toBe(true)
    const healthy = Array.from({ length: 100 }, (_, i) => full(i, i < 96 ? 60 : FULL_TIER_TARGET_MINUTES * 2))
    expect(summarizeSyncCapacity(healthy, new Set(), NOW).belowTarget).toBe(false)
  })
})

describe('checkSyncCapacityAndAlert', () => {
  const capacity = (belowTarget: boolean) => ({ ...summarizeSyncCapacity([full(1, 60)], new Set(), NOW), belowTarget }) as SyncCapacity

  it('emails once when below target and the shared throttle allows it', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const r = await checkSyncCapacityAndAlert(NOW, { load: async () => capacity(true), claim: async () => true, send })
    expect(r.alerted).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toBe('League sync below 95% on time')
  })
  it('does not email when another replica already did (throttled)', async () => {
    const send = vi.fn()
    const r = await checkSyncCapacityAndAlert(NOW, { load: async () => capacity(true), claim: async () => false, send })
    expect(r.alerted).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
  it('does not even claim the throttle when on time', async () => {
    const claim = vi.fn(async () => true)
    const send = vi.fn()
    await checkSyncCapacityAndAlert(NOW, { load: async () => capacity(false), claim, send })
    expect(claim).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })
})
