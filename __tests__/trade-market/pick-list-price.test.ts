import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { attributeTrade } from '@/lib/trade-market/completedTradeObservations'
import { loadPickListPricer, pickColumnWorth, pickListPricer, type PickSnapshotRow } from '@/lib/trade-market/pickListPrice'
import { leaguePickValue } from '@/lib/trade-value-console/leagueTradePricing'
import { FIRST_ROUND_IN_MARKET_UNITS } from '@/lib/pick-curve'

/**
 * One price list for a pick (2026-12-24): what the trade learners count a pick as is what the grade counts it as.
 * Live, a 2028 2nd listed at 1,356 was graded at 2,712 because the two had come apart.
 */

const ROUNDS = ['1st', '2nd', '3rd', '4th']
const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
const rowsOn = (iso: string, prices: Record<number, number[]>): PickSnapshotRow[] =>
  Object.entries(prices).flatMap(([season, values]) => values.map((value, i) => ({ name: `${season} ${ROUNDS[i]}`, value, capturedAt: day(iso) })))

const OCT = rowsOn('2026-10-01', { 2027: [3000, 1800, 1100, 800], 2028: [2400, 1500, 1000, 810] })
const DEC = rowsOn('2026-12-01', { 2027: [2900, 1750, 1126, 811], 2028: [2372, 1515, 1010, 812] })
const price = pickListPricer([...OCT, ...DEC])!

describe('the price list the learners read', () => {
  it('🛑 is the grade\'s own price for the pick, in any league size', () => {
    const chart = DEC.map((r) => ({ player: { name: r.name!, position: 'PICK' }, value: r.value })) as never
    for (const teams of [8, 10, 12, 14]) {
      for (const [season, round] of [[2027, 1], [2027, 3], [2028, 2]] as const) {
        const graded = leaguePickValue(chart, season, round, null, teams)
        expect(graded).toBeGreaterThan(0)
        expect(price({ season, round }, day('2026-12-10'), teams, day('2026-12-10'))).toBe(graded)
      }
    }
    // Control: a 12-team 1st is the chart's row itself, three times the retired curve's.
    expect(price({ season: 2027, round: 1 }, day('2026-12-10'), 12, day('2026-12-10'))).toBe(2900)
    expect(2900).toBeGreaterThan(FIRST_ROUND_IN_MARKET_UNITS * 2)
  })

  it('reads the chart of the day asked for: the newest on or before it, else the oldest there is', () => {
    const first = (on: string) => price({ season: 2027, round: 1 }, day('2026-11-15'), 12, day(on))
    expect(first('2026-11-15')).toBe(3000)
    expect(first('2026-12-01')).toBe(2900)
    expect(first('2027-01-15')).toBe(2900)
    expect(first('2026-08-20')).toBe(3000)
  })

  it('an older trade\'s pick is read by how far away its draft was, not by its calendar year', () => {
    // October 2024: a 2025 1st was the next draft's, a 2026 2nd the one after.
    expect(price({ season: 2025, round: 1 }, day('2024-10-10'), 12, day('2024-10-10'))).toBe(3000)
    expect(price({ season: 2026, round: 2 }, day('2024-10-10'), 12, day('2024-10-10'))).toBe(1500)
  })

  it('a pick already drafted, or one the chart does not price, has no price', () => {
    expect(price({ season: 2026, round: 1 }, day('2026-10-10'), 12, day('2026-10-10'))).toBeNull()
    expect(price({ season: 2034, round: 1 }, day('2026-10-10'), 12, day('2026-10-10'))).toBeNull()
    expect(pickListPricer([])).toBeNull()
    expect(pickListPricer([{ name: '2027 1st', value: 0, capturedAt: day('2026-10-01') }])).toBeNull()
  })

  it('a column of picks is their sum; no picks is 0; one pick it cannot price or read is no answer at all', () => {
    const of = (p: { season: number; round: number }) => price(p, day('2026-12-10'), 12, day('2026-12-10'))
    expect(pickColumnWorth([{ season: 2027, round: 1 }, { season: '2028', round: 2 }], of)).toBe(2900 + 1515)
    expect(pickColumnWorth([], of)).toBe(0)
    expect(pickColumnWorth(null, of)).toBe(0)
    expect(pickColumnWorth([{ season: 2027, round: 1 }, { season: 2034, round: 1 }], of)).toBeNull()
    expect(pickColumnWorth(['1.01'], of)).toBeNull()
  })

  it('loads one book\'s pick rows, bounded, and only that book\'s', async () => {
    const findMany = vi.fn(async (_args: unknown) => DEC)
    const loaded = await loadPickListPricer({ playerValueSnapshot: { findMany } } as never, 'SUPERFLEX', day('2026-12-24'))
    expect(loaded!({ season: 2027, round: 1 }, day('2026-12-10'), 12, day('2026-12-10'))).toBe(2900)
    const args = findMany.mock.calls[0]![0] as { where: Record<string, unknown>; take: number }
    expect(args.where).toMatchObject({ source: 'FANTASYCALC', format: 'DYNASTY', qbFormat: 'SUPERFLEX', position: 'PICK' })
    expect(args.take).toBeGreaterThan(24 * 400)
  })
})

describe('🛑 a player traded for picks is recorded at what the picks were worth', () => {
  const chart = new Map([['a', 3000]])
  const trade = { transactionId: 't', playersGiven: ['a'], playersReceived: [], picksGiven: [], picksReceived: [{ season: 2027, round: 1 }] } as never
  const pickWorth = (column: unknown) => pickColumnWorth(column, (p) => price(p, day('2026-12-10'), 12, day('2026-12-10')))

  it('at the list price he fetched 2,900 for 3,000; on the retired curve he "fetched" 950', () => {
    const now = attributeTrade(trade, chart, { pickWorth }) as { kind: string; records: Array<{ observedValue: number }> }
    const before = attributeTrade(trade, chart) as typeof now
    expect(now.kind).toBe('ok')
    expect(now.records[0]!.observedValue).toBeCloseTo(2900, 0)
    expect(before.records[0]!.observedValue).toBeLessThan(1000)
  })

  it('a pick with no price drops the trade instead of guessing', () => {
    expect(attributeTrade({ ...(trade as object), picksReceived: [{ season: 2034, round: 1 }] } as never, chart, { pickWorth }))
      .toEqual({ kind: 'skip', reason: 'picks_not_priced' })
  })
})
