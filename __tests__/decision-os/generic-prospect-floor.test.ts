/**
 * The generic-prospect floor (owner, 2026-12-03): a held devy / C2C prospect with no rookie-draft slot, no ADP,
 * no verified rank and no measured cohort no longer withholds the whole grade. He is priced as a generic
 * prospect of his class, conservatively, and the grade says so in one "Estimate:" sentence.
 *
 *   points sports (NBA, NHL, MLB, SOCCER, NCAAB): min(last pick of round 3 in his class's rookie draft,
 *                                                   the lowest value the league's evidence prices any prospect at)
 *   NFL devy / C2C: the lowest measured option value among this league's held prospects at his position
 *
 * Never zero, never above an evidence-backed prospect at his position, and an asset that is not a prospect by
 * its id space still withholds.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  GENERIC_PROSPECT_PICK_ROUND,
  genericProspectFloor,
  gradeSportDynastyDeal,
  lowestEvidencedProspectValue,
  pickDynastyValue,
  youngPlayerPool,
  type DynastyGradedSport,
  type SportDynastyContext,
} from '@/lib/decision-os/trade/sportDynastyValue'
import type { BoardPlayer, SportPointsContext } from '@/lib/decision-os/trade/sportPointsValue'
import { rookieEvidenceFromDrafts } from '@/lib/decision-os/trade/rookieDraftEvidence'
import { applyDevyPricing, devyProspectFloor, heldDevyOptionValue, priceHeldDevyAssets, type HeldDevyPlayer } from '@/lib/decision-os/trade/leagueAssetRules'
import type { PricedAsset } from '@/lib/hybrid-valuation'
import type { TradeAssetInput, TradeConsolePlayerLine } from '@/lib/trade-value-console/types'

const p = (id: string, name: string, perGame: number): BoardPlayer => ({ id, name, position: 'PG', perGame, sampleGames: 60, aliases: [] })
const board: BoardPlayer[] = [p('star', 'Young Star', 50), p('young', 'Young Guard', 40), p('kid', 'Rookie Guard', 26), p('vet', 'Veteran Guard', 40), p('wire', 'Waiver Guard', 18)]
const ages = new Map<string, number>([['star', 20], ['young', 21], ['kid', 19], ['vet', 30], ['wire', 25]])
type Ctx = SportPointsContext & { sport: DynastyGradedSport }
const ctx = (sport: DynastyGradedSport): Ctx => ({
  sport, board,
  replacementByPosition: new Map([['PG', { name: 'Waiver Guard', perGame: 18 }]]),
  window: { season: 2026, seasonLabel: '2026-27', gamesRemaining: 60 },
  scoringBasis: 'league', teams: 4,
})
const dynasty = (over: Partial<SportDynastyContext> = {}): SportDynastyContext => ({
  ages, nextDraftYear: 2027, classYears: new Map([['star', 1], ['young', 1], ['kid', 1], ['vet', 3], ['wire', 4]]), ...over,
})
const vet = { kind: 'player' as const, playerId: 'vet', name: 'Veteran Guard' }

/** The asset each sport recognises as a prospect by its id space. */
const PROSPECT: Record<'NBA' | 'NHL' | 'MLB' | 'SOCCER', TradeAssetInput> = {
  NBA: { kind: 'player', rosterPlayerId: 'espn:ncaab:999', name: 'Unranked Freshman' },
  NHL: { kind: 'player', rosterPlayerId: 'fantrax:junior9', name: 'Junior Nobody' },
  MLB: { kind: 'player', rosterPlayerId: 'fantrax:minors9', name: 'Minors Nobody' },
  SOCCER: { kind: 'player', rosterPlayerId: 'apifootball:999', name: 'Academy Nobody' },
}

const lateRound = (sport: DynastyGradedSport, d: SportDynastyContext) => {
  const pool = youngPlayerPool(ctx(sport), d)
  const at = pickDynastyValue({
    sport, pool, teams: 4, nextDraftYear: d.nextDraftYear,
    pick: { kind: 'pick', year: d.nextDraftYear, round: GENERIC_PROSPECT_PICK_ROUND, overall: GENERIC_PROSPECT_PICK_ROUND * 4 },
  })
  if (!at.ok) throw new Error(at.reason)
  return at.value
}

