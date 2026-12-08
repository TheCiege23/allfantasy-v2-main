import { describe, expect, it, vi } from 'vitest'
import { gradeTrade } from '@/lib/decision-os/trade/tradeGrade'
import type { FantasyCalcPlayer } from '@/lib/fantasycalc'
import { resolveAssets } from '@/lib/trade-value-console/leagueTradePricing'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'

vi.mock('@/lib/data/players', () => ({ getPlayer: vi.fn(async () => null), searchPlayers: vi.fn(async () => []) }))
vi.mock('@/lib/shared-services/player-identity/PlayerIdentityResolver', () => ({ resolvePlayer: vi.fn(async () => null) }))
vi.mock('@/lib/player-analytics', () => ({ getPlayerAnalytics: vi.fn(async () => null) }))

const row = (name: string, sleeperId: string, position: string, maybeTeam: string, value: number, redraftValue = value) =>
  ({ player: { name, sleeperId, position, maybeTeam }, value, redraftValue }) as FantasyCalcPlayer

const yahoo = (name: string, position: string, team: string, id = '125') =>
  ({ kind: 'player', name, providerIdentity: { provider: 'yahoo', id, position, team } }) satisfies TradeAssetInput

const redraft = [row('Jonathan Taylor', '6813', 'RB', 'IND', 5006)]
const price = (asset: TradeAssetInput, extra: Partial<Parameters<typeof resolveAssets>[1]['nflCtx']> = {}, fcPlayers = redraft) =>
  resolveAssets([asset], { effectiveSport: 'NFL', waiverBudget: 100, dataGaps: [], fcPlayers, resolveEnrichmentIds: false,
    nflCtx: { asOfDate: new Date().toISOString().slice(0, 10), isSuperFlex: false, fantasyCalcPlayers: fcPlayers, ...extra } })

describe('Yahoo completed trade pricing', () => {
  it('prices the verified chart athlete regardless of a colliding Yahoo ID', async () => {
    const asset = yahoo('Jonathan Taylor', 'RB', 'IND', '12545')
    const market = [...redraft, row('Tyler Shough', '12545', 'QB', 'NO', 930)]
    const result = await price(asset, {}, market)
    expect(result.unresolved).toEqual([])
    expect(result.priced[0]).toMatchObject({ name: 'Jonathan Taylor', value: 5006 })
    expect((await price(yahoo('Jonathan Taylor', 'RB', 'HOU'), {}, market)).unresolved).toEqual(['Jonathan Taylor'])
    expect((await price(asset, {}, [...market, row('Jonathan Taylor', '999', 'RB', 'IND', 10)])).unresolved).toEqual(['Jonathan Taylor'])
  })

  it('uses the existing defense price only for a verified club with a defense slot', async () => {
    expect((await price(yahoo('Falcons', 'DEF', 'ATL'), { yahooDefenseValue: 280 })).priced[0])
      .toMatchObject({ name: 'Atlanta Falcons', source: 'dst-flat', value: 280 })
    expect((await price(yahoo('Falcons', 'DEF', 'ATL'))).priced[0]).toMatchObject({ unpriced: true })
    expect((await price(yahoo('Falcons', 'DEF', 'BUF'), { yahooDefenseValue: 280 })).unresolved).toEqual(['Falcons'])
  })

  it('uses explicit redraft zero and withholds a missing quote or an incompatible positive quote', async () => {
    const shough = yahoo('Tyler Shough', 'QB', 'NO')
    const priceWithCompanion = (quote: number) => price(shough, {
      yahooRedraftCompanion: async () => [row('Tyler Shough', '12545', 'QB', 'NO', 2500, quote)],
    })
    const zero = await priceWithCompanion(0)
    expect(zero.yahooRedraftZeros).toEqual(['Tyler Shough'])
    expect(zero.priced[0]).toMatchObject({ value: 0, source: 'fantasycalc' })
    expect((await priceWithCompanion(400)).priced[0]).toMatchObject({ unpriced: true })
    expect((await price(shough, { yahooRedraftCompanion: async () => [] })).unresolved).toEqual(['Tyler Shough'])
  })

  it('accepts one verified zero side while still refusing missing prices and two zero sides', () => {
    const deal = { giveValue: 5006, getValue: 0, giveMarket: 5006, getMarket: 0, unpriced: 0, giveCount: 1,
      getCount: 1, basis: 'Redraft', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [] }
    expect(gradeTrade(deal).graded).toBe(false)
    expect(gradeTrade({ ...deal, marketZeroSide: 'get' })).toMatchObject({ graded: true, letter: 'F', partnerLetter: 'A' })
    expect(gradeTrade({ ...deal, marketZeroSide: 'get', unpriced: 1 }).graded).toBe(false)
    expect(gradeTrade({ ...deal, marketZeroSide: 'get', giveValue: 0, giveMarket: 0 }).graded).toBe(false)
  })
})
