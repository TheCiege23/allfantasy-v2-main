import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  players: vi.fn(),
  seasonStats: vi.fn(),
  seasonNames: vi.fn(),
  injuries: vi.fn(),
  games: vi.fn(),
  projections: vi.fn(),
  report: vi.fn(),
}))
vi.mock('@/lib/injuries/injuryReadPort', () => ({ resolveInjuryFacts: h.report }))
vi.mock('@/lib/core-app/playerProjections', () => ({ lookupProjections: h.projections }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: h.players },
    playerSeasonStats: { findMany: h.seasonStats, groupBy: h.seasonNames },
    sportsInjury: { findMany: h.injuries },
    playerGameStat: { groupBy: h.games },
    blogArticle: { findMany: vi.fn(async () => []) },
  },
}))

import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { dailySportSitemapPlayers, listedDailySports, pickDailyPlayers, withSomethingToSay } from '@/lib/seo/playerSitemap'

const DECEMBER = new Date('2026-12-30T12:00:00Z')
const player = (externalId: string, name: string, over: object = {}) => ({ externalId, name, team: 'Philadelphia 76ers', position: 'F', ...over })
const ids = (rows: { externalId: string }[]) => rows.map((r) => r.externalId)

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset()
  h.projections.mockResolvedValue(new Map())
  h.report.mockResolvedValue({ byPlayer: new Map(), feedStale: false })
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

/*
 * Real rows, read from production on 2026-12-30: every shape in which a player was wrongly dropped, or a page
 * was offered that its own robots tag refused.
 */