describe('points sports: a prospect with no evidence gets the floor', () => {
  it.each(['NBA', 'NHL', 'MLB', 'SOCCER'] as const)('%s: graded, never zero, the late round-3 pick, with one Estimate note', (sport) => {
    const d = dynasty()
    const out = gradeSportDynastyDeal({ ctx: ctx(sport), dynasty: d, give: [PROSPECT[sport]], get: [vet] })
    expect(out, JSON.stringify(out)).toMatchObject({ graded: true })
    if (!out.graded) return
    const line = out.lines.find((l) => l.side === 'give')!
    expect(line.valueSource).toBe('pick_curve')
    expect(line.marketValue).toBeGreaterThan(0)
    expect(line.marketValue).toBeCloseTo(Math.round(lateRound(sport, d) * 10) / 10, 6)
    expect(out.basis.match(/Estimate:/g)).toHaveLength(1)
    expect(out.basis).toContain(String((PROSPECT[sport] as { name: string }).name))
    expect(out.basis.slice(out.basis.indexOf('Estimate:'))).not.toContain('—')
  })

  it.each(['NBA', 'NHL', 'MLB', 'SOCCER'] as const)('%s: never above an evidence-backed prospect (capped at the lowest one)', (sport) => {
    // One evidenced prospect, drafted with the very last pick of round 6: below the round-3 floor on its own.
    const evidence = rookieEvidenceFromDrafts([{ teamCount: 4, picks: [{ playerId: 'fantrax:late', playerName: 'Late Pick', overall: 24, round: 6 }] }])
    const d = dynasty({ rookieDraftEvidence: evidence })
    const late = lateRound(sport, d)
    const pool = youngPlayerPool(ctx(sport), d)
    const evidenced = lowestEvidencedProspectValue({ sport, pool, teams: 4, season: 2026, dynasty: d })!
    expect(evidenced).toBeLessThan(late)
    const out = gradeSportDynastyDeal({ ctx: ctx(sport), dynasty: d, give: [PROSPECT[sport]], get: [{ kind: 'player', rosterPlayerId: 'fantrax:late', name: 'Late Pick' }] })
    expect(out, JSON.stringify(out)).toMatchObject({ graded: true })
    if (!out.graded) return
    const floored = out.lines.find((l) => l.side === 'give')!
    const peer = out.lines.find((l) => l.side === 'get')!
    expect(floored.marketValue).toBeGreaterThan(0)
    expect(floored.marketValue!).toBeLessThanOrEqual(peer.marketValue!)
    expect(floored.marketValue).toBeCloseTo(Math.round(evidenced * 10) / 10, 6)
  })

  it('NCAAB devy: a named player with no projection is a prospect there and gets the floor', () => {
    const d = dynasty({ prospectLeague: true })
    const out = gradeSportDynastyDeal({ ctx: ctx('NCAAB'), dynasty: d, give: [{ kind: 'player', name: 'Signed Recruit' }], get: [vet] })
    expect(out, JSON.stringify(out)).toMatchObject({ graded: true })
    if (!out.graded) return
    const line = out.lines.find((l) => l.side === 'give')!
    expect(line.marketValue).toBeGreaterThan(0)
    expect(line.marketValue).toBeCloseTo(Math.round(lateRound('NCAAB', d) * 10) / 10, 6)
    expect(out.basis).toMatch(/Estimate: Signed Recruit has no rookie-draft, ADP or rank evidence/)
  })

  it('NCAAB outside a devy/C2C league, an id that is not a prospect’s, and an ambiguous name all still withhold', () => {
    expect(gradeSportDynastyDeal({ ctx: ctx('NCAAB'), dynasty: dynasty(), give: [{ kind: 'player', name: 'Signed Recruit' }], get: [vet] }))
      .toMatchObject({ graded: false })
    expect(gradeSportDynastyDeal({ ctx: ctx('NHL'), dynasty: dynasty(), give: [{ kind: 'player', rosterPlayerId: 'af:x', name: 'Nobody Known' }], get: [vet] }))
      .toMatchObject({ graded: false })
    const twins: BoardPlayer[] = [...board, p('t1', 'Twin Name', 30), p('t2', 'Twin Name', 31)]
    expect(gradeSportDynastyDeal({ ctx: { ...ctx('NCAAB'), board: twins }, dynasty: dynasty({ prospectLeague: true }), give: [{ kind: 'player', name: 'Twin Name' }], get: [vet] }))
      .toMatchObject({ graded: false })
  })

  it('with no young pool at all there is no scale, so the deal still withholds (never zero)', () => {
    const d = dynasty({ ages: new Map([['vet', 30], ['wire', 25], ['star', 30], ['young', 30], ['kid', 30]]) })
    expect(genericProspectFloor({ sport: 'NHL', pool: [], teams: 4, nextDraftYear: 2027, evidencedLowest: null })).toBeNull()
    expect(gradeSportDynastyDeal({ ctx: ctx('NHL'), dynasty: d, give: [PROSPECT.NHL], get: [vet] })).toMatchObject({ graded: false })
  })

  it('a later class is discounted like a later pick', () => {
    const pool = youngPlayerPool(ctx('NBA'), dynasty())
    const next = genericProspectFloor({ sport: 'NBA', pool, teams: 4, nextDraftYear: 2027, evidencedLowest: null })!
    const later = genericProspectFloor({ sport: 'NBA', pool, teams: 4, nextDraftYear: 2027, draftYear: 2029, evidencedLowest: null })!
    expect(later.draftYear).toBe(2029)
    expect(later.value).toBeLessThan(next.value)
    expect(later.value).toBeGreaterThan(0)
  })
})

