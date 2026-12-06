/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  redraftSeason: vi.fn(),
  redraftRosters: vi.fn(),
  score: vi.fn(),
  transaction: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  final: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  redraftSeason: { findFirst: h.redraftSeason },
  redraftRoster: { findMany: h.redraftRosters },
  $transaction: h.transaction,
} }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ scoreRosterForWeek: h.score }))

import { publishMissingSGRedraftScores } from '@/lib/survivor-guillotine/redraftResults'

describe('Survivor Guillotine native redraft results', () => {
  const active = [{ id: 'legacy-a', redraftRosterId: 'redraft-a' }, { id: 'legacy-b', redraftRosterId: 'redraft-b' }]
  const finalScore = (points: number) => ({
    points, allFinal: true, starterCount: 1, scoredStarterCount: 1, missingPlayerIds: [],
  })

  beforeEach(() => {
    vi.resetAllMocks()
    h.redraftSeason.mockResolvedValue({ id: 'season' })
    h.redraftRosters.mockResolvedValue(active.map((roster) => ({ id: roster.redraftRosterId })))
    h.transaction.mockImplementation(async (run) => run({
      teamWeekResult: { updateMany: h.update, createMany: h.create, findMany: h.final },
    }))
  })

  it('waits for every active manager before publishing any unfinished team results', async () => {
    h.score.mockResolvedValueOnce(finalScore(0)).mockResolvedValueOnce({ ...finalScore(5), allFinal: false })
    expect(await publishMissingSGRedraftScores('league', 2026, 10, active, [])).toEqual([])
    expect(h.transaction).not.toHaveBeenCalled()
  })

  it('publishes a verified zero and fills missing rows without overwriting final scores', async () => {
    const previous = [{ rosterId: 'legacy-b', totalPoints: 42 }]
    h.redraftRosters.mockResolvedValueOnce([{ id: 'redraft-a' }])
    h.score.mockResolvedValueOnce(finalScore(0))
    h.final.mockResolvedValueOnce([...previous, { rosterId: 'legacy-a', totalPoints: 0 }])
    expect(await publishMissingSGRedraftScores('league', 2026, 10, active, previous)).toHaveLength(2)
    expect(h.score).toHaveBeenCalledExactlyOnceWith({ leagueId: 'league', rosterId: 'redraft-a', week: 10, seasonYear: 2026 })
    expect(h.update).toHaveBeenCalledExactlyOnceWith({
      where: { leagueId: 'league', season: 2026, week: 10, rosterId: 'legacy-a', status: { not: 'final' } },
      data: { totalPoints: 0, status: 'final' },
    })
    expect(h.create).toHaveBeenCalledExactlyOnceWith({
      data: [{ leagueId: 'league', season: 2026, week: 10, rosterId: 'legacy-a', totalPoints: 0, status: 'final' }],
      skipDuplicates: true,
    })
  })
})
