/**
 * A commissioner's drop is held on waivers like a manager's (owner, 2026-11-29: "waivers like Sleeper").
 * The release list in League.settings, and the hold maths reading it.
 */
import { describe, expect, it } from 'vitest'
import { COMMISSIONER_DROP_RELEASES_KEY, readCommissionerDropReleases, withCommissionerDropRelease } from '@/lib/waiver-wire/commissionerDropReleases'
import { activeDropHolds } from '@/lib/waiver-wire/dropped-player-waivers'

describe('commissioner drop releases', () => {
  const now = new Date('2026-11-29T12:00:00Z')

  it('adds a release, keeps the other settings, and trims releases older than 14 days', () => {
    const old = { playerId: 'old', rosterId: 'r1', at: '2026-11-01T00:00:00Z' }
    const recent = { playerId: 'p1', rosterId: 'r1', at: '2026-11-28T00:00:00Z' }
    const next = withCommissionerDropRelease({ keep: true, [COMMISSIONER_DROP_RELEASES_KEY]: [old, recent] }, { playerId: 'p2', rosterId: 'r2', at: now.toISOString() }, now)
    expect(next.keep).toBe(true)
    expect(readCommissionerDropReleases(next).map((r) => r.playerId)).toEqual(['p1', 'p2'])
  })

  it('ignores junk in the stored list', () => {
    expect(readCommissionerDropReleases({ [COMMISSIONER_DROP_RELEASES_KEY]: [null, { playerId: 1 }, { playerId: 'p', rosterId: 'r', at: 'not a date' }] })).toEqual([])
    expect(readCommissionerDropReleases(null)).toEqual([])
  })

  it('a release inside the waiver period is a hold; one past it is not', () => {
    const rows = [
      { dropPlayerId: 'fresh', processedAt: new Date('2026-11-29T00:00:00Z'), rosterId: 'r1' },
      { dropPlayerId: 'stale', processedAt: new Date('2026-11-25T00:00:00Z'), rosterId: 'r1' },
    ]
    const holds = activeDropHolds(rows, now, 48)
    expect(holds.has('fresh')).toBe(true)
    expect(holds.has('stale')).toBe(false)
  })
})
