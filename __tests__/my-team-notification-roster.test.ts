import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { findLineupIssues } from '@/lib/chimmy-alerts/lineupCheck'
import { lineupOptimizationFromMyTeam } from '@/lib/chimmy-alerts/myTeamLineupOptimization'
import type { LineupPlayer, MyTeamData } from '@/lib/core-app/myTeam'

const now = new Date('2026-12-06T15:00:00Z')
const game = new Date('2026-12-06T18:00:00Z')
const player = (sleeperId: string, name: string, team: string, afProjectedPoints: number) => ({
  sleeperId, name, team, afProjectedPoints, position: 'WR', kickoff: game, ruledOut: false,
  injuryStatus: null, onBye: false,
}) as LineupPlayer
const starter = player('100', 'Current starter', 'JAX', 8)
const hill = player('3321', 'Tyreek Hill', 'MIA', 30)
const moved = player('200', 'Traded receiver', 'BUF', 26)
const alternative = player('300', 'Eligible receiver', 'CIN', 16)
const roster = {
  directory: { 100: { team: 'JAX' }, 3321: { team: null, active: true }, 200: { team: 'DAL' }, 300: { team: 'CIN' } },
  kickoffs: new Map(['JAX', 'MIA', 'BUF', 'DAL', 'CIN'].map((team) => [team, game])),
}

function data(first: LineupPlayer, bench: LineupPlayer[]) {
  return {
    league: { sport: 'NFL' },
    starters: { available: true, data: [{ slotLabel: 'WR', player: first, empty: false }] },
    bench: { available: true, data: bench },
    projections: { available: true, data: { season: 2026, week: 13 } },
  } as unknown as MyTeamData
}

describe('the My Team recommendation used in notifications', () => {
  it('ranks the next verified receiver after removing teamless and stale-club projections', () => {
    const result = lineupOptimizationFromMyTeam(data(starter, [hill, moved, alternative]), now, roster)
    expect(result).toMatchObject({
      status: 'ready',
      startInstead: [{ playerId: '300' }],
      benchInstead: [{ playerId: '100' }],
      gain: 8,
    })
  })

  it('flags a confirmed teamless starter and offers a verified replacement', () => {
    const result = lineupOptimizationFromMyTeam(data(hill, [alternative]), now, roster)
    expect(findLineupIssues(result, () => false)).toEqual([
      expect.objectContaining({ kind: 'no_projection', reason: 'no_team', player: expect.objectContaining({ playerId: '3321' }) }),
      expect.objectContaining({ kind: 'reshuffle', start: [expect.objectContaining({ playerId: '300' })] }),
    ])
  })

  it('withholds advice about a starter whose identity is missing from the current directory', () => {
    const result = lineupOptimizationFromMyTeam(data(player('999', 'Unverified receiver', 'JAX', 8), [alternative]), now, roster)
    expect(findLineupIssues(result, () => false)).toEqual([])
  })
})
