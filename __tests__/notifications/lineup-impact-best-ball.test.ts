/**
 * Best ball leagues never get a lineup alert (2026-12-03). Nobody sets a best ball lineup: the
 * platform counts each week's highest scorers, so "he is out — start X" or "fix your lineup" is
 * advice nobody can follow. `resolveLineupImpacts` is the one place both the injury sync
 * (lib/engagement-alerts/injuryAlerts.ts) and player news (PlayerNewsNotificationService) ask
 * "does this change someone's starting lineup", so the rule lives there.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  leagues: vi.fn(),
  playerImpact: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({ prisma: { league: { findMany: h.leagues } } }))
vi.mock('@/lib/core-app/playerImpact', () => ({ getPlayerImpact: h.playerImpact }))
vi.mock('@/lib/api-cache/SleeperCacheLayer', () => ({
  getAllPlayers: async () => ({
    BUF: { team: 'BUF' }, SF: { team: 'SF' }, MIA: { team: 'MIA' },
    '4034': { team: 'BUF' },
  }),
}))
vi.mock('@/lib/chimmy-alerts/injuryFanOut', () => ({
  loadNflWeekKickoffs: async () => ({}),
  freeAgentPicks: async () => new Map(),
}))
vi.mock('@/lib/core-app/leagueCall', () => ({ leagueCall: () => ({ swap: null, fix: { href: '/fix' } }) }))

const LEAGUES = [
  { id: 'redraft', name: 'Redraft League', bestBallMode: false, leagueVariant: null, leagueType: 'redraft', settings: {} },
  { id: 'native-bb', name: 'Native Best Ball', bestBallMode: true, leagueVariant: null, leagueType: 'best_ball', settings: {} },
  // An import that only carries the provider's flag in settings.
  { id: 'imported-bb', name: 'Sleeper Best Ball', bestBallMode: null, leagueVariant: null, leagueType: null, settings: { best_ball: 1 } },
]

beforeEach(() => {
  vi.clearAllMocks()
  h.leagues.mockResolvedValue(LEAGUES)
})

const args = (sport: string, sleeperId: string | null) => ({
  userId: 'u1',
  leagueIds: ['redraft', 'native-bb', 'imported-bb'],
  startingLeagueIds: ['redraft', 'native-bb', 'imported-bb'],
  sport,
  sleeperId,
  playerName: 'Star Player',
  team: 'BOS',
  bucket: 'out' as const,
  prior: null,
})

describe('resolveLineupImpacts leaves best ball leagues out', () => {
  it('roster path (no Sleeper id): only the league with a lineup to set gets an impact', async () => {
    const { resolveLineupImpacts } = await import('@/lib/notifications/lineupImpact')
    const impacts = await resolveLineupImpacts(args('NBA', null))
    expect(impacts.map((i) => i.leagueId)).toEqual(['redraft'])
    expect(impacts[0]!.kind).toBe('starter_out')
  })

  it('NFL picker path: the picker is asked about the lineup league only, and its answer is kept', async () => {
    h.playerImpact.mockImplementation(async (_id: string, _u: string, opts: { leagueIds: string[] }) =>
      opts.leagueIds.map((leagueId) => ({
        leagueId,
        leagueName: leagueId,
        isStarting: true,
        replacements: { available: true, data: [] },
        startOver: null,
      })))
    const { resolveLineupImpacts } = await import('@/lib/notifications/lineupImpact')
    const impacts = await resolveLineupImpacts(args('NFL', '4034'))
    expect(h.playerImpact.mock.calls[0]![2]).toEqual({ leagueIds: ['redraft'] })
    expect(impacts).toEqual([expect.objectContaining({ leagueId: 'redraft', kind: 'starter_out', fixHref: '/fix' })])
  })

  it('a person whose only leagues are best ball gets no lineup impact at all', async () => {
    const { resolveLineupImpacts } = await import('@/lib/notifications/lineupImpact')
    const impacts = await resolveLineupImpacts({ ...args('NBA', null), leagueIds: ['native-bb', 'imported-bb'], startingLeagueIds: ['native-bb'] })
    expect(impacts).toEqual([])
  })

  it('[control] with no best ball league, every starting league still gets its alert', async () => {
    h.leagues.mockResolvedValue(LEAGUES.map((l) => ({ ...l, bestBallMode: false, leagueType: 'redraft', settings: {} })))
    const { resolveLineupImpacts } = await import('@/lib/notifications/lineupImpact')
    const impacts = await resolveLineupImpacts(args('NBA', null))
    expect(impacts.map((i) => i.leagueId).sort()).toEqual(['imported-bb', 'native-bb', 'redraft'])
  })
})
