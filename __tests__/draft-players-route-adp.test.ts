// @vitest-environment node
/**
 * /api/draft/players — the pool the draft board is built from.
 *
 * 🛑 THIS ROUTE USED TO FABRICATE AN ADP FROM THE ALPHABET.
 *
 *     orderBy: { name: 'asc' },  take: 400
 *     adp: i + 1
 *
 * `SportsPlayer` has no rank or ADP column, and there are 24,135 NFL rows, so the pool was an
 * A-to-roughly-C slice and every player's "ADP" was their position in the alphabet — rendered
 * by PlayerPool.tsx under a column headed ADP. Nothing tested this route at all.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

import { createMockNextRequest } from '@/__tests__/helpers/createMockNextRequest'

const getServerSessionMock = vi.fn()
const findManyMock = vi.fn()
const getLiveAdpByNameMock = vi.fn()
const mockRoomFindUnique = vi.fn()
const mockCachedPool = vi.fn()

vi.mock('next-auth', () => ({ getServerSession: getServerSessionMock }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: (...a: unknown[]) => findManyMock(...a) },
    mockDraftRoom: { findUnique: (...a: unknown[]) => mockRoomFindUnique(...a) },
    // The NFL board also resolves names through PlayerIdentityMap (lib/draft/sleeperNameCandidates).
    playerIdentityMap: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/mock-draft/mock-draft-pool-cache', () => ({ getCachedMockDraftPool: (...a: unknown[]) => mockCachedPool(...a) }))
vi.mock('@/lib/adp/liveAdpFallback', () => ({
  getLiveAdpByName: (...a: unknown[]) => getLiveAdpByNameMock(...a),
}))

/**
 * Sleeper's own row shape. Since 2026-10-11 the NFL board's `id` is the SLEEPER id, read only from
 * `source: 'sleeper'` rows — see __tests__/draft-room-player-identity.test.ts for why.
 */
const player = (name: string, sleeperId: string) => ({
  externalId: `sleeper:${sleeperId}`,
  sleeperId,
  source: 'sleeper',
  name,
  position: 'WR',
  team: 'CIN',
  imageUrl: null,
  status: null,
})

const boardOf = (entries: Array<[string, number]>) =>
  new Map(
    entries.map(([name, adp]) => [
      name.toLowerCase(),
      { name, adp, position: 'WR', team: 'CIN', providerCount: 4, providers: [], adpSpread: null, season: 2026, week: 35, format: 'redraft', scoring: 'standard' },
    ]),
  )

async function callRoute(url = 'http://localhost/api/draft/players?sport=NFL') {
  const { GET } = await import('@/app/api/draft/players/route')
  const res = await GET(createMockNextRequest(url) as never)
  return res.json()
}

beforeEach(() => {
  vi.clearAllMocks()
  getServerSessionMock.mockResolvedValue({ user: { id: 'u1' } })
  getLiveAdpByNameMock.mockResolvedValue(new Map())
  findManyMock.mockResolvedValue([])
})

