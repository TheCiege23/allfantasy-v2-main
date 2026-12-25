/**
 * A pick is an OVERALL spot, not a round (trade engine audit step 3, 2026-12-23). FantasyCalc answers with the same pick
 * rows whatever league size it is asked for, so a 32-team 4th — picks 97-128 — was priced like a 12-team 4th, and a
 * 10-team 2nd (picks 11-20) like picks 13-24. The numbers below are the 1-QB dynasty rows of 2026-12-23.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { leaguePickValue, leagueSizePickNote, livePickValue, priceLeagueTradePick } from '@/lib/trade-value-console/leagueTradePricing'
import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'

const row = (name: string, value: number) => ({ player: { name, position: 'PICK' }, value }) as never
const CHART = [
  row('2027 1st', 2735), row('2027 1st (Early)', 4906), row('2027 1st (Mid)', 3231), row('2027 1st (Late)', 2552),
  row('2027 2nd', 1648), row('2027 2nd (Early)', 2103), row('2027 2nd (Mid)', 1792), row('2027 2nd (Late)', 1501),
  row('2027 3rd', 1059), row('2027 3rd (Early)', 1278), row('2027 3rd (Mid)', 1104), row('2027 3rd (Late)', 977),
  row('2027 4th', 765), row('2027 4th (Early)', 872), row('2027 4th (Mid)', 785), row('2027 4th (Late)', 726),
  row('2028 1st', 2240), row('2028 2nd', 1425), row('2028 3rd', 948), row('2028 4th', 769),
]
const at = (teams: number, round: number, tier: 'early' | 'mid' | 'late' | null = null, year = 2027) => leaguePickValue(CHART, year, round, tier, teams)!
const price = async (teams: number, pick: { year: number; round: number; originalRosterId?: string }, pickSlots: unknown = null) =>
  priceLeagueTradePick(pick, {
    fcPlayers: CHART,
    nflCtx: { asOfDate: '2026-12-23', isSuperFlex: false, numTeams: teams, fantasyCalcPlayers: CHART } as never,
    pickSlots: pickSlots as never,
  })

describe('a pick is worth its overall spot', () => {
  it('[control] a 12-team league still reads the chart’s own rows', () => {
    for (const round of [1, 2, 3, 4, 5]) {
      for (const tier of [null, 'early', 'mid', 'late'] as const) expect(at(12, round, tier)).toBe(livePickValue(CHART, 2027, round, tier))
    }
  })

  it('🛑 reads a chart once however many picks are priced from it, because that work holds the only thread of the server', () => {
    let reads = 0
    const counted = CHART.map((r) => ({ value: (r as { value: number }).value, get player() { reads++; return (r as { player: object }).player } })) as never[]
    const prices = (chart: never[]) => [10, 14, 32].flatMap((teams) =>
      [1, 2, 3, 4, 5].flatMap((round) => [null, 'early' as const].map((tier) => leaguePickValue(chart, 2027, round, tier, teams))))
    expect(prices(counted)).toEqual(prices(CHART))
    expect(reads).toBeLessThanOrEqual(3 * CHART.length)
    // A new chart is read again: nothing is carried over from the one before.
    const dearer = CHART.map((r) => ({ ...(r as object), value: (r as { value: number }).value * 2 })) as never[]
    expect(leaguePickValue(dearer, 2027, 1, null, 32)).toBeGreaterThan(leaguePickValue(CHART, 2027, 1, null, 32)! * 1.9)
  })

  it('🛑 a 32-team 4th is a 9th-to-11th-round pick, not a 4th', () => {
    expect(at(32, 4)).toBeLessThan(200)
    expect(at(32, 4)).toBeGreaterThan(0)
  })

  it('a 32-team 1st covers picks 1-32, so it sits between a 12-team 1st and 3rd', () => {
    // 12 picks at the 1st, 12 at the 2nd, and the early and middle thirds of the 3rd, scaled to its plain price.
    const third = (3 * 1059) / (1278 + 1104 + 977)
    expect(at(32, 1)).toBe(Math.round((12 * 2735 + 12 * 1648 + 4 * (1278 + 1104) * third) / 32))
  })

  it('a 10-team 2nd (picks 11-20) is worth more than a 12-team 2nd (13-24)', () => {
    expect(at(10, 2)).toBeGreaterThan(at(12, 2))
    expect(at(10, 2)).toBeLessThan(at(12, 1))
  })

  it('a 4-team 1st is one of the first four picks, so it is worth more than a 12-team 1st', () => {
    expect(at(4, 1)).toBeGreaterThan(at(12, 1) * 1.2)
    expect(at(4, 4)).toBeGreaterThan(at(12, 2) * 0.95) // picks 13-16
  })

  it('every size keeps early > mid > late, and each round below the one before', () => {
    for (const teams of [4, 6, 8, 10, 14, 16, 18, 20, 24, 32]) {
      for (const round of [1, 2, 3, 4]) {
        // In the smallest leagues a third can sit inside one row of the board, so two may tie.
        const atLeast = teams >= 14 ? 1 : 0
        expect(at(teams, round, 'early') - at(teams, round, 'mid'), `${teams} teams, round ${round}`).toBeGreaterThanOrEqual(atLeast)
        expect(at(teams, round, 'mid') - at(teams, round, 'late'), `${teams} teams, round ${round}`).toBeGreaterThanOrEqual(atLeast)
        expect(at(teams, round), `${teams} teams, round ${round}`).toBeGreaterThan(at(teams, round + 1))
      }
    }
  })

  it('deep in a big league’s draft, a 2028 pick is worth about the same 2027 pick, not twice it', () => {
    // Read off its own 19% shrink instead of the nearest draft’s 28%, the 2028 4th came out about twice the 2027 one.
    expect(at(32, 4, null, 2028)).toBeLessThan(at(32, 4) * 1.05)
  })

  it('the trade’s own pricer uses it, for a plain pick and for one projected from its owner’s finish', async () => {
    expect((await price(32, { year: 2027, round: 4 })).priced.value).toBe(at(32, 4))
    const slots = { draftYear: 2027, oddsByTeam: new Map([['7', { early: 0, mid: 0, late: 1 }]]) }
    const projected = await price(32, { year: 2027, round: 1, originalRosterId: '7' }, slots)
    expect(projected.dataSource).toBe('fantasycalc_pick_projected')
    expect(projected.priced.value).toBe(at(32, 1, 'late'))
    expect(projected.priced.value).toBeLessThan((await price(12, { year: 2027, round: 1, originalRosterId: '7' }, slots)).priced.value)
  })
})

describe('the reason beside the grade', () => {
  it('says which picks the round covers, and nothing in a 12-team league', () => {
    expect(leagueSizePickNote(32, [4, 1, 4])).toBe('Picks are priced by their overall spot: with 32 teams, round 1 is picks 1–32; round 4 is picks 97–128.')
    expect(leagueSizePickNote(12, [1])).toBeNull()
    expect(leagueSizePickNote(32, [])).toBeNull()
  })

  it('reads in Spanish', () => {
    expect(tradeVisualCopy(leagueSizePickNote(32, [1, 4])!, 'es')).toBe(
      'Las selecciones valen según su puesto global: con 32 equipos, la ronda 1 son las selecciones 1–32; la ronda 4 son las selecciones 97–128.')
  })
})
