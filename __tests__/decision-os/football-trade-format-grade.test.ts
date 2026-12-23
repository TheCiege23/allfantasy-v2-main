import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeagueTradeChart } from '@/lib/trade-value-console/leagueTradePricing'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { campusPointsToMarket } from '@/lib/decision-os/trade/footballCampusTradeValue'
import { createFootballTradeFormatGrader } from '@/lib/decision-os/trade/footballTradeFormatGrade'
import { gradeTrade, type TradeGradeLine } from '@/lib/decision-os/trade/tradeGrade'

const db = vi.hoisted(() => ({
  keeperEligibility: { findMany: vi.fn() },
  playerContract: { findMany: vi.fn() },
  draftFact: { findMany: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

const assets: TradeAssetInput[] = [
  { kind: 'player', rosterPlayerId: 'a' },
  { kind: 'player', rosterPlayerId: 'b' },
]
const lines: TradeGradeLine[] = [
  { side: 'give', name: 'Alpha', marketValue: 500, leagueValue: 500 },
  { side: 'get', name: 'Beta', marketValue: 500, leagueValue: 500 },
]
const neutral = (priced = lines) => gradeTrade({
  giveValue: 500, getValue: 500, giveMarket: 500, getMarket: 500, unpriced: 0,
  giveCount: 1, getCount: 1, basis: 'Chart', scoringApplied: true, needApplied: false, needGap: null, lines: priced, moves: [],
})
const league = { id: 'league', platform: 'native', season: 2026 }
const chart = {
  leagueSize: 12,
  fcPlayers: [
    { player: { sleeperId: 'a', name: 'Alpha', position: 'WR' }, value: 500 },
    { player: { sleeperId: 'b', name: 'Beta', position: 'WR' }, value: 500 },
    ...Array.from({ length: 48 }, (_, i) => ({
      player: { sleeperId: 'anchor-' + i, name: 'Anchor ' + i, position: 'WR' }, value: 1000 - i * 20,
    })),
  ],
} as LeagueTradeChart

beforeEach(() => vi.resetAllMocks())

describe('Football format trade grades', () => {
  it('uses measured campus and pro boards to calibrate the campus premium', () => {
    const campus = Array.from({ length: 8 }, () => 10)
    const pro = Array.from({ length: 8 }, () => 1000)
    const rate = campusPointsToMarket(campus, pro)
    expect(rate).toBeGreaterThan(0)
    expect(rate).toBeLessThan(1000 / 120)
    expect(campusPointsToMarket(campus.slice(1), pro)).toBeNull()
  })

  it('adds a keeper option using the actual round cost on the same chart', async () => {
    db.keeperEligibility.findMany.mockResolvedValue([
      { playerId: 'a', isEligible: true, projectedCostRound: 1 },
      { playerId: 'b', isEligible: true, projectedCostRound: 4 },
    ])
    const grade = createFootballTradeFormatGrader({ ...league, type: 'keeper' })!
    expect(await grade(neutral(), chart, assets)).toMatchObject({ graded: true, giveValue: 500, getValue: 755, basis: expect.stringContaining('Cost to keep: Alpha, round 1; Beta, round 4.') })
    expect(db.keeperEligibility.findMany).toHaveBeenCalledOnce()
    // Native costs are kept for today only: a finished trade is graded on player value, and says keeper costs are not in it.
    const past = await grade(neutral(), chart, assets, '2026-10-01T00:00:00Z')
    expect(past).toMatchObject({ graded: true, giveValue: 500, getValue: 500, basis: expect.stringContaining('leaves out what each player costs to keep') })
  })

  // Owner, 2026-12-02: a keeper deal carrying a pick or FAAB was withheld ("cannot be priced on the keeper option scale").
  it('grades a keeper deal that carries a pick and FAAB: they keep their chart value, with no keeper option added', async () => {
    db.keeperEligibility.findMany.mockResolvedValue([
      { playerId: 'a', isEligible: true, projectedCostRound: 1 },
      { playerId: 'b', isEligible: true, projectedCostRound: 4 },
    ])
    const withExtras: TradeAssetInput[] = [assets[0]!, { kind: 'pick', year: 2027, round: 2 }, assets[1]!, { kind: 'faab', amount: 20 }]
    const priced: TradeGradeLine[] = [
      lines[0]!,
      { side: 'give', name: '2027 2nd', marketValue: 300, leagueValue: 300, assetKind: 'pick' },
      lines[1]!,
      { side: 'get', name: 'FAAB $20', marketValue: 360, leagueValue: 360, assetKind: 'faab' },
    ]
    const view = gradeTrade({
      giveValue: 800, getValue: 860, giveMarket: 800, getMarket: 860, unpriced: 0,
      giveCount: 2, getCount: 2, basis: 'Chart', scoringApplied: true, needApplied: false, needGap: null, lines: priced, moves: [],
    })
    const out = await createFootballTradeFormatGrader({ ...league, type: 'keeper' })!(view, chart, withExtras)
    // Alpha 500 (no surplus over a round-1 cost) + the pick's 300; Beta 755 with his option + the FAAB's 360.
    expect(out).toMatchObject({ graded: true, giveValue: 800, getValue: 1115 })
    expect(out.graded && out.lines.map((l) => l.leagueValue)).toEqual([500, 300, 755, 360])
  })

  it('counts each contract against the league’s going rate, over the years left on it', async () => {
    db.playerContract.findMany.mockResolvedValue([
      { playerId: 'a', salary: 20, yearSigned: 2026, yearsTotal: 1, source: 'rookie' },
      { playerId: 'b', salary: 40, yearSigned: 2026, yearsTotal: 1, source: 'rookie' },
      ...Array.from({ length: 5 }, (_, i) => ({
        playerId: 'anchor-' + i, salary: 100 - 2 * i, yearSigned: 2026, yearsTotal: 1, source: 'startup_auction',
      })),
    ])
    const grade = createFootballTradeFormatGrader({ ...league, type: 'salary_cap' })!
    // Going rate: $1 per 10 points. A 500 player is fairly paid $50, so $20 saves 300 and $40 saves 100, for one of five seasons.
    const oneYear = 1 / (1 + 0.85 + 0.85 ** 2 + 0.85 ** 3 + 0.85 ** 4)
    const out = await grade(neutral(), chart, assets)
    expect(out).toMatchObject({ graded: true, giveMarket: 500, getMarket: 500, basis: expect.stringContaining('going rate') })
    expect(out.graded && out.lines.map((l) => l.leagueValue)).toEqual([expect.closeTo(500 + 300 * oneYear, 4), expect.closeTo(500 + 100 * oneYear, 4)])
  })

  it('a long cheap contract is worth more than a short one, and an overpaid player is worth less, down to nothing', async () => {
    const anchors = Array.from({ length: 5 }, (_, i) => ({
      playerId: 'anchor-' + i, salary: 100 - 2 * i, yearSigned: 2026, yearsTotal: 1, source: 'startup_auction',
    }))
    const withDeals = async (a: { salary: number; yearsTotal: number }, b: { salary: number; yearsTotal: number }) => {
      db.playerContract.findMany.mockResolvedValue([
        { playerId: 'a', yearSigned: 2026, source: 'free_agency', ...a }, { playerId: 'b', yearSigned: 2026, source: 'free_agency', ...b }, ...anchors,
      ])
      const out = await createFootballTradeFormatGrader({ ...league, type: 'salary_cap' })!(neutral(), chart, assets)
      if (!out.graded) throw new Error(out.reason)
      return out.lines.map((l) => l.leagueValue!)
    }
    const [short, long] = await withDeals({ salary: 5, yearsTotal: 1 }, { salary: 5, yearsTotal: 4 })
    expect(long).toBeGreaterThan(short!)
    const [fair, overpaid] = await withDeals({ salary: 50, yearsTotal: 3 }, { salary: 70, yearsTotal: 5 })
    expect(fair).toBeCloseTo(500, 4)
    expect(overpaid).toBeCloseTo(300, 4)
    expect((await withDeals({ salary: 50, yearsTotal: 3 }, { salary: 150, yearsTotal: 5 }))[1]).toBe(0)
  })

  it('🛑 with no keeper costs or salaries on file the deal is still graded, on player value, and says so', async () => {
    db.keeperEligibility.findMany.mockResolvedValue([])
    db.playerContract.findMany.mockResolvedValue([])
    expect(await createFootballTradeFormatGrader({ ...league, type: 'keeper' })!(neutral(), chart, assets))
      .toMatchObject({ graded: true, giveValue: 500, basis: expect.stringContaining('keeper costs are not on file') })
    expect(await createFootballTradeFormatGrader({ ...league, type: 'salary_cap' })!(neutral(), chart, assets))
      .toMatchObject({ graded: true, giveValue: 500, basis: expect.stringContaining('salaries are not on file') })
  })

  it('one missing contract leaves salaries out for both teams', async () => {
    db.playerContract.findMany.mockResolvedValue([
      { playerId: 'a', salary: 5, yearSigned: 2026, yearsTotal: 3, source: 'startup_auction' },
      ...Array.from({ length: 5 }, (_, i) => ({ playerId: 'anchor-' + i, salary: 100, yearSigned: 2026, yearsTotal: 1, source: 'startup_auction' })),
    ])
    expect(await createFootballTradeFormatGrader({ ...league, type: 'salary_cap' })!(neutral(), chart, assets))
      .toMatchObject({ graded: true, giveValue: 500, getValue: 500, basis: expect.stringContaining('No contract is on file for Beta') })
  })

  describe('an imported keeper league', () => {
    const imported = { ...league, platform: 'sleeper', type: 'keeper' }
    const fact = (playerId: string, season: number, round: number, extra: Record<string, unknown> = {}) => ({ playerId, season, round, metadata: extra })
    /** Five players kept at the same round, so the rule is measured; `a` was a round-1 pick and `b` a round-4 pick. */
    const drafts = (...own: ReturnType<typeof fact>[]) => [
      ...['k1', 'k2', 'k3', 'k4', 'k5'].flatMap((id, i) => [fact(id, 2025, i + 5), fact(id, 2026, i + 5, { isKeeper: true })]), ...own,
    ]
    const dec = () => new Date('2026-12-01T00:00:00Z')
    const gradeOn = (type = imported, now = dec) => createFootballTradeFormatGrader(type, undefined, undefined, now)!

    it('an unknown cost that cannot change the letter does not stop the grade', async () => {
      db.draftFact.findMany.mockResolvedValue(drafts(fact('a', 2026, 1)))
      // Beta was a waiver pickup. He is worth ten times Alpha, so his keeper cost cannot change who wins.
      const priced: TradeGradeLine[] = [{ ...lines[0]!, leagueValue: 50, marketValue: 50 }, lines[1]!]
      const view = gradeTrade({ giveValue: 50, getValue: 500, giveMarket: 50, getMarket: 500, unpriced: 0, giveCount: 1, getCount: 1,
        basis: 'Chart', scoringApplied: true, needApplied: false, needGap: null, lines: priced, moves: [] })
      expect(await gradeOn()(view, chart, assets)).toMatchObject({ graded: true, basis: expect.stringContaining('the letter is the same whatever it is') })
    })

    it('an unknown cost that could change the letter leaves keeper value out for BOTH teams', async () => {
      db.draftFact.findMany.mockResolvedValue(drafts(fact('a', 2026, 4)))
      const out = await gradeOn()(neutral(), chart, assets)
      expect(out).toMatchObject({ graded: true, giveValue: 500, getValue: 500, basis: expect.stringContaining('The cost to keep Beta is not on file, so keeper value is left out for both teams') })
    })

    it('an auction league keeps at last season’s price plus its raise', async () => {
      const buy = (playerId: string, season: number, auctionAmount: number, isKeeper = false) => fact(playerId, season, 1, { auctionAmount, isKeeper })
      db.draftFact.findMany.mockResolvedValue([
        ...['k1', 'k2', 'k3', 'k4', 'k5'].flatMap((id, i) => [buy(id, 2025, 10 + i), buy(id, 2026, 15 + i, true)]),
        // 24 open buys at $1 per 20 points of value; Alpha and Beta were bought too, Beta cheaply.
        ...Array.from({ length: 24 }, (_, i) => buy('anchor-' + i, 2026, (1000 - i * 20) / 20)),
        buy('a', 2026, 20), buy('b', 2026, 5),
      ])
      const out = await gradeOn()(neutral(), chart, assets)
      if (!out.graded) throw new Error(out.reason)
      // $949 bought 19,480 points, 20.5 a dollar. Alpha costs $25 (513): nothing left over. Beta costs $10 (205): 295 left, at 85%.
      expect(out.lines.map((l) => Math.round(l.leagueValue!))).toEqual([500, 751])
      expect(out.basis).toMatch(/last season’s price plus \$5 \(from its own 2026 auction\)/)
      expect(out.basis).toContain('Cost to keep: Alpha, $25; Beta, $10.')
    })

    it('on a dynasty chart the later seasons are not counted twice', async () => {
      db.draftFact.findMany.mockResolvedValue(drafts(fact('a', 2026, 4), fact('b', 2026, 1)))
      const dynasty = { ...chart, chartIsDynasty: true, fcPlayers: chart.fcPlayers.map((p) => ({ ...p, redraftValue: p.value })) } as LeagueTradeChart
      const out = await gradeOn()(neutral(), dynasty, assets)
      if (!out.graded) throw new Error(out.reason)
      const [alpha, beta] = out.lines.map((l) => l.leagueValue!)
      expect(alpha).toBeLessThanOrEqual(500) // never above the price that already holds every later season
      expect(beta).toBeLessThan(alpha!) // a round-1 cost eats his later seasons
    })

    it('before the draft, the coming season has to be paid for too', async () => {
      db.draftFact.findMany.mockResolvedValue(drafts(fact('a', 2026, 1), fact('b', 2026, 4)))
      const july = () => new Date('2027-07-15T00:00:00Z')
      const out = await gradeOn(imported, july)(neutral(), chart, assets)
      if (!out.graded) throw new Error(out.reason)
      expect(out.lines.map((l) => Math.round(l.leagueValue!))).toEqual([0, 300])
    })

    it('a finished trade is priced on the draft that had happened by then', async () => {
      const rows = drafts(fact('a', 2025, 4), fact('b', 2025, 4), fact('a', 2026, 1), fact('b', 2026, 4), ...['k1', 'k2', 'k3', 'k4', 'k5'].map((id, i) => fact(id, 2024, i + 5)))
      for (const r of rows) if (r.season === 2025 && r.playerId.startsWith('k')) r.metadata = { isKeeper: true }
      db.draftFact.findMany.mockResolvedValue(rows)
      const grade = gradeOn()
      expect(await grade(neutral(), chart, assets, '2025-11-01T00:00:00Z')).toMatchObject({ graded: true, giveValue: 755, getValue: 755 })
      expect(await grade(neutral(), chart, assets, '2026-11-01T00:00:00Z')).toMatchObject({ graded: true, giveValue: 500, getValue: 755 })
    })

    it('keeps the roster-spot credit and both teams’ own letters', async () => {
      db.draftFact.findMany.mockResolvedValue(drafts(fact('a', 2026, 1), fact('b', 2026, 4)))
      const view = neutral()
      if (!view.graded) throw new Error('unreachable')
      const fit = { giveValue: 600, getValue: 400, percentDiff: -40, moves: [] }
      const out = await gradeOn()({ ...view, rosterFit: fit, partnerFit: { ...fit, giveValue: 400, getValue: 600 } }, chart, assets)
      expect(out).toMatchObject({ graded: true, rosterFit: { giveValue: 600, getValue: 655 }, partnerFit: { giveValue: 655, getValue: 600 } })
    })
  })

  it('an imported Campus-to-Canton league’s rookie picks keep their chart value; a native league’s still name their draft', async () => {
    const withPick: TradeAssetInput[] = [{ kind: 'pick', year: 2027, round: 1 }, assets[1]!]
    expect(await createFootballTradeFormatGrader({ ...league, platform: 'fantrax', type: 'c2c' }, async () => null, async () => null)!(neutral(), chart, withPick))
      .toMatchObject({ graded: true })
    expect(await createFootballTradeFormatGrader({ ...league, type: 'c2c' }, async () => null, async () => null)!(neutral(), chart, withPick))
      .toMatchObject({ graded: false, reason: expect.stringContaining('pick designation') })
  })

  it('separate standings: one letter over both, with each division’s own totals beside it', async () => {
    const evidence = { season: 2026, weeks: 5, separate: true, combinedPick: async () => null, price: () => 40, combinedPrice: () => 900 }
    const grade = createFootballTradeFormatGrader({ ...league, type: 'c2c' }, async () => evidence)!
    const prospect = { ...lines[0]!, valueSource: 'devy_option' as const }
    expect(await grade(neutral([prospect, lines[1]!]), chart, assets)).toMatchObject({
      graded: true, giveValue: 900, getValue: 500,
      divisionImpacts: [{ division: 'Campus', giveValue: 40, getValue: 0 }, { division: 'Canton', giveValue: 0, getValue: 500 }],
    })
    // CONTROL: with no measured rate between the two there is no letter, only the two totals.
    const { combinedPrice: _rate, ...noRate } = evidence
    expect(await createFootballTradeFormatGrader({ ...league, type: 'c2c' }, async () => noRate)!(neutral([prospect, lines[1]!]), chart, assets))
      .toMatchObject({ graded: false, divisionImpacts: [{ division: 'Campus' }, { division: 'Canton' }] })
  })

  it('withholds a Campus-to-Canton grade when a college asset has only a pro option price', async () => {
    const grade = createFootballTradeFormatGrader({ ...league, type: 'c2c' }, async () => null)!
    const prospect = { ...lines[0]!, valueSource: 'devy_option' as const }
    expect(await grade(neutral([prospect, lines[1]!]), chart, assets))
      .toMatchObject({ graded: false, reason: expect.stringContaining('common value scale') })
    expect(await grade(neutral(), chart, assets)).toEqual(neutral())
  })

  it('combines the measured campus production premium with the pro option', async () => {
    const grade = createFootballTradeFormatGrader({ ...league, type: 'c2c' }, async () => ({ season: 2026, weeks: 5, separate: false, combinedPick: async () => null, price: () => 725 }))!
    const prospect = { ...lines[0]!, valueSource: 'devy_option' as const }
    expect(await grade(neutral([prospect, lines[1]!]), chart, assets)).toMatchObject({ graded: true, giveValue: 725, getValue: 500, basis: expect.stringContaining('5 weeks') })
  })
})
