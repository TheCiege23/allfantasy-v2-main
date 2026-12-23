// @vitest-environment node
/**
 * Keeper cost in the trade evaluator (2026-09-28): read from the league's own drafts, priced only
 * where the league's rule is MEASURED, and shown BESIDE the grade — never in the letter.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  MIN_MEASURED_KEEPERS,
  draftedIdForName,
  keeperCostsBySleeperId,
  keeperCostsFromDrafts,
  measureKeeperCostRule,
  measureKeeperPriceRule,
  type KeeperDraftPick,
} from '@/lib/keeper/importedKeeperCost'
import { loadTradeKeeperCosts, roundCostOnChart } from '@/lib/keeper/tradeKeeperCosts'
import { keeperCostsViewFor } from '@/components/trade-evaluator/KeeperCostNote'

const pick = (playerId: string, season: number, round: number, isKeeper = false): KeeperDraftPick => ({ playerId, season, round, isKeeper })

/** A league whose 2026 keepers each sit at the round they went in 2025 — the same-round rule. */
function sameRoundLeague(keepers = 6): KeeperDraftPick[] {
  const out: KeeperDraftPick[] = []
  for (let i = 0; i < keepers; i++) {
    out.push(pick(`k${i}`, 2025, 3 + i))
    out.push(pick(`k${i}`, 2026, 3 + i, true))
  }
  out.push(pick('fresh', 2026, 11)) // drafted fresh this season
  out.push(pick('gone', 2025, 2)) // drafted last season, not this one
  return out
}

describe('auction keeper prices, and a draft that flags no keepers', () => {
  const buy = (playerId: string, season: number, price: number, isKeeper = false) => ({ playerId, season, round: 1, isKeeper, price })
  const auction = (raise: number, kept = 6) => [
    ...Array.from({ length: kept }, (_, i) => [buy(`k${i}`, 2025, 10 + i), buy(`k${i}`, 2026, 10 + i + raise, true)]).flat(),
    ...Array.from({ length: 24 }, (_, i) => buy(`open${i}`, 2026, 5 + i)),
  ]

  it('measures the league’s own raise', () => {
    expect(measureKeeperPriceRule(auction(5))).toEqual({ season: 2026, raise: 5, measured: 6, agreeing: 6 })
    expect(measureKeeperPriceRule(auction(2))).toMatchObject({ raise: 2 })
  })

  it('assumes nothing from too few keepers, mixed raises or a snake draft', () => {
    expect(measureKeeperPriceRule(auction(5, MIN_MEASURED_KEEPERS - 1))).toBeNull()
    const mixed = auction(5).map((p, i) => (p.isKeeper ? { ...p, price: p.price + i } : p))
    expect(measureKeeperPriceRule(mixed)).toBeNull()
    expect(measureKeeperPriceRule(sameRoundLeague())).toBeNull()
  })

  it('next season costs what he went for plus the raise, and open buys leave the keepers out', () => {
    const costs = keeperCostsFromDrafts(auction(5), 2026)
    if (!costs.ok || costs.by !== 'price') throw new Error('expected prices')
    expect(costs.byId.get('open3')).toEqual({ price: 13 })
    expect(costs.byId.get('k0')).toEqual({ price: 20 })
    expect(costs.openBuys).toHaveLength(24)
  })

  it('reads the rule from the newest earlier draft when this one flags no keepers', () => {
    const flagged = sameRoundLeague().map((p) => ({ ...p, season: p.season - 1 }))
    const now = [{ playerId: 'z', season: 2026, round: 9, isKeeper: false }]
    expect(measureKeeperCostRule([...flagged, ...now])).toMatchObject({ rule: 'same_round', season: 2026, measuredIn: 2025 })
    const costs = keeperCostsFromDrafts([...flagged, ...now], 2026)
    expect(costs.ok && costs.byId.get('z')).toEqual({ round: 9 })
  })

  it('CONTROL: an older draft is never used as this season’s costs', () => {
    expect(keeperCostsFromDrafts(sameRoundLeague(), 2027)).toMatchObject({ ok: false, reason: expect.stringMatching(/2027 draft is not on file/) })
  })
})

