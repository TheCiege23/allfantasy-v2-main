import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCareerScreen: vi.fn(),
  getCareerWire: vi.fn(),
  getPausedSyncKeys: vi.fn(),
}))

// `selectResyncCandidates` stays real: its handling of the paused keys is what is under test.
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ getDashboardLeagueListForUser: vi.fn() }))
vi.mock('@/lib/core-app/careerScreen', () => ({ getCareerScreen: mocks.getCareerScreen }))
vi.mock('@/lib/core-app/careerWire', () => ({ getCareerWire: mocks.getCareerWire }))
vi.mock('@/lib/core-app/careerMilestones', () => ({
  buildLegacyStakes: () => ({ stakes: [] }),
  composeLegacyLine: () => null,
}))
vi.mock('@/lib/core-app/syncPreferences', () => ({ getPausedSyncKeys: mocks.getPausedSyncKeys }))

import { loadCareerDecisionInput } from '@/lib/core-app/careerDecisionInput'

const row = (id: string, platformLeagueId: string) => ({
  id,
  navigationLeagueId: id,
  name: id,
  platform: 'sleeper',
  platformLeagueId,
  hasUnifiedRecord: true,
  season: 2026,
  sport: 'NFL',
})

describe('loadCareerDecisionInput — paused leagues', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getCareerScreen.mockResolvedValue({ data: null, awards: null })
    mocks.getCareerWire.mockResolvedValue({ leagues: [] })
  })

  it('passes the paused league id, and only that one, to the Career Wire', async () => {
    mocks.getPausedSyncKeys.mockResolvedValue(new Set(['sleeper:111']))

    const result = await loadCareerDecisionInput({
      userId: 'u1',
      leagueRows: [row('paused-league', '111'), row('active-league', '222')],
      now: new Date('2026-10-04T18:00:00Z'),
    })

    expect(result).not.toBeNull()
    expect(mocks.getCareerWire).toHaveBeenCalledTimes(1)
    const args = mocks.getCareerWire.mock.calls[0][0]
    expect([...args.pausedLeagueIds]).toEqual(['paused-league'])
    // Paused is a status, not an exclusion: both leagues still go to the Wire.
    expect(args.leagues.map((l: { id: string }) => l.id)).toEqual(['paused-league', 'active-league'])
  })
})
