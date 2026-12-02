/**
 * `rescorePreLeagueWeeks` (2026-11-29): a season loaded before a scoring fix keeps its pre-league pairings
 * and gets new scores from the stats on file — every pre-league week, only pre-league weeks, sealed final
 * again afterwards (scoring marks a game in play). The backfill itself never revisits a loaded week.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  recalc: vi.fn(async (_s: string, _w: number) => ({ updated: 4, incomplete: 0, summaries: [] })),
  updateMany: vi.fn(async (_a: unknown) => ({ count: 4 })),
  findMany: vi.fn(async (_a: unknown) => [{ week: 1 }, { week: 2 }, { week: 3 }]),
  standings: vi.fn(async () => undefined),
  create: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findUnique: vi.fn(async () => ({ id: 'S', currentWeek: 4 })) },
    redraftMatchup: { findMany: h.findMany, updateMany: h.updateMany, createMany: h.create },
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: vi.fn(async () => false) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ recalculateMatchupsForSeasonWeek: h.recalc }))
vi.mock('@/lib/redraft/playerWeeklyScoreService', () => ({ syncPlayerWeeklyScoresForRedraftSeason: vi.fn() }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: h.standings }))

import { rescorePreLeagueWeeks } from '@/lib/redraft/preLeagueWeeks'

beforeEach(() => vi.clearAllMocks())

describe('rescorePreLeagueWeeks', () => {
  it('re-scores every pre-league week the season has, and only those', async () => {
    const out = await rescorePreLeagueWeeks('S')
    expect(out).toEqual({ weeks: [1, 2, 3], failures: [] })
    expect(h.findMany.mock.calls[0]![0]).toMatchObject({ where: { seasonId: 'S', type: 'pre_league' } })
    expect(h.recalc.mock.calls.map((c) => c[1])).toEqual([1, 2, 3])
    expect(h.create).not.toHaveBeenCalled()
  })

  it('seals each week final again, pre-league rows only, then refreshes the standings', async () => {
    await rescorePreLeagueWeeks('S')
    expect(h.updateMany.mock.calls.map((c) => c[0])).toEqual([1, 2, 3].map((week) => ({
      where: { seasonId: 'S', week, type: 'pre_league' }, data: { status: 'final' },
    })))
    expect(h.standings).toHaveBeenCalledWith('S', 4)
  })

  it('a week that fails to score is reported, still sealed, and the rest go on', async () => {
    h.recalc.mockImplementationOnce(async () => { throw new Error('no stats') })
    const out = await rescorePreLeagueWeeks('S')
    expect(out.failures).toEqual([{ week: 1, step: 'score', error: 'no stats' }])
    expect(h.recalc).toHaveBeenCalledTimes(3)
    expect(h.updateMany).toHaveBeenCalledTimes(3)
  })
})
