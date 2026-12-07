/**
 * @vitest-environment node
 *
 * buildFanOutLeagues: the backup per league comes from the Player Finder's league-scored picker
 * (getPlayerImpact + leagueCall) with current team and kickoff verification.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({ impact: vi.fn() }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findMany: vi.fn(async () => [
        { id: 'L1', name: 'KBFL', platform: 'sleeper', platformLeagueId: '1180000000000000000', season: 2026 },
        { id: 'Y1', name: 'Yahoo League', platform: 'yahoo', platformLeagueId: '449.l.1', season: 2026 },
      ]),
    },
    leagueTeam: { findMany: vi.fn(async () => [{ leagueId: 'L1', externalId: '3' }, { leagueId: 'Y1', externalId: '7' }]) },
    sportsPlayer: { findMany: vi.fn(async () => [{ source: 'sleeper', name: 'Tank Dell', position: 'WR', team: 'HOU' }]) },
    sportsGame: { findMany: vi.fn(async () => [
      { homeTeam: 'CIN', awayTeam: 'HOU', startTime: new Date('2026-09-27T17:00:00Z'), seasonType: 'regular', venue: null },
    ]) },
  },
}))
vi.mock('@/lib/core-app/sportsWeek', () => ({ resolveSportsWeek: vi.fn(async () => ({ season: 2026, week: 4, seasonType: 'regular' })) }))
vi.mock('@/lib/core-app/playerImpact', () => ({ getPlayerImpact: h.impact }))
vi.mock('@/lib/api-cache/SleeperCacheLayer', () => ({
  getAllPlayers: vi.fn(async () => ({
    BUF: { team: 'BUF' }, SF: { team: 'SF' }, MIA: { team: 'MIA' },
    '9001': { team: 'HOU' }, S1: { team: 'CIN' }, S2: { team: 'CIN' }, '3321': { team: null, active: true },
  })),
}))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: vi.fn(async () => ({ unlocked: false })) }))

const NOW = new Date('2026-09-27T14:00:00Z')

import { buildFanOutLeagues } from '@/lib/chimmy-alerts/injuryFanOut'

const alert = (leagueId: string, extra: Record<string, unknown> = {}) => ({
  title: 'Tank Dell is Out and still starting',
  message: `Tank Dell starts for you in ${leagueId}.`,
  leagueId,
  urgencySignal: 90,
  metadata: {
    playerName: 'Tank Dell',
    designation: 'Out',
    sleeperId: '9001',
    sport: 'NFL',
    // The sweep's old same-position guess, carried by the hydrate.
    replacement: { playerName: 'Same-Position Guess', projectedPoints: 5 },
    ...extra,
  },
})

const impactFor = (leagueId: string, bench: Array<{ id: string; name: string; pts: number; injury?: string }>) => ({
  leagueId,
  leagueName: 'KBFL',
  platform: 'sleeper',
  platformLeagueId: '1180000000000000000',
  season: 2026,
  teamExternalId: '3',
  slot: 'STARTER',
  exactSlot: 'FLEX',
  slotConfirmed: true,
  isStarting: true,
  afPoints: { available: true, data: { points: 11, matchedKeys: 3, scoredKeys: 3 } },
  replacements: {
    available: true,
    data: bench.map((b) => ({ playerId: b.id, name: b.name, position: 'RB', team: 'CIN', afPoints: b.pts, delta: b.pts - 11, injuryStatus: b.injury ?? null, from: 'BENCH' })),
  },
  startOver: null,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('buildFanOutLeagues', () => {
  it('names the league-scored best bench player — a FLEX-eligible RB, not the same-position guess', async () => {
    h.impact.mockResolvedValue([impactFor('L1', [{ id: '3321', name: 'Tyreek Hill', pts: 24 }, { id: 'S1', name: 'Joe Mixon', pts: 14 }, { id: 'S2', name: 'Hurt Guy', pts: 20, injury: 'Out' }])])
    const out = await buildFanOutLeagues('u1', [alert('L1')], NOW)
    expect(h.impact).toHaveBeenCalledWith('9001', 'u1', { leagueIds: ['L1'] })
    expect(out).toEqual([
      expect.objectContaining({ leagueId: 'L1', leagueName: 'KBFL', startName: 'Joe Mixon', fixHref: expect.stringContaining('sleeper.com/leagues/1180000000000000000') }),
    ])
  })

  it('a league the picker cannot read (Yahoo) still gets its verified link', async () => {
    h.impact.mockResolvedValue([impactFor('L1', [{ id: 'S1', name: 'Joe Mixon', pts: 14 }])])
    const out = await buildFanOutLeagues('u1', [alert('L1'), alert('Y1')], NOW)
    const yahoo = out.find((l) => l.leagueId === 'Y1')!
    expect(yahoo.startName).toBeNull()
    expect(yahoo.fixHref).toContain('yahoo')
  })

  it('the picker failing leaves the alert with a lineup link', async () => {
    h.impact.mockRejectedValue(new Error('impact read failed'))
    const out = await buildFanOutLeagues('u1', [alert('L1')], NOW)
    expect(out[0]!.startName).toBeNull()
    expect(out[0]!.fixHref).toBeTruthy()
  })

  it('no Sleeper id: the picker is not asked', async () => {
    const out = await buildFanOutLeagues('u1', [alert('L1', { sleeperId: null })], NOW)
    expect(h.impact).not.toHaveBeenCalled()
    expect(out[0]!.startName).toBeNull()
  })
})
