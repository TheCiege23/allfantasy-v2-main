/** What the page reads, and what it says when a read fails. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  games: vi.fn(),
  roster: vi.fn(),
  boxes: vi.fn(),
  everGotIn: vi.fn(),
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
    playerGameStat: { findMany: h.boxes, findFirst: h.everGotIn, groupBy: h.playedBy },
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
  h.everGotIn.mockResolvedValue(null)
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
    expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: true, facts: { hasPlayed: false } })
    h.boxes.mockRejectedValue(new Error('db down'))
    expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: false, facts: { hasPlayed: null } })
  })

  describe('a man with a row for every week and nothing in them', () => {
    const satOut = (week: number) => ({ gameDate: new Date(Date.UTC(2026, 8, 13 + (week - 1) * 7)), weekOrRound: week, normalizedStatMap: { gms_active: 1, pos_rank_ppr: 999 } as object })
    const season = Array.from({ length: 16 }, (_, i) => satOut(16 - i))
    /** As the database would: newest first, no more than were asked for. */
    const answerWith = (rows: object[]) => h.boxes.mockImplementation(async ({ take }: { take: number }) => rows.slice(0, take))
    beforeEach(() => h.projections.mockResolvedValue(new Map()))

    it('has never played, whatever the row count says', async () => {
      answerWith(season)
      expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: true, facts: { hasPlayed: false, lastPlayedOn: null } })
    })

    it('is not "never played" when he got in some other season, or when that could not be read', async () => {
      answerWith(season)
      h.everGotIn.mockResolvedValue({ id: 'a-game-in-2025' })
      expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: false, facts: { hasPlayed: false } })
      expect(h.everGotIn).toHaveBeenLastCalledWith({ where: { playerId: '4034', sportType: 'NFL', normalizedStatMap: { path: ['gp'], gt: 0 } }, select: { id: true } })
      h.everGotIn.mockRejectedValue(new Error('db down'))
      expect((await loadPlayerPage(mccaffrey()))?.nothingToSay).toBe(false)
    })

    it('has something to say when he is hurt, or when the injury report could not be read', async () => {
      answerWith(season)
      const fact = { status: 'IR', type: 'Knee', reportedAt: NOW, fetchedAt: NOW, ageHours: 1, stale: false }
      const report = { byPlayer: new Map([['christian mccaffrey', fact]]), ambiguous: [], newestFetchedAt: NOW, feedStale: false, coverage: { sourceAvailable: true, reason: null } }
      h.injuries.mockResolvedValue(report)
      expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: false, facts: { standing: { kind: 'ir' } } })
      h.injuries.mockRejectedValue(new Error('db down'))
      expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: false, facts: { standing: { kind: 'unsure' } } })
    })

    it('has played if he got in once, back in September', async () => {
      answerWith(season.map((r) => (r.weekOrRound === 1 ? { ...r, normalizedStatMap: { gp: 1, gms_active: 1 } } : r)))
      expect(await loadPlayerPage(mccaffrey())).toMatchObject({ nothingToSay: false, facts: { hasPlayed: true, lastPlayedOn: '2026-09-13' } })
    })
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