describe('NFL devy / C2C: an unmeasured held prospect gets the lowest measured held prospect at his position', () => {
  const held: HeldDevyPlayer[] = [
    { devyPlayerId: 'd1', name: 'Jeremiah Smith', position: 'WR', ppaSeasonTotal: 60, recruitingComposite: 0.9999, recruitingStars: 5, draftEligibleYear: 2027 },
    { devyPlayerId: 'd2', name: 'Ryan Williams', position: 'WR', ppaSeasonTotal: 45, recruitingComposite: 0.98, recruitingStars: 5, draftEligibleYear: 2027 },
    { devyPlayerId: 'd3', name: 'Mystery Receiver', position: 'WR', ppaSeasonTotal: null, recruitingComposite: null, recruitingStars: null, draftEligibleYear: null },
    { devyPlayerId: 'd4', name: 'Lonely Tight End', position: 'TE', ppaSeasonTotal: null, recruitingComposite: null, recruitingStars: null, draftEligibleYear: null },
  ]
  const input = (name: string): TradeAssetInput => ({ kind: 'player', name })
  const line = (name: string) => ({ name, unpriced: true } as TradeConsolePlayerLine)
  const asset = (name: string) => ({ name, type: 'player', value: 0, unpriced: true, assetValue: { marketValue: 0, impactValue: 0, vorpValue: 0, volatility: 0 } } as PricedAsset)
  const measured = ['Jeremiah Smith', 'Ryan Williams'].map((n) => heldDevyOptionValue(held.find((h) => h.name === n)!, 2026).value!)

  it('the floor is the lowest measured WR: never zero, never above either', () => {
    expect(heldDevyOptionValue(held[2]!, 2026).value).toBeNull()
    const floor = devyProspectFloor(held[2]!, held, 2026)!
    expect(floor).toBe(Math.min(...measured))
    expect(floor).toBeGreaterThan(0)
    for (const m of measured) expect(floor).toBeLessThanOrEqual(m)
  })

  it('applyDevyPricing prices him at the floor and names him for the Estimate note; off by default', () => {
    const on = applyDevyPricing({ inputs: [input('Mystery Receiver')], lines: [line('Mystery Receiver')], priced: [asset('Mystery Receiver')], held, currentSeason: 2026, prospectFloor: true })
    expect(on.lines[0]).toMatchObject({ marketValue: Math.min(...measured), dataSource: 'devy-option' })
    expect(on.lines[0]!.unpriced).toBeUndefined()
    expect(on.floored).toEqual(['Mystery Receiver'])
    expect(on.unmeasured).toEqual([])
    const off = applyDevyPricing({ inputs: [input('Mystery Receiver')], lines: [line('Mystery Receiver')], priced: [asset('Mystery Receiver')], held, currentSeason: 2026 })
    expect(off.lines[0]!.unpriced).toBe(true)
    expect(off.floored).toEqual([])
  })

  it('with no measured held prospect at his position he still withholds', () => {
    expect(devyProspectFloor(held[3]!, held, 2026)).toBeNull()
    const out = applyDevyPricing({ inputs: [input('Lonely Tight End')], lines: [line('Lonely Tight End')], priced: [asset('Lonely Tight End')], held, currentSeason: 2026, prospectFloor: true })
    expect(out.lines[0]!.unpriced).toBe(true)
    expect(out.unmeasured).toHaveLength(1)
  })

  it('the evaluator pass gives the same floor', () => {
    const out = priceHeldDevyAssets({ prices: [asset('Mystery Receiver')], held, currentSeason: 2026, prospectFloor: true })
    expect(out.prices[0]).toMatchObject({ value: Math.min(...measured), source: 'devy-option' })
    expect(out.floored).toEqual(['Mystery Receiver'])
  })
})
