import { describe, expect, it } from 'vitest'
import { buildTournamentRotoPeriod, rankTournamentRoto } from '@/lib/tournament/seasonMlbRoto'
import type { HistoricalPeriod } from '@/lib/tournament/seasonProviderScores'

const preset = 'mlb_5x5_roto'
const rosters = ['one', 'two']

function box(rosterId: string, gameId: string, stats: Record<string, number>, slotType = 'OF'): HistoricalPeriod['contributions'][number] {
  return {
    player: { id: rosterId, rosterId, playerId: rosterId, sport: 'MLB', position: slotType, team: 'NYY', slotType, droppedAt: null },
    gameId, gameStartsAt: Date.UTC(2031, 4, 5), stats,
  }
}

function period(contributions: HistoricalPeriod['contributions']): HistoricalPeriod {
  return { contributions, eligible: [], missingPlayerIds: [], slateFinal: true, correctionsReady: true, end: new Date(Date.UTC(2031, 4, 6)) }
}

function hitter(h: number, ab: number) {
  return { h, ab, r: 0, hr: 0, rbi: 0, sb: 0 }
}

describe('MLB tournament roto', () => {
  it('weights batting averages across the round and starts over with the new roster set after a redraft', () => {
    const first = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g1', hitter(1, 1)), box('two', 'g1', hitter(2, 5))]))
    const second = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g2', hitter(0, 9)), box('two', 'g2', hitter(1, 5))]))
    expect(rankTournamentRoto(preset, rosters, [first]).get('one')?.categories.avg).toEqual({ value: 1, points: 2 })
    const cumulative = rankTournamentRoto(preset, rosters, [first, second])
    expect(cumulative.get('one')?.categories.avg).toEqual({ value: 0.1, points: 1 })
    expect(cumulative.get('two')?.categories.avg).toEqual({ value: 0.3, points: 2 })
    expect(cumulative.get('two')?.total).toBeGreaterThan(cumulative.get('one')!.total)

    const newRosters = ['one-new', 'two-new']
    const afterRedraft = buildTournamentRotoPeriod(preset, newRosters, period([box('one-new', 'g3', hitter(1, 2)), box('two-new', 'g3', hitter(0, 7))]))
    expect(rankTournamentRoto(preset, newRosters, [afterRedraft]).get('one-new')?.categories.avg).toEqual({ value: 0.5, points: 2 })
    expect(() => rankTournamentRoto(preset, newRosters, [first, afterRedraft])).toThrow(/outside this round/)
  })

  it('counts both games of a doubleheader and refuses an incomplete or duplicate box', () => {
    const g1 = box('one', 'game-1', hitter(1, 4))
    const g2 = box('one', 'game-2', hitter(2, 3))
    expect(buildTournamentRotoPeriod(preset, rosters, period([g1, g2])).teams[0]?.stats).toMatchObject({ h: 3, ab: 7 })
    expect(() => buildTournamentRotoPeriod(preset, rosters, period([g1, g1]))).toThrow(/duplicate/)
    const { rbi: _missing, ...incomplete } = g1.stats
    expect(() => buildTournamentRotoPeriod(preset, rosters, period([{ ...g1, stats: incomplete }]))).toThrow(/rbi/)
  })

  it('can recompute cumulative ranks from a revised period without changing the previous sealed period', () => {
    const first = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g1', hitter(1, 2)), box('two', 'g1', hitter(0, 4))]))
    const original = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g2', hitter(0, 5)), box('two', 'g2', hitter(0, 4))]))
    const revised = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g2', hitter(0, 5)), box('two', 'g2', hitter(4, 4))]))
    const leader = (week: typeof original) => [...rankTournamentRoto(preset, rosters, [first, week])]
      .sort((a, b) => b[1].total - a[1].total)[0]?.[0]
    expect(leader(original)).toBe('one')
    expect(leader(revised)).toBe('two')
    expect(first.teams[1]?.stats.h).toBe(0)
  })

  it('uses outs for cumulative pitcher rates and awards split points on ties', () => {
    const pitching = { outs: 30, er: 2, p_h: 6, p_bb: 2, so: 8, w: 1, sv: 0 }
    const first = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g1', pitching, 'SP'), box('two', 'g1', { ...pitching, outs: 12 }, 'SP')]))
    const second = buildTournamentRotoPeriod(preset, rosters, period([box('one', 'g2', { ...pitching, outs: 3, p_h: 0, p_bb: 0, er: 0, w: 0 }, 'RP')]))
    const result = rankTournamentRoto(preset, rosters, [first, second])
    expect(result.get('one')?.categories.era.value).toBeCloseTo(54 / 33)
    expect(result.get('one')?.categories.whip.value).toBeCloseTo(24 / 33)
    expect(result.get('one')?.categories.w.points).toBe(1.5)
    expect(result.get('two')?.categories.w.points).toBe(1.5)
  })
})
