/** What the page reads, and what it says when a read fails. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  games: vi.fn(),
  roster: vi.fn(),
  boxes: vi.fn(),
  playedBy: vi.fn(),
  detail: vi.fn(),
  related: vi.fn(),
  injuries: vi.fn(),
  projections: vi.fn(),
  week: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsGame: { findMany: h.games },
    sportsPlayer: { findFirst: h.roster, findMany: vi.fn(async () => []) },
    playerGameStat: { findMany: h.boxes, groupBy: h.playedBy },
    playerSeasonStats: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/core-app/playerFinder', () => ({ getPlayerDetail: h.detail, getRelatedPlayers: h.related }))
vi.mock('@/lib/core-app/playerFinderIdentityBridge', () => ({ identityForFinderPlayer: vi.fn(async () => null) }))
vi.mock('@/lib/core-app/playerProjections', () => ({ lookupProjections: h.projections }))
vi.mock('@/lib/injuries/injuryReadPort', () => ({ resolveInjuryFacts: h.injuries }))
vi.mock('@/lib/core-app/sportsWeek', async (original) => ({ ...(await original<object>()), resolveSportsWeek: h.week }))

import { loadPlayerPage, type PlayerPageIdentity } from '@/lib/player-page/loadPlayerPage'

const NOW = new Date('2026-12-30T15:00:00Z')
const KICKOFF = new Date('2027-01-03T21:25:00Z')
let nth = 0
/** A new reference each time, so one test never reads another's saved copy. */
const mccaffrey = (): PlayerPageIdentity => ({ playerReference: `ref-${++nth}`, name: 'Christian McCaffrey', sport: 'NFL', sleeperId: '4034', source: 'sleeper', externalId: '4034' })
const mate = (sleeperId: string, name: string) => ({ name, sport: 'NFL', sleeperId, source: 'sleeper', externalId: sleeperId, position: 'RB' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  for (const fn of Object.values(h)) fn.mockReset()
  h.detail.mockResolvedValue({ player: { team: 'SF', position: 'RB', imageUrl: null }, seasonStats: { available: false }, projection: { available: false }, injury: { available: false } })
  h.related.mockResolvedValue([mate('4914', 'Glen Coffee'), mate('13414', 'Kaelon Black'), mate('12467', 'Jordan James')])
  h.playedBy.mockResolvedValue([
    { playerId: '13414', season: 2026, _count: { _all: 15 } },
    { playerId: '12467', season: 2026, _count: { _all: 16 } },
  ])
  h.games.mockResolvedValue([{ homeTeam: 'SF', awayTeam: 'PHI', startTime: KICKOFF, status: 'scheduled', week: 17, seasonType: 'regular', fetchedAt: NOW }])
  h.week.mockResolvedValue({ season: 2026, week: 17, firstKickoff: new Date('2027-01-01T01:15:00Z') })
  h.injuries.mockResolvedValue({ byPlayer: new Map(), ambiguous: [], newestFetchedAt: NOW, feedStale: false, coverage: { sourceAvailable: true, reason: null } })
  h.projections.mockResolvedValue(new Map([['4034', { projectedPoints: 20.8 }], ['13414', { projectedPoints: 6.1 }]]))
  h.boxes.mockResolvedValue([{ gameDate: new Date('2026-12-27T00:00:00Z'), weekOrRound: 16, normalizedStatMap: { gp: 1 } }])
  h.roster.mockResolvedValue({ status: 'Active' })
})
afterEach(() => vi.useRealTimers())

describe('the facts behind the answer', () => {
  it('reads his game, his projection and his last game', async () => {
    const page = await loadPlayerPage(mccaffrey())
    expect(page?.facts).toMatchObject({
      team: 'San Francisco 49ers',
      standing: { kind: 'clear' },
      schedule: { state: 'upcoming', week: 17, game: { opponent: 'Philadelphia Eagles', home: true } },
      hasPlayed: true,
      projection: { points: 20.8, perCatch: true },
      lastPlayedOn: '2026-12-27',
    })
    expect(h.projections).toHaveBeenCalledWith(expect.arrayContaining(['4034']), { season: '2026', week: 17 }, undefined, 'NFL')
  })

  it('lists the clubmates who play, the busiest first, and not one who retired years ago', async () => {
    const page = await loadPlayerPage(mccaffrey())
    expect(page?.teammates.rows.map((r) => r.name)).toEqual(['Kaelon Black', 'Jordan James'])
  })

  it('never calls him healthy, or his game known, when those reads fail', async () => {
    h.injuries.mockRejectedValue(new Error('db down'))
    const page = await loadPlayerPage(mccaffrey())
    expect(page?.facts.standing.kind).toBe('unsure')
  })

  it('says we looked and found no game only when we did look', async () => {
    h.projections.mockResolvedValue(new Map())
    h.boxes.mockResolvedValue([])
    expect(await loadPlayerPage(mccaffrey())).toMatchObject({ noGames: true, facts: { hasPlayed: false } })
    h.boxes.mockRejectedValue(new Error('db down'))
    expect(await loadPlayerPage(mccaffrey())).toMatchObject({ noGames: false, facts: { hasPlayed: null } })
  })

  it('counts a man who dressed but never got in as listed, the way the sitemap does', async () => {
    h.projections.mockResolvedValue(new Map())
    h.boxes.mockResolvedValue([{ gameDate: new Date('2026-12-27T00:00:00Z'), weekOrRound: 16, normalizedStatMap: { gms_active: 1, pos_rank_ppr: 999 } }])
    expect(await loadPlayerPage(mccaffrey())).toMatchObject({ noGames: false, facts: { hasPlayed: false } })
  })

  it('shares one read between the title and the page, and never serves yesterday’s answer', async () => {
    const who = mccaffrey()
    await Promise.all([loadPlayerPage(who), loadPlayerPage(who)])
    expect(h.detail).toHaveBeenCalledTimes(1)
    h.roster.mockResolvedValue({ status: 'Inactive' })
    vi.setSystemTime(new Date('2026-12-31T15:00:00Z'))
    const next = await loadPlayerPage(who)
    expect(h.detail).toHaveBeenCalledTimes(2)
    expect(next?.facts.standing.kind).toBe('inactive')
  })
})