describe('NFL players with nothing to say about them', () => {
  type Real = { id: string; name: string; position: string; feeds?: [string, string][]; noTeam?: boolean; thisSeason?: boolean; gotIn?: boolean; injury?: string; listed: boolean; why: string }
  const RI = 'rolling_insights'
  const PLAYERS: Real[] = [
    { id: '5859', name: 'A.J. Brown', position: 'WR', feeds: [[RI, '4876']], thisSeason: true, gotIn: true, listed: true, why: 'an ordinary starter' },
    { id: '7344', name: 'Jonah Williams', position: 'DE', thisSeason: true, gotIn: true, listed: true, why: 'fifteen games last season under a name he shares' },
    { id: '5869', name: 'Michael Jordan', position: 'G', thisSeason: true, gotIn: true, listed: true, why: 'a lineman since 2019, under a name he shares' },
    { id: '12931', name: 'Johnathan Baldwin II', position: 'DB', feeds: [[RI, '9296']], thisSeason: true, gotIn: true, listed: true, why: 'his season is filed without the "II"' },
    { id: '12124', name: 'Isaiah Johnson', position: 'DB', thisSeason: true, gotIn: true, listed: true, why: 'four games last season; three other men have his name' },
    { id: '12877', name: 'Brandon Johnson', position: 'DB', thisSeason: true, gotIn: true, listed: true, why: 'three games last season; a receiver has his name' },
    { id: '7525', name: 'DeVonta Smith', position: 'WR', feeds: [[RI, '6503']], thisSeason: true, gotIn: true, listed: true, why: 'the Eagles receiver' },
    { id: '7787', name: 'Damar Hamlin', position: 'DB', thisSeason: true, gotIn: true, listed: true, why: 'the id he plays under' },
    { id: '5185', name: 'Allen Lazard', position: 'WR', feeds: [[RI, '3692']], noTeam: true, listed: true, why: 'on no team, but his page shows his seasons' },
    { id: '13977', name: 'DeVonta Smith', position: 'CB', thisSeason: true, listed: false, why: 'a rookie who has never got in, not the receiver' },
    { id: '6979', name: 'Damar Hamlin', position: 'S', feeds: [[RI, '6029']], noTeam: true, listed: false, why: 'the same man\'s abandoned id' },
    { id: '5951', name: 'Isaiah Johnson', position: 'CB', feeds: [[RI, '2715']], noTeam: true, gotIn: true, listed: false, why: 'last played in 2020; the seasons filed under him are several men\'s' },
    { id: '8921', name: 'Maurice Alexander', position: 'WR', noTeam: true, gotIn: true, listed: false, why: 'on no team this season, and the season on file is another man\'s' },
    { id: '13353', name: 'Chris Brazzell II', position: 'WR', thisSeason: true, injury: 'IR', listed: true, why: 'a rookie on injured reserve: his page has the answer' },
    { id: '12210', name: 'Cole Burgess', position: 'WR', noTeam: true, injury: 'IR', listed: false, why: 'on the injury report, but his page says he is on no team' },
    { id: '11569', name: 'Jarquez Hunter', position: 'RB', noTeam: true, thisSeason: true, gotIn: true, listed: false, why: 'played last season, but his page says he is on no team' },
    { id: '13640', name: 'Alan Herron', position: 'OT', thisSeason: true, injury: 'Active', listed: false, why: 'the report names him only to say he is fine' },
    { id: '7093', name: 'Adrian Killins', position: 'RB', listed: false, why: 'nothing on record' },
    { id: 'SF', name: 'San Francisco 49ers', position: 'DEF', listed: true, why: 'a team defense' },
  ]
  /** Other Sleeper players who hold one of those names. */
  const NAMESAKES: { id: string; name: string; noTeam?: boolean }[] = [['6122', 'Jonah Williams'], ['3487', 'Michael Jordan'], ['2224', 'Maurice Alexander'], ['8756', 'Brandon Johnson']].map(([id, name]) => ({ id: id!, name: name! }))
  const SEASONS: [string, string][] = [
    ['4876', 'A.J. Brown'], ['4353', 'Jonah Williams'], ['6491', 'Michael Jordan'], ['9296', 'Johnathan Baldwin'], ['2715', 'Isaiah Johnson'], ['9321', 'Brandon Johnson'],
    ['6503', 'DeVonta Smith'], ['6029', 'Damar Hamlin'], ['3692', 'Allen Lazard'], ['1576', 'Maurice Alexander'],
  ]
  const rows = PLAYERS.map((p) => ({ name: p.name, sport: 'NFL', sleeperId: p.id, position: p.position, team: 'NFL team' }))
  const kept = async () => new Set((await withSomethingToSay(rows, DECEMBER)).map((r) => r.sleeperId))
  type Where = { playerId: { in: string[] }; season?: number; normalizedStatMap?: unknown }

  beforeEach(() => {
    h.players.mockResolvedValue([
      ...[...PLAYERS, ...NAMESAKES].map((p) => ({ name: p.name, sleeperId: p.id, source: 'sleeper', externalId: `sleeper:${p.id}`, team: p.noTeam ? null : 'NFL team' })),
      ...PLAYERS.flatMap((p) => (p.feeds ?? []).map(([source, externalId]) => ({ name: p.name, sleeperId: p.id, source, externalId, team: 'NFL team' }))),
    ])
    h.seasonNames.mockResolvedValue(SEASONS.map(([playerId, playerName]) => ({ source: RI, playerId, playerName })))
    h.games.mockImplementation(async ({ where }: { where: Where }) =>
      PLAYERS.filter((p) => where.playerId.in.includes(p.id) && (where.season ? p.thisSeason : p.gotIn)).map((p) => ({ playerId: p.id })),
    )
  })

  const reportOf = (players: Real[]) => ({
    feedStale: false,
    byPlayer: new Map(players.flatMap((p) => (p.injury ? [[normalizeMatchName(p.name), { status: p.injury, type: 'Knee', reportedAt: DECEMBER, fetchedAt: DECEMBER, ageHours: 1, stale: false }] as const] : []))),
  })
  beforeEach(() => h.report.mockResolvedValue(reportOf(PLAYERS)))

  it('does not credit an old duplicate with the injury of the man who plays', async () => {
    h.report.mockResolvedValue(reportOf([{ ...PLAYERS.find((p) => p.id === '7787')!, injury: 'Out' }]))
    const now = await kept()
    expect([now.has('7787'), now.has('6979')]).toEqual([true, false])
  })

  it.each(PLAYERS)('$name $id, listed $listed: $why', async ({ id, listed }) => {
    expect((await kept()).has(id)).toBe(listed)
  })

  it('counts games he got into, in any season, not rows; and reads only the players it has to', async () => {
    await kept()
    const [season, ever] = h.games.mock.calls.map(([args]) => args.where as Where)
    expect(season).toMatchObject({ sportType: 'NFL', season: 2026 })
    expect(ever).toEqual({ playerId: season!.playerId, sportType: 'NFL', normalizedStatMap: { path: ['gp'], gt: 0 } })
    expect(season!.playerId.in).not.toContain('5859')
  })

  it('keeps a player with a projection this week, because his page has a number on it', async () => {
    h.projections.mockResolvedValue(new Map([['7093', { projectedPoints: 0.4 }]]))
    expect((await kept()).has('7093')).toBe(true)
  })

  it('drops nobody in summer, or when the games cannot be read', async () => {
    const all = rows.length
    expect(await withSomethingToSay(rows, new Date('2026-08-15T00:00:00Z'))).toHaveLength(all)
    h.projections.mockRejectedValueOnce(new Error('db down'))
    expect((await kept()).size).toBe(all)
    h.report.mockResolvedValueOnce({ byPlayer: new Map(), feedStale: true })
    expect((await kept()).size).toBe(all)
    h.games.mockResolvedValue([])
    expect((await kept()).size).toBe(all)
    h.games.mockRejectedValue(new Error('db down'))
    expect((await kept()).size).toBe(all)
  })
})
