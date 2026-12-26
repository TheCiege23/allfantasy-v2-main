/**
 * GET /api/leagues/[id]/scoring/standings tells the Standings screen when a league hosted here has no playoffs, so
 * the screen stops offering a bracket that will never be played (2026-12-26). A bracket that exists wins over the rule.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ league: vi.fn(), bracket: vi.fn(), teams: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true })) }))
vi.mock('@/lib/league/viewerTeams', () => ({ requestedRosterIdFrom: () => null, resolveViewingRoster: vi.fn(async () => null) }))
vi.mock('@/lib/scoring-engine/resolveTeamLabels', () => ({ buildRosterLabelMap: vi.fn(async () => new Map()) }))
vi.mock('@/server/services/nativeStandings', () => ({ loadNativeSeasonStandings: vi.fn(async () => ({ standings: [], scoredWeeks: 3 })) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: m.league },
    leagueTeam: { findMany: m.teams },
    redraftPlayoffBracket: { findFirst: m.bracket },
  },
}))
import { GET } from '@/app/api/leagues/[leagueId]/scoring/standings/route'

const read = async () => {
  const req = { nextUrl: new URL('http://localhost/api/leagues/l/scoring/standings') } as never
  const res = await GET(req, { params: Promise.resolve({ leagueId: 'l' }) })
  return (await res.json()) as { noPlayoffs?: boolean; standings: unknown[] }
}
const seasonTotal = {
  id: 'l', season: 2026, platform: 'allfantasy', leagueType: 'best_ball', leagueVariant: null, bestBallMode: true,
  bbMatchupFormat: 'cumulative', bbContestId: null, settings: { best_ball_settings: { playoffFormat: 'none', playoffTeams: 0 } },
}

beforeEach(() => {
  m.league.mockReset().mockResolvedValue(seasonTotal)
  m.bracket.mockReset().mockResolvedValue(null)
  m.teams.mockReset().mockResolvedValue([])
})

describe('noPlayoffs', () => {
  it('🛑 is true for a season-total best ball league', async () => {
    expect((await read()).noPlayoffs).toBe(true)
    expect(m.bracket).toHaveBeenCalledWith(expect.objectContaining({ where: { season: { leagueId: 'l', season: 2026 } } }))
  })

  it('reads the contest a best ball tournament plays in', async () => {
    m.league.mockImplementation(async ({ select }: { select: Record<string, boolean> }) => ({
      ...seasonTotal,
      bbContestId: select.bbContestId ? 'c1' : undefined,
      settings: { best_ball_settings: { contestStructure: 'tournament' } },
    }))
    expect((await read()).noPlayoffs).toBe(true)
  })

  it('is false when that season already has a bracket', async () => {
    m.bracket.mockResolvedValue({ id: 'b1' })
    expect((await read()).noPlayoffs).toBe(false)
  })

  it('a failed bracket read leaves the page as it was, and the standings still load', async () => {
    m.bracket.mockRejectedValue(new Error('db'))
    const out = await read()
    expect(out.noPlayoffs).toBe(false)
    expect(out.standings).toEqual([])
  })

  it('[control] is false for a normal league, whose bracket is not even looked up', async () => {
    m.league.mockResolvedValue({ ...seasonTotal, leagueType: 'redraft', bestBallMode: false, settings: {} })
    expect((await read()).noPlayoffs).toBe(false)
    expect(m.bracket).not.toHaveBeenCalled()
  })

  it('[control] an imported league carries no answer: its host decides', async () => {
    m.league.mockResolvedValue({ ...seasonTotal, platform: 'sleeper' })
    expect((await read()).noPlayoffs).toBeUndefined()
  })
})
