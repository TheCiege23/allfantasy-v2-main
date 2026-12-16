import { describe, expect, it } from 'vitest'
import { activeSpecialRookieOrder, consolationFinishOrder, rotateDraftWheel } from '@/lib/rookie-order/specialRookieOrder'

describe('special dynasty rookie draft orders', () => {
  it('uses an explicit enabled choice and leaves existing automatic modes alone', () => {
    expect(activeSpecialRookieOrder({ rookie_draft_order: { mode: 'draft_wheel', enabled: true } })).toBe('draft_wheel')
    expect(activeSpecialRookieOrder({ rookie_draft_order: { mode: 'nba_lottery', enabled: false } })).toBeNull()
    expect(activeSpecialRookieOrder({ rookie_draft_order: { mode: 'reverse_max_pf', enabled: true } })).toBeNull()
  })

  it('cycles every franchise through every pick in a 12-team league', () => {
    const teams = Array.from({ length: 12 }, (_, i) => String(i))
    const wheel = { firstSeason: 2027, franchises: teams }
    const years = teams.map((_, i) => rotateDraftWheel(wheel, [...teams].reverse(), 2027 + i))
    expect(years.map((order) => order[0])).toEqual(teams)
    expect(rotateDraftWheel(wheel, teams, 2039)).toEqual(teams)
    expect(rotateDraftWheel(wheel, teams.slice(1), 2028)).toHaveLength(11)
    expect(rotateDraftWheel(wheel, [...teams, 'expansion'], 2027).at(-1)).toBe('expansion')
  })

  it('awards second place to the consolation runner-up and seats every other team once', () => {
    expect(consolationFinishOrder(['d', 'c', 'b', 'a', 'e'], ['a', 'b', 'c', 'd', 'archived'], ['a', 'b']))
      .toEqual(['a', 'b', 'c', 'd', 'e'])
  })
})
