/**
 * GET /api/redraft/playoff-runtime for a league whose season has no playoffs (2026-12-26).
 *
 * A season-total best ball league was answered with a "not generated" bracket, so the Standings page offered its
 * commissioner "Generate Bracket", which the generator always refuses (BEST_BALL_NO_PLAYOFFS). The route now gives the
 * answer a Zombie or Guillotine league already gets, which the page reads as "Standings", with no bracket controls.
 *
 * The refusal is the ROUTE's. The resolver keeps answering for these leagues: the weekly waiver order reads its
 * standings (lib/waiver-wire/weekly-priority-reset.ts), and that order must not change. The last block pins it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  league: null as Record<string, unknown> | null,
  leagueFind: vi.fn(),
  bracket: { bracketId: null as string | null, generated: false, rounds: [] as unknown[] },
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({
  assertLeagueMember: vi.fn(async () => ({ ok: true })),
  assertLeagueCommissioner: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: vi.fn() }))
vi.mock('@/lib/decision-os/league-os', () => ({ createLeagueOsLoaders: vi.fn(() => ({ loadRules: vi.fn(), drainOutcomes: () => [] })) }))
vi.mock('@/lib/decision-os/core/parity', () => ({ emitFeedOutcomes: vi.fn() }))
vi.mock('@/lib/playoff-runtime', () => ({
  resolveNflRedraftPlayoffRuntime: vi.fn(async () => ({ ok: true, state: { leagueId: 'L', bracket: m.bracket, settings: { playoffTeams: 4 } } })),
  generateNflRedraftPlayoffRuntimeBracket: vi.fn(),
  advanceNflRedraftPlayoffRuntimeRound: vi.fn(),
  finalizeNflRedraftPlayoffRuntimeSeason: vi.fn(),
  overrideNflRedraftPlayoffMatchup: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: m.leagueFind } } }))

import { GET } from '@/app/api/redraft/playoff-runtime/route'
import { resolveNflRedraftPlayoffRuntime } from '@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime'

const read = async () => {
  const res = await GET(new NextRequest('http://localhost/api/redraft/playoff-runtime?leagueId=L'))
  return { status: res.status, body: (await res.json()) as { error?: string; playoffs?: { bracket: unknown }; isCommissioner?: boolean } }
}
const bestBall = (block: Record<string, unknown>) => ({ leagueType: 'best_ball', leagueVariant: null, bbContestId: null, bestBallMode: true, settings: { best_ball_settings: block } })
const seasonTotal = bestBall({ matchupFormat: 'cumulative', playoffFormat: 'none', playoffTeams: 0 })

beforeEach(() => {
  m.league = seasonTotal
  m.leagueFind.mockReset().mockImplementation(async () => m.league)
  m.bracket = { bracketId: null, generated: false, rounds: [] }
})

describe('a league whose season has no playoffs is offered no bracket', () => {
  it('🛑 season-total best ball: the answer Zombie and Guillotine get', async () => {
    expect(await read()).toEqual({ status: 400, body: { error: 'not_nfl_redraft' } })
  })

  it.each([
    ['rotisserie', { leagueType: 'redraft', settings: { scoring_mode: 'roto' } }],
    ['Zombie', { leagueType: 'redraft', leagueVariant: 'zombie', settings: {} }],
    ['a best ball tournament', { leagueType: 'best_ball', bestBallMode: true, bbContestId: 'c1', settings: { best_ball_settings: { contestStructure: 'tournament' } } }],
  ])('%s: the same', async (_name, league) => {
    m.league = league
    expect((await read()).body.error).toBe('not_nfl_redraft')
  })

  it.each([
    ['generated', { bracketId: 'b1', generated: true, rounds: [{}] }],
    ['stored, with no rounds yet', { bracketId: 'b1', generated: false, rounds: [] }],
  ])('a bracket that is already there is left alone (%s)', async (_name, bracket) => {
    m.bracket = bracket
    const out = await read()
    expect(out.status).toBe(200)
    expect(out.body.playoffs?.bracket).toEqual(bracket)
  })
})

describe('[control] a league that does have playoffs keeps its bracket controls', () => {
  it.each([
    ['redraft', { leagueType: 'redraft', leagueVariant: null, bestBallMode: false, settings: {} }],
    ['best ball with playoffs', bestBall({ matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: 4 })],
    ['categories, head to head', { leagueType: 'redraft', settings: { scoring_mode: 'h2h_category' } }],
  ])('%s', async (_name, league) => {
    m.league = league
    const out = await read()
    expect(out.status).toBe(200)
    expect(out.body.isCommissioner).toBe(true)
    expect(out.body.playoffs?.bracket).toEqual(m.bracket)
  })
})

describe('[control] the resolver itself still answers for a season-total best ball league', () => {
  it('its ranked teams are what the weekly waiver order reads', async () => {
    const roster = (id: string, pointsFor: number) => ({
      id, ownerId: `o-${id}`, ownerName: id, teamName: id, wins: 0, losses: 0, ties: 0,
      pointsFor, pointsAgainst: 0, playoffSeed: null, isEliminated: false,
    })
    const out = await resolveNflRedraftPlayoffRuntime(
      {
        preloadedSeason: {
          id: 's1', leagueId: 'L', sport: 'NFL', season: 2026, status: 'active', currentWeek: 5, playoffStartWeek: 18, totalWeeks: 17,
          rosters: [roster('a', 500), roster('b', 700)], playoffRounds: [], playoffBracket: null,
        } as never,
      },
      {
        loadRules: async () => ({
          general: { sport: 'NFL', format: 'best_ball', variant: null },
          playoffs: { teamCount: 0, seedingRules: 'points_only', standingsTiebreakers: ['points_for'] },
          schedule: { regularSeasonLength: 17 },
        }) as never,
        loadRegularSeasonMatchups: async () => [],
      },
    )
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.state.teams.map((t) => t.rosterId).sort()).toEqual(['a', 'b'])
  })
})
