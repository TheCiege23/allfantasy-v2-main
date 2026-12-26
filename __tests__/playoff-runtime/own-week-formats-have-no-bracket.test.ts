/**
 * The playoff bracket decided by the saved league type alone (2026-12-25).
 *
 * An imported league taken over as Zombie is still saved as `redraft`, and so are Survivor Guilly and season
 * tournament leagues. The schedule stopped treating them as redraft (`weeklySeasonFormat`); the bracket had not, so
 * their commissioner was still offered "Generate Bracket" for a league that ends with its last survivors.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: vi.fn() }))

import { resolveNflRedraftPlayoffRuntime } from '@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime'

const roster = (id: string, wins: number) => ({
  id, ownerId: `o-${id}`, ownerName: id, teamName: id, wins, losses: 14 - wins, ties: 0,
  pointsFor: wins * 100, pointsAgainst: 0, playoffSeed: null, isEliminated: false,
})
const season = (over: Record<string, unknown> = {}) => ({
  id: 'season-1', leagueId: 'league-1', sport: 'NFL', season: 2026, status: 'active',
  currentWeek: 15, playoffStartWeek: 15, totalWeeks: 17,
  rosters: [roster('a', 11), roster('b', 9), roster('c', 5), roster('d', 3)],
  playoffRounds: [], playoffBracket: null,
  ...over,
})
const resolve = (general: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  resolveNflRedraftPlayoffRuntime(
    { preloadedSeason: season(over) as never },
    {
      loadRules: async () => ({
        general: { sport: 'NFL', ...general },
        playoffs: { teamCount: 2, seedingRules: 'standard_standings', standingsTiebreakers: ['points_for'] },
        schedule: { regularSeasonLength: 14 },
      }) as never,
      loadRegularSeasonMatchups: async () => [],
    },
  )

describe('a league whose own engine runs its weeks gets no bracket', () => {
  it.each(['zombie', 'Zombie', 'guillotine', 'survivor_guillotine', 'season_tournament'])('saved as redraft, plays %s: refused', async (variant) => {
    expect(await resolve({ format: 'redraft', variant })).toEqual({ ok: false, reason: 'not_nfl_redraft' })
  })

  it('🛑 a bracket that was already made keeps working: it is never taken away mid-playoffs', async () => {
    const out = await resolve(
      { format: 'redraft', variant: 'zombie' },
      { status: 'playoffs', playoffBracket: { id: 'b1', status: 'active', structure: null } },
    )
    expect(out.ok).toBe(true)
  })

  it.each([null, '', 'keeper', 'king_of_the_hill', 'pirate', 'survivor', 'big_brother', 'tournament_mode'])('[control] variant %s keeps its bracket, as before', async (variant) => {
    expect((await resolve({ format: 'redraft', variant })).ok).toBe(true)
  })

  it('[control] rules that carry no variant at all still resolve', async () => {
    expect((await resolve({ format: 'redraft' })).ok).toBe(true)
  })

  it('[control] a league saved as zombie was already refused', async () => {
    expect(await resolve({ format: 'zombie', variant: 'zombie' })).toEqual({ ok: false, reason: 'not_nfl_redraft' })
  })
})
