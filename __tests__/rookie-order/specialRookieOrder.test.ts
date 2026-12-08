import { describe, expect, it } from 'vitest'
import { activeSpecialRookieOrder, consolationFinishOrder, rotateDraftWheel } from '@/lib/rookie-order/specialRookieOrder'
import { drawRookieBalls, rookieBallOdds, rookieLotteryBallCount } from '@/lib/rookie-order/rookieBallLottery'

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

  it('keeps the classic 1,000 combinations for exactly 14 eligible franchises', () => {
    const pool = Array.from({ length: 14 }, (_, i) => ({ rosterId: String(i), displayName: String(i) }))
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

  it.each([[140, 20, 4844], [180, 21, 5984]])('keeps all %i eligible franchises in an expanded %i-ball drum', (size, ballCount, tickets) => {
    const pool = Array.from({ length: size }, (_, rank) => ({ rosterId: String(rank), displayName: 'Team ' + rank }))
    const odds = rookieBallOdds(pool)
    expect(rookieLotteryBallCount(size)).toBe(ballCount)
    expect(odds).toHaveLength(size)
    expect(odds.every((entry) => entry.weight > 0)).toBe(true)
    expect(odds.reduce((sum, entry) => sum + entry.weight, 0)).toBe(tickets)
    expect(odds.reduce((sum, entry) => sum + entry.oddsPercent, 0)).toBeCloseTo(100)
    const result = drawRookieBalls(pool, playoff, (count) => count - 1, runAt)
    expect(result.lotteryDraws.map((entry) => entry.originalOrder)).toEqual([size, size - 1, size - 2, size - 3])
    expect(result.lotteryDraws.every((entry) => entry.balls?.every((ball) => ball >= 1 && ball <= ballCount))).toBe(true)
    expect(new Set(result.slotOrder.map((entry) => entry.rosterId)).size).toBe(size + playoff.length)
    expect(result.lotteryDraws[0].oddsPercentAtDraw).toBeCloseTo(odds.at(-1)!.oddsPercent)
  })
})
