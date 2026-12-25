import { describe, expect, it, vi } from 'vitest'

/**
 * League health on My Leagues (2026-12-02): the meter's latest weekly score on each league you run, read from the points
 * the meter already saves — never recomputed, never shown once it has gone stale.
 */
const rows: Array<{ id: string; platform?: string | null; settings: unknown; status?: string | null; lifecycleState?: string | null; lastSyncedAt?: Date | null }> = []
const findMany = vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => rows.filter((r) => where.id.in.includes(r.id)))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findMany: (a: { where: { id: { in: string[] } } }) => findMany(a) } } }))
// Where each AllFantasy league is in its year; a league missing here reads as in season.
const stageOf = new Map<string, string>()
const stages = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, stageOf.get(id) ?? 'in_season'])))
vi.mock('@/lib/commissioner/weeklyChecklistService', () => ({ nativeSeasonStages: (ids: string[]) => stages(ids) }))

import { attachLeagueHealth, leagueHealthChip } from '@/lib/core-app/attachLeagueHealth'

const NOW = new Date('2026-12-02T12:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString()

describe('leagueHealthChip', () => {
  it('the latest point, its tone, and the change from the point before', () => {
    expect(leagueHealthChip({ health_history: [{ at: daysAgo(9), score: 70 }, { at: daysAgo(2), score: 76 }] }, NOW)).toEqual({ score: 76, tone: 'good', change: 6 })
    expect(leagueHealthChip({ health_history: [{ at: daysAgo(3), score: 50 }] }, NOW)).toEqual({ score: 50, tone: 'warn', change: null })
    expect(leagueHealthChip({ health_history: [{ at: daysAgo(10), score: 60 }, { at: daysAgo(3), score: 40 }] }, NOW)).toEqual({ score: 40, tone: 'bad', change: -20 })
  })

  it('no chip without a point, or once the newest is over two weeks old', () => {
    expect(leagueHealthChip({}, NOW)).toBeNull()
    expect(leagueHealthChip(null, NOW)).toBeNull()
    expect(leagueHealthChip({ health_history: [{ at: daysAgo(15), score: 80 }] }, NOW)).toBeNull()
    expect(leagueHealthChip({ health_history: [{ at: daysAgo(13), score: 80 }] }, NOW)?.score).toBe(80)
  })
})

describe('attachLeagueHealth', () => {
  it('fills only the leagues you commission, in one query', async () => {
    rows.length = 0
    rows.push({ id: 'a', platform: 'allfantasy', settings: { health_history: [{ at: daysAgo(1), score: 88 }] } }, { id: 'b', platform: 'allfantasy', settings: { health_history: [{ at: daysAgo(1), score: 30 }] } })
    findMany.mockClear()
    const leagues: Array<{ id: string; isCommissioner: boolean; health?: unknown }> = [
      { id: 'a', isCommissioner: true },
      { id: 'b', isCommissioner: false },
      { id: 'c', isCommissioner: true },
    ]
    await attachLeagueHealth(leagues, NOW)
    expect(findMany).toHaveBeenCalledTimes(1)
    expect(findMany.mock.calls[0][0].where.id.in).toEqual(['a', 'c'])
    expect(leagues.map((l) => l.health)).toEqual([{ score: 88, tone: 'good', change: null }, null, null])
  })

  it('a failed read leaves every league without a chip, and does not throw', async () => {
    findMany.mockImplementationOnce(async () => {
      throw new Error('db down')
    })
    const leagues: Array<{ id: string; isCommissioner: boolean; health?: unknown }> = [{ id: 'a', isCommissioner: true }]
    await expect(attachLeagueHealth(leagues, NOW)).resolves.toBeUndefined()
    expect(leagues[0].health).toBeNull()
  })

  it('no chip on an AllFantasy league out of its season, because its hub shows no score then either', async () => {
    rows.length = 0
    const fresh = { health_history: [{ at: daysAgo(1), score: 64 }] }
    rows.push(
      { id: 'live', platform: 'allfantasy', settings: fresh },
      { id: 'offseason', platform: 'allfantasy', settings: fresh },
      { id: 'new', platform: 'allfantasy', settings: fresh },
      { id: 'sleeper', platform: 'sleeper', status: 'in_season', lastSyncedAt: new Date(daysAgo(0.1)), settings: { health_history: [{ at: daysAgo(1), score: 64, rules: 2 }] } },
    )
    stageOf.clear()
    stageOf.set('offseason', 'between_seasons').set('new', 'before_first_season')
    stages.mockClear()
    const leagues: Array<{ id: string; isCommissioner: boolean; health?: { score: number } | null }> = ['live', 'offseason', 'new', 'sleeper'].map((id) => ({ id, isCommissioner: true }))
    await attachLeagueHealth(leagues, NOW)
    expect(leagues.map((l) => l.health?.score ?? null)).toEqual([64, null, null, 64])
    // Imported leagues have no season table of ours: only the AllFantasy ones are asked.
    expect(stages).toHaveBeenCalledWith(['live', 'offseason', 'new'])
  })

  it('a failed season read keeps the chips, as the hub keeps its score', async () => {
    rows.length = 0
    rows.push({ id: 'a', platform: 'allfantasy', settings: { health_history: [{ at: daysAgo(1), score: 70 }] } })
    stages.mockImplementationOnce(async () => {
      throw new Error('db down')
    })
    const leagues: Array<{ id: string; isCommissioner: boolean; health?: { score: number } | null }> = [{ id: 'a', isCommissioner: true }]
    await attachLeagueHealth(leagues, NOW)
    expect(leagues[0].health?.score).toBe(70)
  })

  it('an imported league shows it only in season, on a sync that is still running, and scored with its managers counted', async () => {
    const point = { health_history: [{ at: daysAgo(8), score: 60, rules: 2 }, { at: daysAgo(1), score: 71, rules: 2 }] }
    const base = { platform: 'sleeper', status: 'in_season', lifecycleState: 'in_season', lastSyncedAt: new Date(daysAgo(0.5)), settings: point }
    rows.length = 0
    rows.push(
      { ...base, id: 'on' },
      { ...base, id: 'no-status', status: null },
      { ...base, id: 'over', status: 'complete' },
      { ...base, id: 'undrafted', status: 'pre_draft' },
      { ...base, id: 'stopped', lastSyncedAt: new Date(daysAgo(3)) },
      { ...base, id: 'never', lastSyncedAt: null },
      // A 74 from before managers were counted is not shown, nor compared with today's 42.
      { ...base, id: 'old-rules', settings: { health_history: [{ at: daysAgo(1), score: 74 }] } },
      { ...base, id: 'mixed', settings: { health_history: [{ at: daysAgo(8), score: 74 }, { at: daysAgo(1), score: 42, rules: 2 }] } },
    )
    const leagues: Array<{ id: string; isCommissioner: boolean; health?: { score: number; change: number | null } | null }> = rows.map((r) => ({ id: r.id, isCommissioner: true }))
    await attachLeagueHealth(leagues, NOW)
    expect(Object.fromEntries(leagues.map((l) => [l.id, l.health ? [l.health.score, l.health.change] : null]))).toEqual({
      on: [71, 11], 'no-status': [71, 11], over: null, undrafted: null, stopped: null, never: null, 'old-rules': null, mixed: [42, null],
    })
  })
})
