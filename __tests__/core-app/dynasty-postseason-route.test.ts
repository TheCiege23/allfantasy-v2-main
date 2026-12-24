// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { board } from './playoffBoardFixtures'

const s = vi.hoisted(() => ({ hosted: null as any, board: vi.fn(), metadata: null as any }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: async () => ({ ok: true }) }))
vi.mock('@/lib/core-app/railPlayoffBrackets', () => ({ getRailPlayoffBrackets: async () => ({ L: 'competing' }) }))
vi.mock('@/lib/core-app/playoffBoard', () => ({ getPlayoffBoard: (...a: unknown[]) => s.board(...a) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => ({ season: 2026, settings: { playoff_week_start: 15, playoff_teams: 6 }, platform: 'sleeper', platformLeagueId: 'P' }) },
    redraftSeason: { findFirst: async () => s.hosted },
    leagueTeam: { findMany: async () => [{ externalId: '1', teamName: 'Mine', ownerName: null, claimedByUserId: 'u', currentRank: 3 }, { externalId: '2', teamName: 'Rival', ownerName: null, claimedByUserId: null, currentRank: 4 }] },
    leagueDynastySeason: { findFirst: async () => ({ metadata: s.metadata }) },
  },
}))

import { GET } from '@/app/api/leagues/[leagueId]/dynasty-postseason/handler'

const get = async () => (await GET(new Request('http://x'), { params: Promise.resolve({ leagueId: 'L' }) })).json()
beforeEach(() => {
  s.hosted = null
  s.board.mockReset().mockResolvedValue(null)
  s.metadata = { playoffStructure: { winnersBracket: [{ round: 1, matchup: 1, team1: 1, team2: 2, winner: 1 }, { round: 2, matchup: 2, placement: 1, team1: 1, team2: 3 }] } }
})

it('sends the board for an imported league, with its own week when nothing is hosted here', async () => {
  s.board.mockResolvedValue(board('playing'))
  expect(await get()).toMatchObject({ status: 'competing', week: 15, seed: 3, standing: { opponent: 'Team 6', winsToTitle: 3 } })
})

it('falls back to the plain stored bracket when the board cannot be read', async () => {
  s.board.mockRejectedValue(new Error('down'))
  const data = await get()
  expect(data.championship).toHaveLength(2)
  expect(data.championship[0].teams.map((t: any) => t.name)).toEqual(['Mine', 'Rival'])
  expect(data.status).toBe('contention')
})

it('a league played here keeps its own bracket, and an empty side is left for the page to word', async () => {
  const game = (over: Record<string, unknown>) => ({
    round: { roundNumber: 1 }, id: 'g1', nextMatchupId: null, homeSeed: 1, awaySeed: null, matchupNumber: 1, homeRosterId: 'rA', awayRosterId: null, homeScore: null, awayScore: null, winnerRosterId: null, status: 'bye', ...over,
  })
  s.hosted = { playoffStartWeek: 15, currentWeek: 15, rosters: [{ id: 'rA', teamName: 'Aces', ownerName: null, ownerId: 'u', managerUserId: null }], playoffMatchups: [game({}), game({ id: 'g2', matchupNumber: 2, homeRosterId: null, status: 'scheduled' })] }
  const data = await get()
  expect(s.board).not.toHaveBeenCalled()
  expect(data.championship.map((g: any) => [g.no, g.bye, g.teams.map((t: any) => t.name)])).toEqual([[1, true, ['Aces', null]], [2, false, [null, null]]])
})
