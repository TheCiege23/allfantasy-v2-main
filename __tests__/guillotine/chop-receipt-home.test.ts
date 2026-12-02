/**
 * @vitest-environment node
 *
 * The home extras carry each chopped week's stored record (lib/league-specialty/guillotineHome.ts →
 * lib/guillotine/chopReceipt.ts): when the chop ran, its tiebreak step, and corrections after it. An event log
 * that cannot be read leaves the records empty of those fields, never fails the home.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ eventWheres: [] as unknown[], events: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ season: 2026 })) },
    roster: { findMany: vi.fn(async () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }]) },
    guillotineRosterState: { findMany: vi.fn(async () => [{ rosterId: 'b', choppedInPeriod: 1, choppedAt: new Date('2026-10-20T13:00:00Z') }]) },
    guillotinePeriodScore: {
      findMany: vi.fn(async () => [
        { rosterId: 'a', weekOrPeriod: 1, periodPoints: 100 },
        { rosterId: 'b', weekOrPeriod: 1, periodPoints: 60 },
        { rosterId: 'c', weekOrPeriod: 1, periodPoints: 60 },
      ]),
    },
    guillotineWaiverRelease: { findMany: vi.fn(async () => []) },
    guillotineEventLog: {
      findMany: (args: { where: unknown }) => {
        h.eventWheres.push(args.where)
        return h.events()
      },
    },
  },
}))
vi.mock('@/lib/guillotine/GuillotineDangerEngine', () => ({ getDangerTiers: vi.fn(async () => []) }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn(async () => ({ dangerMarginPoints: 3 })) }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({
  resolveRosterDisplayNames: vi.fn(async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `Team ${id.toUpperCase()}`]))),
}))

import { buildGuillotineHomeExtras } from '@/lib/league-specialty/guillotineHome'

describe('home extras — chop records', () => {
  beforeEach(() => {
    h.eventWheres.length = 0
  })

  it('reads the chop and correction events and carries what they stored', async () => {
    h.events.mockResolvedValue([
      { eventType: 'stat_correction', createdAt: new Date('2026-10-22T10:00:00Z'), metadata: { season: 2026, week: 1, changes: [{ engineRosterId: 'c', before: 59, after: 60 }] } },
      { eventType: 'chop', createdAt: new Date('2026-10-20T13:00:02Z'), metadata: { weekOrPeriod: 1, choppedRosterIds: ['b'], tiebreakStepUsed: 'season_points', commissionerOverride: false } },
    ])
    const home = await buildGuillotineHomeExtras('L1', 'NBA', 2)
    expect(h.eventWheres).toEqual([{ leagueId: 'L1', eventType: { in: ['chop', 'stat_correction'] } }])
    expect(home.chopRecords).toEqual([
      {
        week: 1,
        ranAt: '2026-10-20T13:00:00.000Z',
        tiebreakStepUsed: 'season_points',
        commissionerDecided: false,
        corrections: [{ rosterId: 'c', before: 59, after: 60 }],
        correctedAt: '2026-10-22T10:00:00.000Z',
        chopDisputed: false,
        wouldHaveChoppedRosterIds: [],
      },
    ])
  })

  it('an unreadable event log keeps the time of the chop and nothing invented', async () => {
    h.events.mockRejectedValue(new Error('db down'))
    const home = await buildGuillotineHomeExtras('L1', 'NBA', 2)
    expect(home.chopRecords).toEqual([
      expect.objectContaining({ week: 1, ranAt: '2026-10-20T13:00:00.000Z', tiebreakStepUsed: null, corrections: [] }),
    ])
  })
})
