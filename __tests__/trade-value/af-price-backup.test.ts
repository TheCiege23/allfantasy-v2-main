/**
 * An NFL player AllFantasy has too few recent trades for is priced at the league's own market chart, not
 * left without a price (trade engine audit, 2026-12-21: 65 of 189 players in superflex redraft had none,
 * so any trade with one of them got no grade).
 *
 * The real pricer runs here; only the database, the chart and the AllFantasy price reads are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  board: [] as Array<Record<string, unknown>>,
  /** AllFantasy prices by Sleeper id — a player absent here has too few recent trades. */
  af: new Map<string, { marketValue: number; position: string }>(),
  lineupRows: null as unknown,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/trade-value-console/afLeaguePlayerPrice', () => ({
  loadAfNflMarketQuote: async ({ sleeperId }: { sleeperId?: string | null }) => {
    const q = sleeperId ? h.af.get(sleeperId) : undefined
    return q ? { ...q, generatedAt: new Date('2026-12-20T04:00:00.000Z') } : null
  },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerValueSnapshot: { findMany: vi.fn(async () => []) },
    allFantasyMarketPlayerValue: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => []),
    playerAnalyticsSnapshot: { findFirst: vi.fn(async () => null) },
    sportsDataCache: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => (h.lineupRows ? { data: h.lineupRows, expiresAt: new Date('2099-01-01') } : null)),
    },
    tradeAnalysisSnapshot: { findMany: vi.fn(async () => []), createMany: vi.fn(async () => ({ count: 0 })) },
  },
}))
vi.mock('@/lib/trade-value-console/league-loader', () => ({
  loadLeagueForTrade: async ({ leagueId }: { leagueId: string }) => ({
    id: leagueId,
    platformLeagueId: null,
    name: 'Twelve-team redraft',
    sport: 'NFL',
    leagueSize: 12,
    isDynasty: false,
    leagueType: 'redraft',
    scoring: 'ppr',
    settings: { scoring_settings: { rec: 1 }, roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'BN'] },
    waiverBudget: 100,
    taxiSlots: 0,
    leagueVariant: 'redraft',
    bestBallMode: false,
    starters: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX'],
  }),
}))
vi.mock('@/lib/league-context-engine', () => ({ resolveNormalizedLeagueContext: async () => ({ ok: false }) }))
vi.mock('@/lib/fantasycalc-db', () => ({
  getFantasyCalcValuesDbFirst: async () => h.board,
  getFantasyCalcChartDbFirst: async () => ({ players: h.board, syncedAt: '2026-12-21T04:00:00.000Z' }),
}))
vi.mock('@/lib/league-values/leagueTradeValues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/league-values/leagueTradeValues')>()),
  loadLeagueTradeValues: async () => null,
}))
vi.mock('@/lib/data/players', () => ({ getPlayer: async () => null, searchPlayers: async () => [] }))
vi.mock('@/lib/shared-services/player-identity/PlayerIdentityResolver', () => ({ resolvePlayer: async () => ({ confidence: 'none' }) }))

import { createLeagueTradeGrader } from '@/lib/decision-os/trade/leagueTradeGrader'
import { fantasyCalcPlayerFromSnapshot } from '@/lib/decision-os/trade/datedMarket'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'

const row = (sleeperId: string, name: string, position: string, value: number) =>
  fantasyCalcPlayerFromSnapshot({ sleeperId, name, position, value } as never)
const player = (playerId: string, name: string): TradeAssetInput => ({ kind: 'player', playerId, name })
const graded = (v: TradeGradeView) => {
  if (!v.graded) throw new Error(`expected a grade, got: ${v.reason}`)
  return v
}
const grader = async () => (await createLeagueTradeGrader({ leagueId: 'L1', userId: 'u' }))!

beforeEach(() => {
  h.lineupRows = null
  h.board = [row('10', 'Traded Often', 'WR', 4000), row('11', 'Rarely Traded', 'WR', 3000), row('12', 'Backup Back', 'RB', 1000)] as never
  // Traded Often has an AllFantasy price 10% over the chart; the other two have none.
  h.af = new Map([['10', { marketValue: 4400, position: 'WR' }]])
})

describe('a player with too few recent AllFantasy trades', () => {
  it('🛑 is priced at the league’s market chart, so the trade gets a grade', async () => {
    const v = graded(await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('11', 'Rarely Traded')], viewerSide: false }))
    expect(v.giveValue).toBe(4400) // his AllFantasy price
    expect(v.getValue).toBe(3000) // his chart price, unadjusted
    expect(v.percentDiff).toBe(-32)
  })

  it('says so in plain words, naming only the players it applies to', async () => {
    const v = graded(await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('11', 'Rarely Traded')], viewerSide: false }))
    expect(v.basis).toContain('Rarely Traded is at the market chart price: AllFantasy has too few recent trades to adjust it.')
    expect(v.basis).not.toContain('Traded Often is at the market chart price')
    const line = v.lines!.find((l) => l.name === 'Rarely Traded')!
    expect(line).toMatchObject({ valueSource: 'fantasycalc', valueAsOf: '2026-12-21T04:00:00.000Z' })
    expect(v.lines!.find((l) => l.name === 'Traded Often')!.valueSource).toBe('af_completed_trades')
  })

  it('[control] says nothing when every player has an AllFantasy price', async () => {
    h.af.set('11', { marketValue: 3100, position: 'WR' })
    const v = graded(await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('11', 'Rarely Traded')], viewerSide: false }))
    expect(v.getValue).toBe(3100)
    expect(v.basis).not.toContain('market chart price')
  })

  it('🛑 both kinds of price take the same adjustments in one deal: the lineup move skips both', async () => {
    // A published lineup factor that would move every chart-priced receiver by +20%.
    h.lineupRows = {
      generatedAt: '2026-12-20', usual: { QB: { low: 0, high: 9 }, RB: { low: 0, high: 9 }, WR: { low: 0, high: 0.1 }, TE: { low: 0, high: 9 } },
      factors: [{ position: 'WR', bucket: 'high', factor: 1.2, published: true, trades: 99, note: 'test' }],
    }
    const v = graded(await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('11', 'Rarely Traded')], viewerSide: false }))
    expect([v.giveValue, v.getValue]).toEqual([4400, 3000])
  })

  it('a player no chart carries still withholds the grade, and is named', async () => {
    const v = await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('99', 'Practice Squad Guy')], viewerSide: false })
    expect(v).toMatchObject({ graded: false, reason: "Practice Squad Guy has no value on this league's chart, and a missing asset is not graded as worthless." })
  })

  it('names every missing asset, and shortens a long list', async () => {
    const missing = ['A One', 'B Two', 'C Three', 'D Four', 'E Five'].map((n, i) => player(String(90 + i), n))
    const g = await grader()
    const two = await g.grade({ give: [player('10', 'Traded Often')], get: missing.slice(0, 2), viewerSide: false })
    expect(two).toMatchObject({ graded: false, reason: expect.stringMatching(/^A One and B Two have no value on this league's chart/) })
    const five = await g.grade({ give: [player('10', 'Traded Often')], get: missing, viewerSide: false })
    expect(five).toMatchObject({ graded: false, reason: expect.stringMatching(/^A One, B Two, C Three and 2 more have no value on this league's chart/) })
  })

  it('🛑 an id nobody can match is never priced by a look-alike name', async () => {
    // An ESPN-style id with a charted player's name: the name alone does not prove who he is.
    const v = await (await grader()).grade({ give: [player('10', 'Traded Often')], get: [player('espn-4429', 'Rarely Traded')], viewerSide: false })
    expect(v.graded).toBe(false)
  })
})