describe('measureKeeperCostRule', () => {
  it('measures the same-round rule from the league’s own flagged keepers', () => {
    expect(measureKeeperCostRule(sameRoundLeague())).toEqual({ rule: 'same_round', season: 2026, measured: 6, agreeing: 6 })
  })

  it('does not assume a rule from too few keepers', () => {
    const r = measureKeeperCostRule(sameRoundLeague(MIN_MEASURED_KEEPERS - 1))
    expect(r.rule).toBeNull()
    expect(r.rule === null && r.reason).toMatch(/too few/)
  })

  it('does not price a league that keeps at a different round — a guessed rule prints a wrong round', () => {
    const picks = sameRoundLeague().map((p) => (p.season === 2026 && p.isKeeper ? { ...p, round: p.round - 1 } : p))
    const r = measureKeeperCostRule(picks)
    expect(r.rule).toBeNull()
    expect(r.rule === null && r.reason).toMatch(/does not keep players at the round they were drafted \(0 of 6/)
  })

  it('says so when no keeper is flagged — which is every league until the draft is re-synced', () => {
    const r = measureKeeperCostRule(sameRoundLeague().map((p) => ({ ...p, isKeeper: false })))
    expect(r.rule === null && r.reason).toMatch(/No keepers are flagged in this league's 2026 draft/)
  })

  it('has nothing to measure without a draft', () => {
    expect(measureKeeperCostRule([]).rule).toBeNull()
  })
})

describe('keeperCostsBySleeperId / draftedIdForName', () => {
  it('costs every player in THIS season’s draft at his round, kept or fresh — and nobody else', () => {
    const picks = sameRoundLeague()
    const costs = keeperCostsBySleeperId(picks, measureKeeperCostRule(picks))
    expect(costs.get('k0')).toEqual({ costRound: 3, keptThisSeason: true })
    expect(costs.get('fresh')).toEqual({ costRound: 11, keptThisSeason: false })
    expect(costs.has('gone')).toBe(false)
  })

  it('costs nothing under an unmeasured rule', () => {
    expect(keeperCostsBySleeperId(sameRoundLeague(2), measureKeeperCostRule(sameRoundLeague(2))).size).toBe(0)
  })

  it('pins a name only to the ONE drafted player who carries it', () => {
    const drafted = new Map([['a', 1], ['b', 1]])
    expect(draftedIdForName(['x', 'a'], drafted)).toBe('a')
    expect(draftedIdForName(['a', 'b'], drafted)).toBeNull()
    expect(draftedIdForName(['x'], drafted)).toBeNull()
  })
})

/** A chart, highest first: the 1st player 10,000, then 50 less per rank. */
const CHART = Array.from({ length: 300 }, (_, i) => 10000 - 50 * i)

describe('roundCostOnChart — what a keeper round buys, on the grade’s own chart', () => {
  it('is the player at the round’s middle overall pick', () => {
    // 12 teams, a 3rd: overall pick round(24 + 6.5) = 31 → the 31st player, 10,000 − 30×50.
    expect(roundCostOnChart(3, 12, CHART)).toBe(8500)
    expect(roundCostOnChart(1, 10, CHART)).toBe(CHART[5]) // round(5.5) = 6th player
  })

  it('has no price past the end of the chart, or without a round or a team count', () => {
    expect(roundCostOnChart(30, 12, CHART)).toBeNull()
    expect(roundCostOnChart(0, 12, CHART)).toBeNull()
    expect(roundCostOnChart(3, 1, CHART)).toBeNull()
  })
})

describe('loadTradeKeeperCosts', () => {
  const deps = (leagueType: string | null, picks: KeeperDraftPick[], leagueSize: number | null = 12) => ({
    loadLeague: vi.fn(async () => ({ settings: {}, leagueType, leagueSize })),
    loadPicks: vi.fn(async () => picks),
    loadChartValues: vi.fn(async () => CHART),
  })
  const players = [
    { name: 'Kept Receiver', value: 9000, candidateIds: ['k0'] },
    { name: 'Waiver Guy', value: 900, candidateIds: ['nobody'] },
  ]

  it('prices the cost round on the grade’s chart and states the surplus in the same units', async () => {
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players }, deps('keeper', sameRoundLeague()))
    expect(out.applies).toBe(true)
    if (!out.applies) return
    expect(out.lines).toHaveLength(1)
    expect(out.lines[0]).toMatchObject({ name: 'Kept Receiver', costRound: 3, keptThisSeason: true, costValue: 8500 })
    expect(out.lines[0]!.surplusShare).toBeCloseTo(500 / 9000, 6)
    expect(out.lines[0]!.sentence).toBe(
      'Kept Receiver keeps at a 3rd next season (he was kept at a 3rd this season). He is worth 9,000; a 3rd here buys about 8,500 (the 31st player on the same chart), so keeping him is worth 500 more than the pick.',
    )
    expect(out.notOnFile).toEqual(['Waiver Guy'])
  })

  /**
   * 🛑 THE FIRST VERSION PRICED THE ROUND AS A DYNASTY ROOKIE PICK (a first at 950 units), so a
   * 3rd cost a few hundred and nearly every keeper read as a bargain. A 3rd in a 12-team keeper
   * league buys the ~31st player on the league's own chart.
   */
  it('never prices a keeper round as a rookie pick', async () => {
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players }, deps('keeper', sameRoundLeague()))
    expect(out.applies && out.lines[0]!.costValue).toBeGreaterThan(5000)
  })

  it('says an underwater keeper costs more than he is worth — the share floors at 0', async () => {
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players: [{ name: 'Kept Receiver', value: 6000, candidateIds: ['k0'] }] }, deps('keeper', sameRoundLeague()))
    expect(out.applies && out.lines[0]!.surplusShare).toBe(0)
    expect(out.applies && out.lines[0]!.sentence).toMatch(/keeping him costs 2,500 more than he is worth\.$/)
  })

  it('states the round without a surplus when the grade has no value for him', async () => {
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players: [{ name: 'Kept Receiver', value: null, candidateIds: ['k0'] }] }, deps('keeper', sameRoundLeague()))
    expect(out.applies && out.lines[0]!.sentence).toBe('Kept Receiver keeps at a 3rd next season (he was kept at a 3rd this season).')
    expect(out.applies && out.lines[0]!.surplusShare).toBeNull()
  })

  it('does not read the chart without the league’s team count', async () => {
    const d = deps('keeper', sameRoundLeague(), null)
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players }, d)
    expect(d.loadChartValues).not.toHaveBeenCalled()
    expect(out.applies && out.lines[0]!.costValue).toBeNull()
  })

  it('reads nothing past the league row outside a keeper league', async () => {
    const d = deps('redraft', sameRoundLeague())
    expect(await loadTradeKeeperCosts({ leagueId: 'L', players }, d)).toEqual({ applies: false })
    expect(d.loadPicks).not.toHaveBeenCalled()
  })

  it('says why nothing is priced when the league’s rule is not measured', async () => {
    const out = await loadTradeKeeperCosts({ leagueId: 'L', players }, deps('keeper', sameRoundLeague(1)))
    expect(out.applies && out.note).toMatch(/^Keeper cost not priced: Only 1 flagged keeper/)
    expect(out.applies && out.lines).toEqual([])
  })

  it('never throws — an unreadable keeper note is absent, not an error on the grade', async () => {
    const failing = { loadLeague: vi.fn(async () => { throw new Error('db down') }), loadPicks: vi.fn(), loadChartValues: vi.fn() }
    expect(await loadTradeKeeperCosts({ leagueId: 'L', players }, failing as never)).toEqual({ applies: false })
  })
})

