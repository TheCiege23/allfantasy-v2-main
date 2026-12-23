/**
 * FAAB outside the NFL chart (owner, 2026-12-02: "fix the trade value with FAAB for the other sports").
 *
 * `boardFaabValue` is the NFL rule (`leagueFaabValue` / `normalizedFaabValue`) moved onto a points-over-replacement
 * board: every number here is derived from the NFL functions themselves, so the two cannot drift apart.
 */
import { describe, expect, it } from 'vitest'
import { boardFaabBasis, boardFaabValue } from '@/lib/decision-os/trade/boardFaabValue'
import { FAAB_FULL_BUDGET_VALUE, leagueFaabValue, normalizedFaabValue, waiverWire } from '@/lib/trade-value/faabValue'

const TOP = 4000 // the best player's full season over replacement, in this board's unit
const full = { topSeasonValue: TOP, gamesRemaining: 82, fullSeasonGames: 82 }
const even = (n: number, each: number) => ({ budget: 100, balances: Array(n).fill(each) })

describe('boardFaabValue', () => {
  it('a whole untouched budget is 18% of the best player on the board: the NFL anchor (1800 of 10,000)', () => {
    expect(boardFaabValue({ amount: 100, faab: even(12, 100), ...full })).toBeCloseTo((FAAB_FULL_BUDGET_VALUE / 10000) * TOP, 6)
    // With no balances on file the same budget share comes from the linear NFL formula.
    expect(boardFaabValue({ amount: 100, faab: { budget: 100, balances: [] }, ...full })).toBeCloseTo(0.18 * TOP, 6)
    expect(boardFaabValue({ amount: 100, faab: null, ...full })).toBeCloseTo(0.18 * TOP, 6)
  })

  it('is the NFL number for the same league state, on this board’s unit', () => {
    for (const [amount, balances, left] of [[10, [100, 80, 40, 0], 60], [25, [20, 20, 20, 20, 20, 20], 20], [75, [200, 150, 90], 82]] as const) {
      const nfl = leagueFaabValue(amount, { balances, weeksLeft: left, seasonWeeks: 82 })!
      expect(boardFaabValue({ amount, faab: { budget: 100, balances }, topSeasonValue: TOP, gamesRemaining: left, fullSeasonGames: 82 })).toBeCloseTo((nfl / 10000) * TOP, 6)
    }
    // No balances: the amount's share of ONE budget, scaled by the season left.
    expect(boardFaabValue({ amount: 30, faab: { budget: 200, balances: [] }, topSeasonValue: TOP, gamesRemaining: 41, fullSeasonGames: 82 }))
      .toBeCloseTo((normalizedFaabValue(30, 200) * 0.5 / 10000) * TOP, 6)
  })

  it('is relative to the league’s own budget and to what the league still holds', () => {
    // $10 of a $100 budget is worth ten times $10 of a $1000 one.
    const small = boardFaabValue({ amount: 10, faab: { budget: 100, balances: [] }, ...full })
    const large = boardFaabValue({ amount: 10, faab: { budget: 1000, balances: [] }, ...full })
    expect(small).toBeCloseTo(large * 10, 6)
    // The same $10 buys more of the wire once the league has spent down.
    expect(boardFaabValue({ amount: 10, faab: even(10, 20), ...full })).toBeGreaterThan(boardFaabValue({ amount: 10, faab: even(10, 100), ...full }) * 4.9)
  })

  it('unspent FAAB loses its value as the season runs out, and is worth nothing when it has', () => {
    const at = (gamesRemaining: number) => boardFaabValue({ amount: 50, faab: even(12, 100), topSeasonValue: TOP, gamesRemaining, fullSeasonGames: 82 })
    expect(at(41)).toBeCloseTo(at(82) / 2, 0)
    expect(at(0)).toBe(0)
    // More games than a season is still one season.
    expect(at(200)).toBe(at(82))
  })

  it('never invents value: no amount, no board, or a board nobody beats replacement on is zero', () => {
    expect(boardFaabValue({ amount: 0, faab: even(12, 100), ...full })).toBe(0)
    expect(boardFaabValue({ amount: 50, faab: even(12, 100), ...full, topSeasonValue: 0 })).toBe(0)
    expect(boardFaabValue({ amount: 50, faab: even(12, 100), ...full, topSeasonValue: Number.NaN })).toBe(0)
    // A league whose teams hold nothing falls back to the budget share rather than dividing by zero.
    expect(boardFaabValue({ amount: 50, faab: even(12, 0), ...full })).toBeCloseTo(0.09 * TOP, 6)
  })

  it('a 32-team league that holds every player worth having pays far less for FAAB, and says why', () => {
    const deep = { ...even(32, 100), wire: waiverWire(546, 'NBA') }
    const usual = { ...even(12, 100), wire: waiverWire(156, 'NBA') }
    const at = (faab: typeof deep) => boardFaabValue({ amount: 50, faab, ...full })
    expect(at(deep) / at(usual)).toBeCloseTo(156 / 546, 2)
    expect(boardFaabValue({ amount: 50, faab: { ...deep, balances: [] }, ...full })).toBeCloseTo(0.09 * TOP * (156 / 546), 4)
    expect(boardFaabBasis(deep)).toMatch(/already holds 546 players, so its waiver wire is thin and FAAB counts 71% less/)
    expect(boardFaabBasis(usual)).not.toMatch(/waiver wire/)
  })

  it('the basis says which of the two it used', () => {
    expect(boardFaabBasis(even(12, 100))).toMatch(/the FAAB this league still holds/)
    expect(boardFaabBasis({ budget: 100, balances: [] })).toMatch(/one season budget/)
    expect(boardFaabBasis(null)).toMatch(/one season budget/)
  })
})
