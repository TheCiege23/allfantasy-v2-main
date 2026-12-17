import { describe, expect, it } from 'vitest'
import {
  drawRookieBalls, rookieBallOdds, rookieLotteryLimits, rookieLotteryPlan, rookieLotteryRevealOffsets,
} from '@/lib/rookie-order/rookieBallLottery'
import { worstFirstByStandings } from '@/lib/rookie-order/lotteryStandings'
import { rookieLotterySettings } from '@/lib/rookie-order/specialRookieOrder'

const field = (size: number, prefix = 't') => Array.from({ length: size }, (_, i) => ({ rosterId: prefix + i, displayName: 'Team ' + i }))
const playoff = field(6, 'p')
const runAt = '2027-01-01T00:00:00.000Z'
/** Deterministic draws; the product uses node:crypto. */
function seeded(seed: number) {
  let state = seed
  return (max: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * max) }
}

describe('2027 NBA format', () => {
  it('matches the NBA exactly at 16 teams: 37 balls, every pick drawn, the worst three no lower than 12th', () => {
    expect(rookieLotteryPlan('nba_2027', 16)).toMatchObject({
      format: 'nba_2027', balls: [2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1],
      ballCount: 37, drawCount: 16, protectedTeams: 3, protectedFloor: 12, topZone: 5,
    })
  })

  it('keeps the 2-3-2-1 shape in fantasy-sized pools', () => {
    expect(rookieLotteryPlan('nba_2027', 4).balls).toEqual([2, 3, 2, 1])
    expect(rookieLotteryPlan('nba_2027', 6).balls).toEqual([2, 3, 3, 3, 2, 1])
    expect(rookieLotteryPlan('nba_2027', 8).balls).toEqual([2, 3, 3, 3, 3, 2, 2, 1])
    expect(rookieLotteryPlan('nba_2027', 10).balls).toEqual([2, 2, 3, 3, 3, 3, 2, 2, 2, 1])
  })

  it.each([1, 2, 3, 4, 5, 6, 8, 10, 16, 24, 90])('seats %i lottery teams once each and never breaks the fall limit', (size) => {
    const plan = rookieLotteryPlan('nba_2027', size)
    const teams = field(size)
    const worst = new Set(teams.slice(0, plan.protectedTeams).map((t) => t.rosterId))
    const random = seeded(size + 7)
    let floorUsed = false
    for (let i = 0; i < 300; i++) {
      const draw = drawRookieBalls({ eligible: teams, playoff, format: 'nba_2027', randomIndex: random, runAt })
      expect(new Set(draw.slotOrder.map((s) => s.rosterId)).size).toBe(size + playoff.length)
      expect(draw.slotOrder.slice(size).map((s) => s.rosterId)).toEqual(playoff.map((t) => t.rosterId))
      for (const pick of draw.lotteryDraws) {
        if (worst.has(pick.rosterId)) expect(pick.pickSlot).toBeLessThanOrEqual(plan.protectedFloor)
        if (pick.floorReached) floorUsed = true
      }
    }
    if (size >= 4 && size <= 24) expect(floorUsed).toBe(true)
  })

  it('bars last year’s 1.01 winner from 1.01 and a two-year top-zone team from the top zone', () => {
    const teams = field(16)
    const past = (first: string, others: string[]) => {
      const draw = drawRookieBalls({ eligible: teams, playoff: [], format: 'nba_2027', randomIndex: () => 0, runAt })
      return { ...draw, lotteryDraws: [first, ...others].map((rosterId, i) => ({ ...draw.lotteryDraws[i], rosterId, pickSlot: i + 1 })) }
    }
    const limits = rookieLotteryLimits('nba_2027', 2028, { 2027: past('t4', ['t5', 't9']), 2026: past('t8', ['t5']) })
    expect([...limits.noFirst]).toEqual(['t4'])
    expect([...limits.noTopZone]).toEqual(['t5'])

    const odds = rookieBallOdds(teams, 'nba_2027', limits)
    expect(odds[4]).toMatchObject({ weight: 3, oddsPercent: 0 })
    expect(odds[5]).toMatchObject({ weight: 3, oddsPercent: 0 })
    expect(odds.reduce((sum, row) => sum + row.oddsPercent, 0)).toBeCloseTo(100)

    const random = seeded(3)
    const topPickTeams = new Set<string>()
    for (let i = 0; i < 400; i++) {
      const draws = drawRookieBalls({ eligible: teams, playoff: [], format: 'nba_2027', randomIndex: random, runAt, limits }).lotteryDraws
      expect(draws[0].rosterId).not.toBe('t4')
      expect(draws.slice(0, 5).some((d) => d.rosterId === 't5')).toBe(false)
      topPickTeams.add(draws[1].rosterId)
    }
    expect(topPickTeams.has('t4')).toBe(true)
    expect(rookieLotteryLimits('weighted', 2028, { 2027: past('t4', []) }).noFirst.size).toBe(0)
  })
})

