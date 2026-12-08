import { describe, expect, it } from 'vitest'
import { activeSpecialRookieOrder, consolationFinishOrder, rotateDraftWheel } from '@/lib/rookie-order/specialRookieOrder'
import { drawRookieBalls, rookieBallOdds } from '@/lib/rookie-order/rookieBallLottery'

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

describe('NBA-style rookie draft lottery', () => {
  const eligible = Array.from({ length: 6 }, (_, i) => ({ rosterId: 'e' + i, displayName: 'Eligible ' + i }))
  const playoff = Array.from({ length: 6 }, (_, i) => ({ rosterId: 'p' + i, displayName: 'Playoff ' + i }))
  const runAt = '2027-01-01T00:00:00.000Z'

  it('assigns 1,000 combinations and caps the classic pool at 14 teams', () => {
    const pool = Array.from({ length: 17 }, (_, i) => ({ rosterId: String(i), displayName: String(i) }))
    const odds = rookieBallOdds(pool)
    expect(odds).toHaveLength(14)
    expect(odds.map(({ weight }) => weight)).toEqual([140, 140, 140, 125, 105, 90, 75, 60, 45, 30, 20, 15, 10, 5])
    expect(rookieBallOdds(eligible).reduce((total, team) => total + team.weight, 0)).toBe(1000)
  })

  it('draws up to four distinct winners and uses standings then playoff finish for everyone else', () => {
    const result = drawRookieBalls(eligible, playoff, (size) => size - 1, runAt)
    expect(result.lotteryDraws.map((draw) => draw.rosterId)).toEqual(['e5', 'e4', 'e3', 'e2'])
    expect(result.slotOrder.map((slot) => slot.rosterId)).toEqual(['e5', 'e4', 'e3', 'e2', 'e0', 'e1', ...playoff.map((t) => t.rosterId)])
    for (const draw of result.lotteryDraws) {
      expect(draw.balls).toHaveLength(4)
      expect(new Set(draw.balls).size).toBe(4)
      expect(draw.balls?.every((ball) => ball >= 1 && ball <= 14)).toBe(true)
    }
    expect(drawRookieBalls(eligible.slice(0, 2), playoff, () => 0, runAt).lotteryDraws).toHaveLength(2)
    expect(drawRookieBalls([], playoff, () => 0, runAt).slotOrder).toHaveLength(6)
  })
})
