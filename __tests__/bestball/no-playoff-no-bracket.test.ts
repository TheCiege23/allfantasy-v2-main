/**
 * A Best Ball league with no playoffs gets no bracket (best ball season-end audit 2026-12-04, blocker 2).
 *
 * Before: the transition into `regular_season_complete` called the bracket generator for every league, and the
 * bracket settings clamp 0 playoff teams up to 2. A no-playoff best ball league got a phantom two-team final:
 * season and league moved to `playoffs`, two teams seeded, every other team marked eliminated — and the roller,
 * which takes such a league down its no-playoff branch, never advanced it.
 *
 * The refusal lives in the generator, so every caller is covered: the transition, the roller's repair path and
 * both commissioner routes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  seasonOwner: vi.fn(),
  seasonForRuntime: vi.fn(),
  transaction: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: {
      findUnique: (...a: unknown[]) => m.seasonOwner(...a),
      findFirst: (...a: unknown[]) => m.seasonForRuntime(...a),
    },
    $transaction: (...a: unknown[]) => m.transaction(...a),
  },
}))

import { generateNflRedraftPlayoffRuntimeBracket } from '@/lib/playoff-runtime'
import { BEST_BALL_NO_PLAYOFFS } from '@/lib/bestball/noPlayoffSeason'

function bestBallLeague(bestBall: Record<string, unknown>) {
  return { leagueType: 'best_ball', bestBallMode: true, settings: { league_type: 'best_ball', best_ball_settings: bestBall } }
}

beforeEach(() => {
  vi.clearAllMocks()
  // Past the refusal, the runtime finds no season: the generator then throws `season_not_found`, which is how the
  // controls below show the refusal let a league through without building a whole bracket fixture.
  m.seasonForRuntime.mockResolvedValue(null)
})

describe('bracket generation for a best ball league with no playoffs', () => {
  it('🛑 is refused, and nothing is read further or written', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'none', playoffTeams: 0 }) })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1', actorUserId: 'system' })).rejects.toThrow(BEST_BALL_NO_PLAYOFFS)
    expect(m.seasonForRuntime).not.toHaveBeenCalled()
    expect(m.transaction).not.toHaveBeenCalled()
  })

  it('is refused whichever way "no playoffs" was saved (0 teams with a bracket format)', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'bracket', playoffTeams: 0 }) })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1' })).rejects.toThrow(BEST_BALL_NO_PLAYOFFS)
  })

  it('a commissioner asking for a bracket size is still refused', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'none', playoffTeams: 0 }) })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1', playoffTeams: 4 })).rejects.toThrow(BEST_BALL_NO_PLAYOFFS)
  })

  it('reads the league that owns the season it was asked about', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'none', playoffTeams: 0 }) })
    await generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's9' }).catch(() => null)
    expect(m.seasonOwner).toHaveBeenCalledWith({
      where: { id: 's9' },
      select: { league: { select: { bestBallMode: true, leagueType: true, settings: true } } },
    })
  })

  it('[control] a best ball league WITH playoffs goes on to build its bracket', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'bracket', playoffTeams: 6 }) })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1' })).rejects.toThrow('season_not_found')
    expect(m.seasonForRuntime).toHaveBeenCalledTimes(1)
  })

  it('[control] a tournament best ball league is not caught by the refusal', async () => {
    m.seasonOwner.mockResolvedValue({ league: bestBallLeague({ playoffFormat: 'advancement', playoffTeams: 0, contestStructure: 'tournament' }) })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1' })).rejects.toThrow('season_not_found')
  })

  it('[control] an ordinary redraft league goes on to build its bracket', async () => {
    m.seasonOwner.mockResolvedValue({ league: { leagueType: 'redraft', bestBallMode: false, settings: { playoff_team_count: 6 } } })
    await expect(generateNflRedraftPlayoffRuntimeBracket({ seasonId: 's1' })).rejects.toThrow('season_not_found')
  })
})