describe('GET /api/draft/players', () => {
  it('requires a session', async () => {
    getServerSessionMock.mockResolvedValue(null)
    const { GET } = await import('@/app/api/draft/players/route')
    const res = await GET(createMockNextRequest('http://localhost/api/draft/players') as never)
    expect(res.status).toBe(401)
  })

  it('reads the room sport, rookie status, season stats and visuals for a configured rookie mock', async () => {
    mockRoomFindUnique.mockResolvedValue({ sport: 'MLB', playerPool: 'rookies_only', scoringType: 'Points', numTeams: 10 })
    mockCachedPool.mockResolvedValue({
      payload: { entries: [
        { playerId: '111', name: 'Known Rookie', position: 'SS', team: 'BAL', adp: 4, isRookie: true,
          headshotUrl: 'https://media.example.com/player.png', teamLogoUrl: 'https://media.example.com/team.png',
          statSeason: '2026', display: { stats: { homeRuns: 19, stolenBases: 6 } } },
        { playerId: '222', name: 'Known Veteran', position: 'SS', team: 'BAL', adp: 1, isRookie: false },
      ] },
    })

    const body = await callRoute('http://localhost/api/draft/players?sport=NFL&mockDraftId=room-1')

    expect(mockCachedPool).toHaveBeenCalledWith(expect.objectContaining({ sport: 'MLB', pool: 'rookie' }))
    expect(body.sport).toBe('MLB')
    expect(body.players).toEqual([expect.objectContaining({
      id: '111', isRookie: true, imageUrl: 'https://media.example.com/player.png',
      teamLogoUrl: 'https://media.example.com/team.png', statSeason: '2026',
      display: { stats: { homeRuns: 19, stolenBases: 6 } },
    })])
  })

  it('reports the REAL consensus ADP, not a row index', async () => {
    getLiveAdpByNameMock.mockResolvedValue(boardOf([["Ja'Marr Chase", 1.7], ['Zay Flowers', 40.2]]))
    findManyMock.mockResolvedValue([player('Zay Flowers', '9488'), player("Ja'Marr Chase", '7564')])

    const body = await callRoute()
    const chase = body.players.find((p: { name: string }) => p.name === "Ja'Marr Chase")
    const flowers = body.players.find((p: { name: string }) => p.name === 'Zay Flowers')

    expect(chase.adp).toBe(1.7)
    expect(flowers.adp).toBe(40.2)
    // The old bug: index+1 would have made these 1 and 2 regardless of the real board.
    expect(flowers.adp).not.toBe(2)
  })

  it('orders the board by ADP, not alphabetically', async () => {
    // Alphabetically 'Aaron Last' sorts FIRST but is priced 300th — under the old route it
    // led the board and was reported as ADP 1.
    getLiveAdpByNameMock.mockResolvedValue(boardOf([['Aaron Last', 300], ['Zach First', 1.2]]))
    findManyMock.mockResolvedValue([player('Aaron Last', '1001'), player('Zach First', '1009')])

    const body = await callRoute()
    expect(body.players.map((p: { name: string }) => p.name)).toEqual(['Zach First', 'Aaron Last'])
  })

  it('drops an ADP entry with no player row, because it would have no id', async () => {
    // The UI keys drafted/queued state on `id`; an entry without one cannot be drafted.
    getLiveAdpByNameMock.mockResolvedValue(boardOf([['Ghost Player', 5], ['Real Player', 9]]))
    findManyMock.mockResolvedValue([player('Real Player', '2001')])

    const body = await callRoute()
    expect(body.players).toHaveLength(1)
    expect(body.players[0].id).toBe('2001')
  })

  it('joins on the normalized name so punctuation and suffixes do not lose players', async () => {
    getLiveAdpByNameMock.mockResolvedValue(boardOf([['Aaron Jones Sr.', 33]]))
    findManyMock.mockResolvedValue([player('Aaron Jones', '1408')])

    const body = await callRoute()
    expect(body.players).toHaveLength(1)
    expect(body.players[0].adp).toBe(33)
  })

  it('returns adp null — never a number — for a sport with no ADP board', async () => {
    getLiveAdpByNameMock.mockResolvedValue(new Map())
    findManyMock.mockResolvedValue([player('Some Skater', '3001'), player('Other Skater', '3002')])

    const body = await callRoute('http://localhost/api/draft/players?sport=NHL')
    expect(body.players).toHaveLength(2)
    for (const p of body.players) expect(p.adp).toBeNull()
  })

  it('degrades to adp null rather than failing when the board is unreadable', async () => {
    getLiveAdpByNameMock.mockRejectedValue(new Error('db down'))
    findManyMock.mockResolvedValue([player('Any Player', '4001')])

    const body = await callRoute()
    expect(body.players[0].adp).toBeNull()
  })

  it('reports projections as null, never a fabricated 0', async () => {
    /*
     * `projPts: 0` / `proj: 0` asserted that every player in the pool projects to score
     * nothing. `fantasy_projections` does exist (1,001 NFL rows, 2026) but only at week 1 — a
     * weekly number is not a draft-board projection, so null is the honest value rather than
     * substituting a real number that answers a different question.
     */
    getLiveAdpByNameMock.mockResolvedValue(boardOf([['Real Player', 4]]))
    findManyMock.mockResolvedValue([player('Real Player', '2001')])

    const body = await callRoute()
    expect(body.players[0].proj).toBeNull()
    expect(body.players[0].proj).not.toBe(0)
  })

  it('returns exactly the declared DraftPlayerRow contract, with no stub fields', async () => {
    /*
     * The removed stubs were `firstName: ''`, `lastName: ''`, `fullName`, `sport`, `projPts`,
     * `byeWeek`, `stats: {}` and `isDrafted: false`. The last was an actual claim — every
     * player asserted undrafted, false the moment a draft starts — and nothing read any of
     * them. A field that does not exist cannot be refilled with a stub, which is the point.
     */
    getLiveAdpByNameMock.mockResolvedValue(boardOf([['Real Player', 4]]))
    findManyMock.mockResolvedValue([player('Real Player', '2001')])

    const body = await callRoute()
    expect(Object.keys(body.players[0]).sort()).toEqual(
      ['adp', 'bye', 'id', 'imageUrl', 'keyStat', 'name', 'position', 'proj', 'status', 'team'].sort(),
    )
    // Named individually so a regression says WHICH stub came back.
    for (const dead of ['firstName', 'lastName', 'fullName', 'sport', 'projPts', 'byeWeek', 'stats', 'isDrafted']) {
      expect(body.players[0]).not.toHaveProperty(dead)
    }
  })

  it('honours the limit', async () => {
    getLiveAdpByNameMock.mockResolvedValue(
      boardOf(Array.from({ length: 10 }, (_, i) => [`Player ${i}`, i + 1] as [string, number])),
    )
    findManyMock.mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => player(`Player ${i}`, String(5000 + i))),
    )

    const body = await callRoute('http://localhost/api/draft/players?sport=NFL&limit=3')
    expect(body.players).toHaveLength(3)
    expect(body.players.map((p: { adp: number }) => p.adp)).toEqual([1, 2, 3])
  })
})
