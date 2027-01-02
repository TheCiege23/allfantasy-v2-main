import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `readActivityWindow`: when a league last had a move, and how many it has.
 *
 * The newest move used to come from its own lookup, ordered by date. In a league with no moves the database read every
 * league's moves before giving up (6.8 s on production 2027-01-01), and a commissioner's league page waited for it. The
 * fake database below therefore answers the grouped read only: asking it for a single newest row fails these tests.
 */
const mocks = vi.hoisted(() => ({ leagueFindFirst: vi.fn(), groupBy: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: mocks.leagueFindFirst },
    decisionOsImportedActivity: { groupBy: mocks.groupBy },
  },
}))

import { readActivityWindow } from '@/lib/league-history/leagueWarehouseReads'

const group = (activityType: string, count: number, newest: string) => ({
  activityType,
  _count: { _all: count },
  _max: { occurredAt: new Date(newest) },
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.leagueFindFirst.mockResolvedValue({ platform: 'sleeper', platformLeagueId: 'sl-1' })
  mocks.groupBy.mockResolvedValue([])
})

describe('readActivityWindow', () => {
  it.each([
    ['first', ['2026-12-30T05:00:00Z', '2026-12-01T00:00:00Z', '2026-11-02T00:00:00Z']],
    ['in the middle', ['2026-12-01T00:00:00Z', '2026-12-30T05:00:00Z', '2026-11-02T00:00:00Z']],
    ['last', ['2026-11-02T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-30T05:00:00Z']],
  ])('takes the newest move of any kind when it comes %s', async (_where, [trade, waiver, move]) => {
    mocks.groupBy.mockResolvedValue([group('trade', 3, trade), group('waiver', 12, waiver), group('roster_move', 5, move)])
    expect(await readActivityWindow('lg-1')).toEqual({
      lastActivityAt: new Date('2026-12-30T05:00:00Z'), tradeCount: 3, waiverCount: 12, eventCount: 20,
    })
  })

  it('says a league with no moves has none', async () => {
    expect(await readActivityWindow('lg-1', true)).toEqual({ lastActivityAt: null, tradeCount: 0, waiverCount: 0, eventCount: 0 })
  })

  it('asks once, for the newest date and the count together, and only about this league', async () => {
    await readActivityWindow('lg-1', true)
    expect(mocks.groupBy).toHaveBeenCalledTimes(1)
    expect(mocks.groupBy).toHaveBeenCalledWith({
      by: ['activityType'],
      where: {
        OR: [{ afLeagueId: 'lg-1' }, { providerLeagueId: 'lg-1' }, { provider: 'sleeper', providerLeagueId: 'sl-1' }],
        activityType: { in: ['trade', 'waiver', 'roster_move'] },
      },
      _count: { _all: true },
      _max: { occurredAt: true },
    })
  })

  it('counts every kind of activity when it is not limited to moves', async () => {
    await readActivityWindow('lg-1')
    expect(mocks.groupBy.mock.calls[0][0].where).not.toHaveProperty('activityType')
  })
})
