/**
 * The Chop page's Redemption card shows THIS season (lib/guillotine/redemptionLoad.ts, 2026-12-15).
 *
 * The re-entry draft's run record is kept in League.settings and was keyed by week alone, so in the league's next
 * season the card showed last season's comeback as if it had just happened, and never showed who was in line.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Row = Record<string, unknown>
const { world } = vi.hoisted(() => ({
  world: { settings: {} as Record<string, unknown>, guilly: [] as Array<Record<string, unknown>>, redraft: [] as Array<Record<string, unknown>>, states: [] as Array<Record<string, unknown>> },
}))

vi.mock('@/lib/prisma', () => {
  const time = (v: unknown) => (v as Date).getTime()
  return {
    prisma: {
      league: { findUnique: async () => ({ settings: world.settings, season: 2027 }) },
      guillotineSeason: {
        findFirst: async ({ where }: { where: { id?: { not: string }; createdAt?: { lt: Date } } }) =>
          world.guilly
            .filter((r) => (!where.id || r.id !== where.id.not) && (!where.createdAt || time(r.createdAt) < time(where.createdAt.lt)))
            .sort((a, b) => time(b.createdAt) - time(a.createdAt))[0] ?? null,
      },
      redraftSeason: { findFirst: async () => [...world.redraft].sort((a, b) => (b.season as number) - (a.season as number))[0] ?? null },
      guillotineRosterState: {
        findMany: async ({ where }: { where: { choppedAt: { not: null; gte?: Date } } }) =>
          world.states.filter((s) => s.choppedAt != null && (!where.choppedAt.gte || time(s.choppedAt) >= time(where.choppedAt.gte))),
      },
      guillotinePeriodScore: {
        findMany: async ({ where }: { where: { rosterId: { in: string[] } } }) =>
          where.rosterId.in.map((rosterId) => ({ rosterId, weekOrPeriod: world.states.find((s) => s.rosterId === rosterId)!.choppedInPeriod, periodPoints: 100 })),
      },
      dispersalDraft: { findUnique: async () => ({ status: 'completed' }) },
    },
  }
})
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, id.toUpperCase()])) }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadPickemSeasonPoints: async () => new Map<string, number>() }))

import { loadRedemptionView } from '@/lib/guillotine/redemptionLoad'

const at = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const S1 = { id: 'S1', season: 2026, createdAt: at('2026-02-01') }
const S2 = { id: 'S2', season: 2027, createdAt: at('2027-02-01') }
const G1 = { id: 'G1', season: 2026, redraftSeasonId: 'S1', createdAt: at('2026-03-20'), currentScoringPeriod: 14 }
const G2 = { id: 'G2', season: 2027, redraftSeasonId: 'S2', createdAt: at('2027-03-20'), currentScoringPeriod: 4 }
const REDEMPTION = { enabled: true, week: 10, lookbackWeeks: 1, returningTeams: 1 }
const LAST_SEASON_RUN: Row = { week: 10, status: 'opened', draftId: 'd-old', rosterIds: ['old'], at: '2026-06-02T00:00:00.000Z' }
const chopped = (rosterId: string, when: string, week: number) => ({ rosterId, choppedAt: at(when), choppedInPeriod: week })

beforeEach(() => {
  world.settings = { guillotineRedemption: REDEMPTION }
  world.guilly = [G1, G2]
  world.redraft = [S1, S2]
  world.states = [chopped('a', '2027-04-06', 2), chopped('b', '2027-04-20', 4)]
})

describe('season two', () => {
  it.each([
    ['an old record with no season on it', LAST_SEASON_RUN],
    ['a record that names last season', { ...LAST_SEASON_RUN, seasonId: 'G1' }],
  ])('🛑 last season’s comeback is not shown as this season’s (%s): the card shows who is in line', async (_what, run) => {
    world.settings = { guillotineRedemption: REDEMPTION, guillotineReentryRun: run }
    const view = await loadRedemptionView('L1', 'b')
    expect(view!.reentry).toBeNull()
    expect(view!.standings.map((c) => c.rosterId)).toEqual(['b', 'a'])
    expect(view!.returning).toMatchObject({ rosterId: 'b', isMe: true })
  })

  it('this season’s comeback is shown, named or dated', async () => {
    for (const run of [{ ...LAST_SEASON_RUN, seasonId: 'G2', rosterIds: ['b'], draftId: 'd-new' }, { ...LAST_SEASON_RUN, at: '2027-05-25T00:00:00.000Z', rosterIds: ['b'], draftId: 'd-new' }]) {
      world.settings = { guillotineRedemption: REDEMPTION, guillotineReentryRun: run }
      const view = await loadRedemptionView('L1', 'b')
      expect(view!.reentry).toMatchObject({ status: 'opened', draftId: 'd-new', draftStatus: 'completed', href: '/league/L1/dispersal-draft/d-new', returned: [{ rosterId: 'b', name: 'B', isMe: true }] })
      expect(view!.standings).toEqual([])
    }
  })

  it('only teams chopped this season are in line', async () => {
    // A row from last season that was never cleared.
    world.states = [chopped('stale', '2026-05-05', 9), chopped('a', '2027-04-06', 2)]
    const view = await loadRedemptionView('L1', null)
    expect(view!.standings.map((c) => c.rosterId)).toEqual(['a'])
  })
})

describe('renewed for a new season and not drafted yet', () => {
  it('🛑 nobody is in line, and last season’s comeback is not shown', async () => {
    world.guilly = [G1]
    world.states = [chopped('x', '2026-04-07', 2), chopped('y', '2026-04-21', 4)]
    world.settings = { guillotineRedemption: REDEMPTION, guillotineReentryRun: LAST_SEASON_RUN }
    const view = await loadRedemptionView('L1', null)
    expect(view).toMatchObject({ week: 10, reentry: null, returning: null, standings: [] })
  })
})

describe('a league in its first season is unchanged', () => {
  beforeEach(() => {
    world.guilly = [G1]
    world.redraft = [S1]
    world.states = [chopped('a', '2026-04-07', 2), chopped('b', '2026-04-21', 4)]
  })

  it('its comeback is shown', async () => {
    world.settings = { guillotineRedemption: REDEMPTION, guillotineReentryRun: LAST_SEASON_RUN }
    const view = await loadRedemptionView('L1', null)
    expect(view!.reentry).toMatchObject({ status: 'opened', draftId: 'd-old', returned: [{ rosterId: 'old', name: 'OLD', isMe: false }] })
  })

  it('and before it runs, every chopped team is in line', async () => {
    const view = await loadRedemptionView('L1', null)
    expect(view!.reentry).toBeNull()
    expect(view!.standings.map((c) => c.rosterId)).toEqual(['b', 'a'])
  })
})