describe('weighted lottery', () => {
  it('gives the league rule: 14 balls to the worst three, then 13, 11 and 9, with every pick drawn', () => {
    expect(rookieLotteryPlan('weighted', 6)).toMatchObject({
      balls: [14, 14, 14, 13, 11, 9], ballCount: 75, drawCount: 6, protectedTeams: 1, protectedFloor: 3,
    })
    expect(rookieLotteryPlan('weighted', 4).balls).toEqual([14, 14, 14, 13])
    expect(rookieLotteryPlan('weighted', 16).balls).toEqual([14, 14, 14, 13, 11, 9, 8, 6, 5, 3, 2, 2, 1, 1, 1, 1])
  })

  it.each([1, 2, 3, 4, 6, 8, 14, 32, 90])('seats %i teams once each and never lets the worst team fall past 1.03', (size) => {
    const random = seeded(size + 11)
    for (let i = 0; i < 300; i++) {
      const draw = drawRookieBalls({ eligible: field(size), playoff, format: 'weighted', randomIndex: random, runAt })
      expect(draw.lotteryDraws).toHaveLength(size)
      expect(new Set(draw.slotOrder.map((s) => s.rosterId)).size).toBe(size + playoff.length)
      expect(draw.slotOrder.slice(size).map((s) => s.rosterId)).toEqual(playoff.map((t) => t.rosterId))
      expect(draw.slotOrder.findIndex((s) => s.rosterId === 't0')).toBeLessThan(3)
    }
  })

  it('draws the whole order again when the worst team misses the top three', () => {
    // The first order takes the last ball every time, so the worst team comes out sixth. The second takes the first.
    let calls = 0
    const draw = drawRookieBalls({ eligible: field(6), playoff, format: 'weighted', runAt, randomIndex: (max) => ++calls <= 6 ? max - 1 : 0 })
    expect(calls).toBe(12)
    expect(draw.lotteryDraws.map((d) => d.rosterId)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5'])
  })

  it('ends even if the random source never lets the worst team in', () => {
    const draw = drawRookieBalls({ eligible: field(6), playoff, format: 'weighted', runAt, randomIndex: (max) => max - 1 })
    expect(draw.slotOrder[2].rosterId).toBe('t0')
  })

  it.each([4, 6, 10])('shows the chance at 1.01 that %i-team draws really give', (size) => {
    const odds = rookieBallOdds(field(size), 'weighted')
    expect(odds.reduce((sum, row) => sum + row.oddsPercent, 0)).toBeCloseTo(100)
    const random = seeded(size)
    const wins = new Map<string, number>()
    const draws = 40_000
    for (let i = 0; i < draws; i++) {
      const [first] = drawRookieBalls({ eligible: field(size), playoff: [], format: 'weighted', randomIndex: random, runAt }).lotteryDraws
      wins.set(first.rosterId, (wins.get(first.rosterId) ?? 0) + 1)
    }
    for (const row of odds) expect(Math.abs(100 * (wins.get(row.rosterId) ?? 0) / draws - row.oddsPercent)).toBeLessThan(1)
  })

  it('counts the redraw in the chance it names for the 1.01 winner', () => {
    const draw = drawRookieBalls({ eligible: field(6), playoff, format: 'weighted', runAt, randomIndex: () => 0 })
    expect(draw.lotteryDraws[0].oddsPercentAtDraw).toBe(draw.oddsSnapshot[0].oddsPercent)
    expect(draw.oddsSnapshot[0].oddsPercent).toBeCloseTo(34.2, 1)
  })
})

it('draws in proportion to the balls and names a ball that belongs to the winner', () => {
  const teams = field(8)
  const { balls, ballCount } = rookieLotteryPlan('nba_2027', 8)
  const wins = new Map<string, number>()
  for (let i = 0; i < ballCount; i++) {
    let first = true
    const draw = drawRookieBalls({ eligible: teams, playoff: [], format: 'nba_2027', runAt, randomIndex: () => { const v = first ? i : 0; first = false; return v } }).lotteryDraws[0]
    expect(draw.ball).toBe(i + 1)
    wins.set(draw.rosterId, (wins.get(draw.rosterId) ?? 0) + 1)
  }
  expect(teams.map((t) => wins.get(t.rosterId))).toEqual(balls)
})

it('counts down with a longer pause before the first pick and stays under 90 seconds in any league', () => {
  const offsets = rookieLotteryRevealOffsets(8)
  expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
  expect(offsets[7] - offsets[6]).toBeGreaterThan(offsets[1] - offsets[0])
  expect(rookieLotteryRevealOffsets(180).at(-1)).toBeLessThan(150_000)
  expect(rookieLotteryRevealOffsets(90).at(-1)).toBeLessThan(90_000)
})

it('defaults to the 2027 format and standings', () => {
  expect(rookieLotterySettings(null)).toEqual({ format: 'nba_2027', ranking: 'record' })
  expect(rookieLotterySettings({ rookie_draft_order: { lotteryFormat: 'classic', lotteryRanking: 'max_pf' } })).toEqual({ format: 'weighted', ranking: 'max_pf' })
  expect(rookieLotterySettings({ rookie_draft_order: { lotteryFormat: 'weighted' } }).format).toBe('weighted')
})

describe('standings ranking', () => {
  const team = (teamId: string, wins: number, pointsFor: number) =>
    ({ teamId, name: teamId, wins, losses: 14 - wins, ties: 0, pointsFor, maxPf: null, playoffSeed: null })
  const game = (home: string, away: string, homeScore: number, awayScore: number) => ({ home, away, homeScore, awayScore })
  const order = (...args: Parameters<typeof worstFirstByStandings>) => worstFirstByStandings(...args).map((t) => t.teamId)

  it('breaks a tie by head-to-head before points for', () => {
    const teams = [team('loserScoredMore', 5, 1500), team('winnerScoredLess', 5, 1300), team('worst', 2, 1600)]
    expect(order(teams, [game('winnerScoredLess', 'loserScoredMore', 101, 99)])).toEqual(['worst', 'loserScoredMore', 'winnerScoredLess'])
    expect(order(teams, [])).toEqual(['worst', 'winnerScoredLess', 'loserScoredMore'])
  })

  it('falls to points for when the season series was split, or tied teams met unevenly', () => {
    const teams = [team('a', 5, 1500), team('b', 5, 1300), team('c', 5, 1400)]
    expect(order(teams.slice(0, 2), [game('a', 'b', 90, 100), game('b', 'a', 80, 100)])).toEqual(['b', 'a'])
    expect(order(teams, [game('a', 'b', 90, 100)])).toEqual(['b', 'c', 'a'])
    expect(order(teams, [game('a', 'b', 90, 100), game('b', 'c', 100, 90), game('c', 'a', 100, 90)])).toEqual(['a', 'c', 'b'])
  })
})
