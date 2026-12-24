/**
 * @vitest-environment node
 *
 * A chopped manager leaves the Sleeper league, and Sleeper sends their team with no owner. The team keeps its name
 * (lib/league-import/sleeper/departedGuillyManagers.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: null as Record<string, unknown> | null,
  leagueReads: 0,
  teams: [] as Array<{ externalId: string; teamName: string | null; ownerName: string | null }>,
  rosters: [] as Array<{ playerData: unknown; redraftRosterId: string }>,
  seasonRows: [] as Array<{ id: string; teamName: string | null; ownerName: string | null }>,
  moves: vi.fn(),
  user: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => { h.leagueReads += 1; return h.league } },
    leagueTeam: { findMany: async ({ where }: { where: { externalId: { in: string[] } } }) => h.teams.filter((t) => where.externalId.in.includes(t.externalId)) },
    roster: { findMany: async () => h.rosters },
    redraftRoster: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => h.seasonRows.filter((r) => where.id.in.includes(r.id)) },
  },
}))
vi.mock('@/lib/sleeper-client', () => ({ getLeagueTransactions: h.moves, getSleeperUser: h.user }))

import { lastManagerByTeam, namesForDepartedGuillyTeams } from '@/lib/league-import/sleeper/departedGuillyManagers'
import type { NormalizedImportResult } from '@/lib/league-import/types'

const gone = (id: string) => ({ source_team_id: id, source_manager_id: '', owner_name: 'Unknown', team_name: 'Unknown' })
const here = (id: string) => ({ source_team_id: id, source_manager_id: `m${id}`, owner_name: `Manager ${id}`, team_name: `Team ${id}` })
const incoming = (rosters: unknown[], provider = 'sleeper') =>
  ({ source: { source_provider: provider, source_league_id: 'S1' }, rosters } as unknown as NormalizedImportResult)
const names = async (rosters: unknown[], provider?: string) => Object.fromEntries(await namesForDepartedGuillyTeams('L1', incoming(rosters, provider)))

const move = (team: number, creator: string, created: number, type = 'waiver') => ({ type, roster_ids: [team], creator, created })
const WEEKS: Record<number, unknown[]> = { 1: [move(9, 'u9', 10, 'free_agent')], 2: [move(7, 'u7', 20)] }

beforeEach(() => {
  vi.clearAllMocks()
  h.league = { leagueType: 'guillotine', guillotineMode: false, settings: { current_week: 3 } }
  h.leagueReads = 0
  h.teams = []
  h.rosters = []
  h.seasonRows = []
  h.moves.mockImplementation(async (_league: string, week: number) => WEEKS[week] ?? [])
  h.user.mockImplementation(async (id: string) => ({ user_id: id, username: `user${id}`, display_name: id === 'u7' ? 'GridironGus' : '' }))
})

describe('the name of a chopped team whose manager left Sleeper', () => {
  it('is the one already on the team, with no call to Sleeper', async () => {
    h.teams = [{ externalId: '7', teamName: 'Seven Up', ownerName: 'Gus' }, { externalId: '9', teamName: 'Unknown', ownerName: 'Nina' }]
    expect(await names([here('1'), gone('7'), gone('9')])).toEqual({
      7: { teamName: 'Seven Up', ownerName: 'Gus' },
      9: { teamName: 'Nina', ownerName: 'Nina' },
    })
    expect(h.moves).not.toHaveBeenCalled()
  })

  it('comes back from the season roster when a past sync wrote "Unknown" over the team', async () => {
    h.teams = [{ externalId: '7', teamName: 'Unknown', ownerName: 'Unknown' }]
    h.rosters = [{ playerData: { source_team_id: '7' }, redraftRosterId: 'rr7' }]
    h.seasonRows = [{ id: 'rr7', teamName: 'Seven Up', ownerName: 'Gus' }]
    expect(await names([gone('7')])).toEqual({ 7: { teamName: 'Seven Up', ownerName: 'Gus' } })
    expect(h.moves).not.toHaveBeenCalled()
  })

  it('else is whoever last made a move for the team, by display name, then username', async () => {
    expect(await names([gone('7'), gone('9')])).toEqual({
      7: { teamName: 'GridironGus', ownerName: 'GridironGus' },
      9: { teamName: 'useru9', ownerName: 'useru9' },
    })
    expect(h.moves.mock.calls.map((c) => c[1])).toEqual([1, 2, 3])
  })

  it('is "Team 8" when Sleeper answers and the team never made a move', async () => {
    expect(await names([gone('8')])).toEqual({ 8: { teamName: 'Team 8', ownerName: 'Team 8' } })
    h.moves.mockResolvedValue([])
    expect(await names([gone('8')])).toEqual({ 8: { teamName: 'Team 8', ownerName: 'Team 8' } })
  })

  it('is left for the next sync when Sleeper does not answer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.moves.mockRejectedValueOnce(new Error('timeout'))
    expect(await names([gone('7')])).toEqual({})
    h.user.mockRejectedValueOnce(new Error('timeout'))
    expect(await names([gone('7')])).toEqual({})
  })

  it('reads nothing when every team has a manager or a name, and never for another host', async () => {
    expect(await names([here('1'), { ...gone('7'), team_name: 'Seven Up' }])).toEqual({})
    expect(await names([gone('7')], 'espn')).toEqual({})
    expect(h.leagueReads).toBe(0)
  })

  it('leaves other league types alone: an ownerless dynasty team is waiting for a manager', async () => {
    h.league = { leagueType: 'dynasty', guillotineMode: false, settings: {} }
    h.teams = [{ externalId: '7', teamName: 'Seven Up', ownerName: 'Gus' }]
    expect(await names([gone('7')])).toEqual({})
  })
})

describe('lastManagerByTeam', () => {
  it('is the latest adder, and ignores trades and moves the commissioner made', () => {
    const last = lastManagerByTeam([
      move(7, 'new', 30) as never, move(7, 'old', 10) as never, move(7, 'commish', 40, 'commissioner') as never,
      { ...move(7, 'trader', 50, 'trade'), roster_ids: [7, 9] } as never,
    ])
    expect([...last]).toEqual([['7', 'new']])
  })
})
