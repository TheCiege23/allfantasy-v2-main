/**
 * The alert sweep asks one question per manager: which starters are out? It must not pay for the
 * portfolio's league advice (recommendations and waiver state), which no alert reads.
 *
 * Production, 2026-12-26: the sweep's per-manager loop took 131 to 203 seconds of a 300-second limit.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rosters: vi.fn(),
  resolvePlayers: vi.fn(),
  injuries: vi.fn(),
  recommendations: vi.fn(),
  waiverStates: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    roster: { findMany: h.rosters },
    league: { findMany: vi.fn(async () => []) },
    leagueTeam: { findMany: vi.fn(async () => []) },
    userProfile: { findUnique: vi.fn(async () => ({ sleeperUserId: null })) },
    fantasyProjection: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/shared-services/player-identity', () => ({ resolvePlayers: h.resolvePlayers }))
vi.mock('@/lib/decision-os/world/injuryEnrichedWorld', () => ({ resolveInjuryContext: vi.fn(async () => ({ byId: new Map() })) }))
vi.mock('@/lib/decision-os/world/scheduleBye', () => ({ resolveScheduleContext: vi.fn(async () => ({ byTeam: new Map() })) }))
vi.mock('@/lib/injuries/injuryReadPort', () => ({ resolveInjuryFacts: h.injuries }))
vi.mock('@/lib/shared-services/league-hub/userOsRecommendations', () => ({ assembleUserOsRecommendations: h.recommendations }))
vi.mock('@/lib/shared-services/league-hub/waiverWorldState', () => ({ resolveLeagueWaiverWorldStates: h.waiverStates }))
vi.mock('@/lib/core-app/playerProjections', () => ({ latestProjectionWeek: vi.fn(async () => null) }))
vi.mock('@/lib/chimmy-alerts/injuryFanOut', () => ({ loadNflWeekKickoffs: vi.fn(async () => ({})) }))

import { hydrateInjuredStarters } from '@/lib/chimmy-alerts/hydrateInjuredStarters'
import { assembleCrossLeaguePlayerPortfolio } from '@/lib/shared-services/league-hub/crossLeaguePlayerPortfolio'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { baseRoster, resolutionFor } from '../cross-league-player/fixtures'

const NOW = new Date('2026-12-26T18:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  const base = baseRoster()
  h.rosters.mockResolvedValue([
    baseRoster({
      league: { ...base.league, platform: 'espn' },
      playerData: {
        lineup_sections: {
          starters: [{ id: 'p1', name: 'Player p1', position: 'RB', team: 'BUF' }],
          bench: [{ id: 'p2', name: 'Player p2', position: 'RB', team: 'MIA' }],
          ir: [], taxi: [], devy: [],
        },
      },
    }),
  ])
  h.resolvePlayers.mockResolvedValue([resolutionFor('p1'), resolutionFor('p2')])
  h.injuries.mockResolvedValue({
    byPlayer: new Map([[normalizeMatchName('Player p1'), { playerName: 'Player p1', status: 'Out', date: null, fetchedAt: NOW, stale: false }]]),
    ambiguous: [],
    newestFetchedAt: NOW,
    feedStale: false,
  })
  h.recommendations.mockResolvedValue({
    accessDenied: false,
    bundle: { lineup: [], waiver: [], trade: [], roster: [], playoff: [], strategy: [] },
  })
  h.waiverStates.mockResolvedValue(new Map())
})

describe('hydrateInjuredStarters cost', () => {
  it('finds the starter who is out without building league advice', async () => {
    const result = await hydrateInjuredStarters({ appUserId: 'user-1', requestTime: NOW })
    expect(result.injuredStarters).toHaveLength(1)
    expect(result.injuredStarters[0]).toMatchObject({ playerName: 'Player p1', designation: 'Out', platform: 'ESPN' })
    expect(result.injuredStarters[0]!.replacement?.playerName).toBe('Player p2')
    expect(h.recommendations).not.toHaveBeenCalled()
    expect(h.waiverStates).not.toHaveBeenCalled()
  })

  it('leaves the advice in place for every other reader of the portfolio', async () => {
    await assembleCrossLeaguePlayerPortfolio({ appUserId: 'user-1', requestTime: NOW })
    expect(h.recommendations).toHaveBeenCalledTimes(1)
    expect(h.waiverStates).toHaveBeenCalledTimes(1)
  })
})
