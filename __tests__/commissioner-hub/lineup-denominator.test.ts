import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 "Lineups 9/15" (2026-12-24). The Commissioner Hub counted the league's stored slot list as the starters a team
 * must set. Sleeper stores its bench in that list, so a full nine-man lineup read as six empty starters, and the
 * nudge told that manager to go and fill them. ESPN, Yahoo and Fantrax store `RB:2`, which read as one.
 */
const mocks = vi.hoisted(() => ({ league: vi.fn(), rosters: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const none = vi.fn(async () => [])
  return {
    prisma: {
      league: { findUnique: mocks.league, findMany: none },
      leagueTeam: { findMany: none },
      roster: { findMany: mocks.rosters },
      guillotineRosterState: { findMany: none },
      waiverClaim: { groupBy: none },
      waiverTransaction: { groupBy: none },
      afLeagueTrade: { groupBy: none },
      redraftWaiverClaim: { groupBy: none },
      redraftTradeProposal: { groupBy: none },
    },
  }
})

import { getLeagueManagerHealth } from '@/lib/commissioner-hub/managerHealth'

const starters = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, position: 'RB' }))
const roster = (id: string, filled: number) => ({
  id,
  leagueId: 'L',
  platformUserId: `u-${id}`,
  playerData: { players: starters(filled).map((p) => p.id), starters: starters(filled).map((p) => p.id), lineup_sections: { starters: starters(filled), bench: [] } },
  updatedAt: new Date(),
})
const read = async (league: Record<string, unknown>) => {
  mocks.league.mockResolvedValue({ platform: 'espn', status: 'in_season', sport: 'NFL', leagueType: 'redraft', ...league })
  const health = await getLeagueManagerHealth('L')
  return health.rows.map((r) => `${r.lineupsSet}/${r.expectedStarters}`)
}

beforeEach(() => {
  mocks.rosters.mockResolvedValue([roster('full', 9), roster('short', 7)])
})

describe('how many starters a team must set', () => {
  const ORDERED = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'FLEX', 'DEF', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN']
  // Eight pairs for nine starters: as many pairs as starters would pass a reader that counts pairs.
  const COUNTS = ['QB:1', 'RB:2', 'WR:2', 'TE:1', 'D/ST:1', 'BE:6', 'IR:1', 'FLEX:2']

  it('leaves the bench out, in both shapes an import stores', async () => {
    expect(await read({ platform: 'sleeper', starters: ORDERED })).toEqual(['9/9', '7/9'])
    expect(await read({ starters: COUNTS })).toEqual(['9/9', '7/9'])
  })

  it('reads the settings when the league column is empty, and a plain number as itself', async () => {
    expect(await read({ starters: null, settings: { roster_positions: COUNTS } })).toEqual(['9/9', '7/9'])
    expect(await read({ starters: 9 })).toEqual(['9/9', '7/9'])
  })

  it('CONTROL: with no rule on file, the fullest lineup in the league is the yardstick', async () => {
    expect(await read({ starters: null, settings: {} })).toEqual(['9/9', '7/9'])
    mocks.rosters.mockResolvedValue([roster('a', 8), roster('b', 7)])
    expect(await read({ starters: null, settings: {} })).toEqual(['8/8', '7/8'])
  })
})
