/**
 * Redemption's tie-break (lib/guillotine/redemption.ts, 2026-12-03): two chopped teams level on total are separated
 * first by their pick'em season points (lib/guillotine/pickem.ts), then by the more recent chop, then roster id.
 * And the Chop page's Redemption card (lib/guillotine/redemptionLoad.ts) reads those points to order its line.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({ pickem: vi.fn(async () => new Map<string, number>()) }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => ({ settings: { guillotineRedemption: { enabled: true, week: 10, lookbackWeeks: 1, returningTeams: 1 } }, season: 2026 }) },
    guillotineRosterState: {
      findMany: async () => [
        { rosterId: 'early', choppedInPeriod: 3 },
        { rosterId: 'late', choppedInPeriod: 6 },
      ],
    },
    guillotinePeriodScore: {
      findMany: async () => [
        { rosterId: 'early', weekOrPeriod: 3, periodPoints: 100 },
        { rosterId: 'late', weekOrPeriod: 6, periodPoints: 100 },
      ],
    },
  },
}))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, id.toUpperCase()])) }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadPickemSeasonPoints: h.pickem }))

import { planRedemption, type GuillotineRedemption } from '@/lib/guillotine/redemption'
import { loadRedemptionView } from '@/lib/guillotine/redemptionLoad'

const ON: GuillotineRedemption = { enabled: true, week: 10, lookbackWeeks: 1, returningTeams: 1, pickSeconds: 120 }
const chopped = [{ rosterId: 'early', choppedInPeriod: 3 }, { rosterId: 'late', choppedInPeriod: 6 }, { rosterId: 'mid', choppedInPeriod: 5 }]
const scores = [
  { rosterId: 'early', week: 3, points: 100 },
  { rosterId: 'late', week: 6, points: 100 },
  { rosterId: 'mid', week: 5, points: 120 },
]

describe('the tie-break', () => {
  it('without pick’em points the old order stands: total, then the more recent chop', () => {
    expect(planRedemption({ redemption: ON, chopped, scores })!.standings.map((c) => c.rosterId)).toEqual(['mid', 'late', 'early'])
  })

  it('🛑 level on total, the more pick’em points goes first — ahead of the more recent chop', () => {
    const plan = planRedemption({ redemption: ON, chopped, scores, pickemPoints: new Map([['early', 4], ['late', 1]]) })
    expect(plan!.standings.map((c) => c.rosterId)).toEqual(['mid', 'early', 'late'])
  })

  it('pick’em never beats a higher total, and level points fall through to the recent chop', () => {
    const plan = planRedemption({ redemption: ON, chopped, scores, pickemPoints: new Map([['early', 9], ['late', 9], ['mid', 0]]) })
    expect(plan!.standings.map((c) => c.rosterId)).toEqual(['mid', 'late', 'early'])
    // A roster missing from the map has 0.
    expect(planRedemption({ redemption: ON, chopped, scores, pickemPoints: new Map([['early', 1]]) })!.standings.map((c) => c.rosterId)).toEqual(['mid', 'early', 'late'])
  })
})

describe('the Chop page’s Redemption card', () => {
  beforeEach(() => h.pickem.mockReset())

  it('orders its line with the season’s pick’em points', async () => {
    h.pickem.mockResolvedValue(new Map([['early', 2]]))
    const view = await loadRedemptionView('L1', 'early')
    expect(h.pickem).toHaveBeenCalledWith('L1', 2026)
    expect(view!.standings.map((c) => c.rosterId)).toEqual(['early', 'late'])
    expect(view!.returning).toMatchObject({ rosterId: 'early', isMe: true })
  })

  it('no pick’em points: the more recent chop, as before', async () => {
    h.pickem.mockResolvedValue(new Map())
    expect((await loadRedemptionView('L1', null))!.returning?.rosterId).toBe('late')
  })
})