describe('the page view', () => {
  it('renders nothing outside a keeper league, or when there is nothing to say', () => {
    expect(keeperCostsViewFor({ keeperCosts: { applies: false } })).toBeNull()
    expect(keeperCostsViewFor({})).toBeNull()
    expect(keeperCostsViewFor({ keeperCosts: { applies: true, lines: [], notOnFile: ['x'], note: null } })).toBeNull()
  })

  it('carries the lines and the unmeasured-rule note', () => {
    expect(keeperCostsViewFor({ keeperCosts: { applies: true, lines: [{ name: 'A', sentence: 's' }], notOnFile: [], note: null } }))
      .toEqual({ lines: [{ name: 'A', sentence: 's' }], notOnFile: [], note: null })
    expect(keeperCostsViewFor({ keeperCosts: { applies: true, note: 'Keeper cost not priced: x.' } })?.note).toBe('Keeper cost not priced: x.')
  })
})

describe('the trade-evaluator route', () => {
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/trade-evaluator/route.ts'), 'utf8').replace(/\r\n/g, '\n')
  const leagueGrade = route.slice(route.indexOf('async function evaluateLeagueOffer('), route.indexOf('async function renderLeagueOffer('))
  const leagueResponse = route.slice(route.indexOf('async function renderLeagueOffer('), route.indexOf('export const POST'))
  const legacyGrade = route.slice(route.indexOf('const evaluationReceiptPromise:'), route.indexOf('const oneGradePayload'))

  it('returns keeper cost beside the grade, from the league the grade uses', () => {
    expect(route).toMatch(/evaluateLeagueOffer\(data, evaluationLeagueId, userId\)/)
    expect(route).toMatch(/return leagueResponse\(evaluationLeagueId, scopedOffer\)/)
    expect(leagueGrade).toMatch(/evaluateTrade\(\{[\s\S]*?\bleagueId,/)
    expect(leagueResponse).toMatch(/loadTradeKeeperCosts\(\{\s*leagueId,/)
    expect(leagueResponse).toMatch(/\bkeeperCosts,/)
    expect(legacyGrade).toMatch(/leagueId: evaluationLeagueId/)
    expect(route).toMatch(/const leagueId = evaluationLeagueId\s*\n\s*if \(!leagueId\) return \{ applies: false \}/)
    expect(route).toMatch(/keeperCosts: await keeperCostsPromise/)
  })

  /** Each player's value is the one grade's (its receipt), never the route's dynasty-chart first pass. */
  it('values each player at the one grade’s number', () => {
    expect(leagueResponse).toMatch(/const players = receipt\.assets\.filter/)
    expect(leagueResponse).toMatch(/value: asset\.marketValue,/)
    expect(route).toMatch(/const receipt = await evaluationReceiptPromise\.catch\(\(\) => null\)/)
    expect(route).toMatch(/value: gradeValueByName\.get\(p\.name\.toLowerCase\(\)\.trim\(\)\) \?\? null,/)
    expect(route).not.toMatch(/loadTradeKeeperCosts\([\s\S]{0,400}value: p\.value/)
  })

  /** 🛑 Beside, not in: nothing keeper-related may reach the one grade's inputs. */
  it('keeps keeper cost out of the letter', () => {
    for (const gradePath of [leagueGrade, legacyGrade]) {
      expect(gradePath).toMatch(/evaluateTrade\(/)
      expect(gradePath).not.toMatch(/keeper/i)
    }
  })
})

/*
 * The bar is two thirds (owner's decision, 2026-11-20; it was 0.7). A production league sat at 24 of
 * 35 keepers at their drafted round, 69%, with the rest bumped later by same-round clashes.
 */
describe('the same-round bar is two thirds', () => {
  const league = (agreeing: number, total: number) => {
    const picks: Array<{ playerId: string; season: number; round: number; isKeeper: boolean }> = []
    for (let i = 0; i < total; i++) {
      picks.push({ playerId: `p${i}`, season: 2025, round: 5, isKeeper: false })
      picks.push({ playerId: `p${i}`, season: 2026, round: i < agreeing ? 5 : 8, isKeeper: true })
    }
    return picks
  }
  it('24 of 35 is measured as same-round; 23 of 35 is not', () => {
    expect(measureKeeperCostRule(league(24, 35))).toEqual({ rule: 'same_round', season: 2026, measured: 35, agreeing: 24 })
    expect(measureKeeperCostRule(league(23, 35))).toMatchObject({ rule: null, measured: 35, agreeing: 23 })
  })
  it('exactly two thirds counts', () => {
    expect(measureKeeperCostRule(league(4, 6))).toMatchObject({ rule: 'same_round' })
  })
})
