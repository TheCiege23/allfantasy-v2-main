import { describe, it, expect, vi, beforeEach } from 'vitest'

import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
import { getGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'

const prismaMock = vi.hoisted(() => ({
  league: {
    findUnique: vi.fn(),
  },
  guillotineLeagueConfig: {
    findUnique: vi.fn(),
  },
  guillotineSeason: {
    findFirst: vi.fn(),
  },
  guillotineElimination: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  guillotineSurvivalLog: {
    findMany: vi.fn(),
  },
  guillotineWaiverRelease: {
    findMany: vi.fn(),
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))

describe('Guilly config and storyline gaps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('default elimination end week aligns with sport regular season when using fallback league settings', async () => {
    for (const sport of ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'] as const) {
      prismaMock.league.findUnique.mockResolvedValueOnce({
        id: 'league-1',
        sport,
        leagueVariant: 'guillotine',
        settings: {},
      })
      prismaMock.guillotineLeagueConfig.findUnique.mockResolvedValueOnce(null)

      const cfg = await getGuillotineConfig('league-1')
      expect(cfg).not.toBeNull()
      expect(cfg!.eliminationEndWeek).toBe(getGuillotineSportConfig(sport)?.regularSeasonWeeks)
    }
  })
})
