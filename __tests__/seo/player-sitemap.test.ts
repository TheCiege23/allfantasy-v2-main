import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  players: vi.fn(),
  seasonStats: vi.fn(),
  seasonNames: vi.fn(),
  injuries: vi.fn(),
  games: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: h.players },
    playerSeasonStats: { findMany: h.seasonStats, groupBy: h.seasonNames },
    sportsInjury: { findMany: h.injuries },
    playerGameStat: { groupBy: h.games },
    blogArticle: { findMany: vi.fn(async () => []) },
  },
}))

import { dailySportSitemapPlayers, listedDailySports, pickDailyPlayers, withSomethingToSay } from '@/lib/seo/playerSitemap'

const DECEMBER = new Date('2026-12-30T12:00:00Z')
const player = (externalId: string, name: string, over: object = {}) => ({ externalId, name, team: 'Philadelphia 76ers', position: 'F', ...over })
const ids = (rows: { externalId: string }[]) => rows.map((r) => r.externalId)

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('which NBA, NHL and MLB players are listed', () => {
  const midSeason = { thisSeason: new Map([['1', 24], ['2', 4]]), lastSeason: new Map([['3', 60], ['4', 60]]), injured: new Set(['hurt regular']) }

  it('lists a player who has played, and a hurt regular; leaves out one with a few games and one who is gone', () => {
    const players = [player('1', 'Playing Now'), player('2', 'Barely Played'), player('3', 'Hurt Regular'), player('4', 'Retired Regular')]
    expect(ids(pickDailyPlayers({ players, ...midSeason }))).toEqual(['1', '3'])
  })

  it('leaves out a shared name, and a player with no team or position', () => {
    const thisSeason = new Map(['1', '2', '3', '4', '5'].map((id) => [id, 30] as const))
    const players = [player('1', 'Same Name'), player('2', 'Same Name'), player('3', 'No Team', { team: null }), player('4', 'No Position', { position: null }), player('5', 'Fine')]
    expect(ids(pickDailyPlayers({ players, thisSeason, lastSeason: new Map(), injured: new Set() }))).toEqual(['5'])
  })

  it('keeps last season’s regulars until the new season is well under way', () => {
    const players = [player('3', 'Hurt Regular'), player('4', 'Other Regular')]
    expect(ids(pickDailyPlayers({ players, ...midSeason, thisSeason: new Map() }))).toEqual(['3', '4'])
  })

  it('holds baseball until the middle of February', () => {
    expect(listedDailySports(DECEMBER)).toEqual(['NBA', 'NHL'])
    expect(listedDailySports(new Date('2027-02-16T00:00:00Z'))).toEqual(['NBA', 'NHL', 'MLB'])
  })

  it('still lists hockey when basketball cannot be read', async () => {
    h.players.mockImplementation(async ({ where }: { where: { sport: string } }) => {
      if (where.sport === 'NBA') throw new Error('db down')
      return [player('7', 'Connor McDavid')]
    })
    h.seasonStats.mockResolvedValue([{ playerId: '7', season: '2026', gamesPlayed: 41 }])
    h.injuries.mockResolvedValue([])
    expect(await dailySportSitemapPlayers(DECEMBER)).toEqual([{ name: 'Connor McDavid', sport: 'NHL', source: 'rolling_insights', externalId: '7' }])
  })
})

describe('the sitemap file', () => {
  it('gives a basketball player the address made from his Rolling Insights number, never his Sleeper one', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: DECEMBER })
    h.players.mockImplementation(async ({ where }: { where: { sport?: string } }) => {
      if (where.sport === 'NBA') return [player('80', 'LeBron James')]
      if (where.sport) return []
      return [
        { name: 'LeBron James', sport: 'NBA', sleeperId: '1308', position: 'F' },
        { name: 'Saquon Barkley', sport: 'NFL', sleeperId: '4866', position: 'RB' },
      ]
    })
    h.seasonStats.mockResolvedValue([{ playerId: '80', season: '2026', gamesPlayed: 24 }])
    h.injuries.mockResolvedValue([])
    h.games.mockResolvedValue([{ playerId: '4866' }])
    h.seasonNames.mockResolvedValue([])
    const { GET } = await import('@/app/sitemap.xml/route')
    const xml = await (await GET()).text()
    vi.useRealTimers()
    expect([...xml.matchAll(/\/players\/([^<]+)<\/loc>/g)].map((m) => m[1])).toEqual(['saquon-barkley-nfl-4866', 'lebron-james-nba-80'])
  })
})

describe('NFL players with nothing to say about them', () => {
  const row = (sleeperId: string, name: string, position = 'WR') => ({ name, sport: 'NFL', sleeperId, position })
  const rows = [row('1', 'Played'), row('2', 'Has A Season On File'), row('3', 'Nothing'), row('SF', 'San Francisco 49ers', 'DEF')]

  beforeEach(() => {
    h.games.mockResolvedValue([{ playerId: '1' }])
    h.seasonNames.mockResolvedValue([{ playerName: 'Has A Season On File' }])
  })

  it('drops only the player with no game and no season', async () => {
    expect((await withSomethingToSay(rows, DECEMBER)).map((r) => r.sleeperId)).toEqual(['1', '2', 'SF'])
  })

  it('drops nobody in summer, or when the games cannot be read', async () => {
    expect(await withSomethingToSay(rows, new Date('2026-08-15T00:00:00Z'))).toHaveLength(4)
    h.games.mockRejectedValue(new Error('db down'))
    expect(await withSomethingToSay(rows, DECEMBER)).toHaveLength(4)
    h.games.mockResolvedValue([])
    expect(await withSomethingToSay(rows, DECEMBER)).toHaveLength(4)
  })
})
