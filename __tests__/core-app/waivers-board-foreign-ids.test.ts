import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 A FOREIGN LEAGUE'S ROSTER IDS COLLIDE WITH REAL SLEEPER IDS.
 *
 * Fleaflicker ids are short numbers in Sleeper's range (51 of 248 on the one production league ARE
 * real `SportsPlayer.sleeperId`s). The waivers board used to read them raw: once enough of a roster
 * collided to clear `ID_SPACE_FLOOR`, the league was "priced" and the board named a stranger as the
 * weakest player to drop, and struck real Sleeper players off the wire as "rostered".
 *
 * The same roster in a Sleeper league is the CONTROL: it proves the harness can see a name at all.
 */

const prismaMock = vi.hoisted(() => ({
  leagueTeam: { findMany: vi.fn() },
  roster: { findMany: vi.fn() },
  leagueWaiverSettings: { findMany: vi.fn() },
  fantasyProjection: { findMany: vi.fn() },
  sportsPlayer: { findMany: vi.fn() },
}))

vi.mock('@/lib/af-projections/nflLeagueWeek', () => ({
  loadAfNflWeek: async () => {
    const { prisma } = await import('@/lib/prisma')
    const rows = await prisma.fantasyProjection.findMany({})
    return new Map(rows.map((r) => [r.playerId, { ...r, componentStats: (r.stats as { stats: unknown }).stats }]))
  },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/core-app/playerProjections', () => ({
  latestProjectionWeek: vi.fn(async () => ({ season: '2026', week: 4 })),
}))
vi.mock('@/lib/core-app/rosteredMarket', () => ({
  MIN_LEAGUES_FOR_MARKET: 8,
  getRosteredMarket: vi.fn(async () => ({ byPlayerId: new Map(), leaguesCounted: 0 })),
}))
vi.mock('@/lib/core-app/leagueHome', () => ({ leagueDisplayName: (n: string | null) => n ?? 'League' }))

import { getWaiversBoard } from '@/lib/core-app/waiversBoard'

function claimed(platform: string, roster_positions: string[] = ['WR', 'BN']) {
  return [
    {
      leagueId: 'L1',
      externalId: '1',
      platformUserId: 'me',
      league: {
        id: 'L1',
        name: 'The League',
        platform,
        sport: 'NFL',
        /* One WR slot: Free Agent Guy (10) replaces your starter (9); the bench WR is the drop. */
        settings: { scoring_settings: { rec: 1 }, roster_positions },
        platformLeagueId: 'P1',
        leagueType: 'redraft',
        scoring: null,
        logoUrl: null,
        avatarUrl: null,
      },
    },
  ]
}

/* Your roster: '6038' starts, '6039' sits. Both ARE real Sleeper ids in the fake player table. */
const ROSTERS = [
  { leagueId: 'L1', platformUserId: 'me', faabRemaining: 50, playerData: { players: ['6038', '6039'], starters: ['6038'] } },
  { leagueId: 'L1', platformUserId: 'them', faabRemaining: 50, playerData: { players: ['7000'], starters: ['7000'] } },
]

const proj = (playerId: string, rec: number) => ({ playerId, projectedPoints: rec, stats: { stats: { rec } } })

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.roster.findMany.mockResolvedValue(ROSTERS)
  prismaMock.leagueWaiverSettings.findMany.mockResolvedValue([])
  prismaMock.fantasyProjection.findMany.mockResolvedValue([proj('8000', 10), proj('6038', 9), proj('7000', 8), proj('6039', 3)])
  prismaMock.sportsPlayer.findMany.mockResolvedValue([
    { id: 'u1', externalId: '6038', sleeperId: '6038', name: 'Wrong Starter', position: 'WR', team: 'KC', imageUrl: null },
    { id: 'u2', externalId: '6039', sleeperId: '6039', name: 'Wrong Player', position: 'WR', team: 'KC', imageUrl: null },
    { id: 'u3', externalId: '7000', sleeperId: '7000', name: 'Their Guy', position: 'WR', team: 'KC', imageUrl: null },
    { id: 'u4', externalId: '8000', sleeperId: '8000', name: 'Free Agent Guy', position: 'WR', team: 'KC', imageUrl: null },
  ])
})

describe('getWaiversBoard — foreign roster ids never reach a Sleeper-id read', () => {
  it('CONTROL: a Sleeper league names the roster ids — the harness can see names', async () => {
    prismaMock.leagueTeam.findMany.mockResolvedValue(claimed('sleeper'))
    const board = await getWaiversBoard('user-1')
    expect(board.rows).toHaveLength(1)
    expect(board.rows[0].add.name).toBe('Free Agent Guy')
    expect(board.rows[0].drop?.name).toBe('Wrong Player')
  })

  it('a Fleaflicker league with colliding ids names no stranger and is withheld as idSpace', async () => {
    prismaMock.leagueTeam.findMany.mockResolvedValue(claimed('fleaflicker'))
    const board = await getWaiversBoard('user-1')
    expect(board.rows).toHaveLength(0)
    expect(board.withheld.idSpace).toBe(1)
    expect(JSON.stringify(board)).not.toContain('Wrong Player')
  })

  it('🛑 a Yahoo league with our ids and Yahoo’s own slot counts is priced like any other', async () => {
    const declared = (ids: string[]) => ids.map((id) => `sleeper:${id}`)
    prismaMock.roster.findMany.mockResolvedValue(
      ROSTERS.map((r) => ({ ...r, playerData: { players: declared(r.playerData.players), starters: declared(r.playerData.starters) } })),
    )
    prismaMock.leagueTeam.findMany.mockResolvedValue(claimed('yahoo', ['WR:1', 'BN:1', 'IR:2']))
    const full = await getWaiversBoard('user-1')
    expect(full.rows).toHaveLength(1)
    // One WR seat and one bench spot, both taken: somebody has to go, and it is the bench receiver.
    expect(full.rows[0]).toMatchObject({ netGain: 1, openRosterSpot: false, add: { name: 'Free Agent Guy' }, drop: { name: 'Wrong Player' } })

    // The same two players with six bench spots: nobody has to go, so no drop is named.
    prismaMock.leagueTeam.findMany.mockResolvedValue(claimed('yahoo', ['WR:1', 'BN:6', 'IR:2']))
    const open = await getWaiversBoard('user-1')
    expect(open.rows[0]).toMatchObject({ openRosterSpot: true, drop: null })
    expect(open.rows[0]!.reasoning).toContain('open roster spot')
  })
})
