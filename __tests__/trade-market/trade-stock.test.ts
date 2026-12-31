import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { findUnique } } }))

import { applyPlayerCardDepth } from '@/lib/core-app/playerCardDepth'
import { missingMessages } from '@/lib/i18n/messages'
import { tradeStockMessages, tradeStockButton, tradeStockWords } from '@/lib/core-app/tradeStockCopy'
import {
  buildTradeStock,
  MOVE_MIN_TRADES,
  priceFromTrades,
  STOCK_COUNT_DAYS,
  STOCK_MIN_TRADES,
  type StockDeal,
} from '@/lib/trade-market/tradeStock'
import {
  runTradeStock,
  stockBookOf,
  stockDealsFrom,
  tradeStockCacheKey,
  type StockTradeRow,
  type TradeStockDoc,
} from '@/lib/trade-market/tradeStockJob'
import { clearTradeStockMemo, loadPlayerTradeStock } from '@/lib/trade-market/tradeStockRead'
import { runScheduledMarketRecalc } from '@/lib/trade-market/scheduledMarketRecalc'

/**
 * Trade stock (owner, 2026-12-30): which way a player is moving, from trades finished on AllFantasy and nothing else.
 */

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-30T12:00:00Z')
const at = (daysAgo: number) => NOW.getTime() - daysAgo * DAY

let seq = 0
const deal = (daysAgo: number, a: string[], b: string[], over: Partial<StockDeal> = {}): StockDeal => ({
  id: `t${++seq}`,
  at: at(daysAgo),
  a: { players: a, picks: [], faab: 0 },
  b: { players: b, picks: [], faab: 0 },
  ...over,
})

/**
 * A market where every player is worth what `worth` says on the day: each trade is one player for a pile of `coin`
 * players of the same total. `star` goes from 2 coins to 4 across the window; the others do not move.
 */
function market(starThen: number, starNow: number): StockDeal[] {
  const deals: StockDeal[] = []
  const coins = Array.from({ length: 8 }, (_, i) => `coin${i}`)
  let c = 0
  const pile = (n: number) => Array.from({ length: n }, () => coins[c++ % coins.length]!)
  for (let d = 160; d >= 0; d -= 1) {
    deals.push(deal(d, ['star'], pile(d > 45 ? starThen : starNow)))
    deals.push(deal(d, ['same'], pile(3)))
    deals.push(deal(d, [coins[c % 8]!], [coins[(c + 1 + (d % 6)) % 8]!]))
  }
  return deals
}

describe('the calculation', () => {
  it('prices everybody from the trades alone: three-for-one says three times as much', async () => {
    const p = await priceFromTrades(market(3, 3), NOW.getTime(), 45)
    const ratio = Math.exp(p.log.get('Psame')! - p.log.get('Pcoin1')!)
    expect(ratio).toBeGreaterThan(2.5)
    expect(ratio).toBeLessThan(3.5)
  })

  it('a player who now costs twice as much is up, one who costs half is down, and nobody else moves', async () => {
    const up = await buildTradeStock(market(2, 4), { now: NOW, priced: true })
    expect(up.get('star')?.move).toBe('up')
    expect(up.get('same')?.move).toBe('steady')
    const down = await buildTradeStock(market(4, 2), { now: NOW, priced: true })
    expect(down.get('star')?.move).toBe('down')
    expect(down.get('same')?.move).toBe('steady')
  })

  it('too few recent trades: a count and NO direction, which is not the same as steady', async () => {
    const few = [...market(3, 3), ...[5, 20, 40, 70, 100].map((d) => deal(d, ['quiet'], ['coin1']))]
    const s = await buildTradeStock(few, { now: NOW, priced: true })
    // Four of the five fall inside the twelve weeks counted on the card.
    expect(s.get('quiet')).toEqual({ trades: 4, last: at(5) })
    expect(5).toBeLessThan(MOVE_MIN_TRADES)
  })

  it('one or two trades say nothing at all, so a private deal is never pointed at', async () => {
    const s = await buildTradeStock([deal(3, ['lone'], ['x']), deal(9, ['lone'], ['y'])], { now: NOW, priced: true })
    expect(STOCK_MIN_TRADES).toBe(3)
    expect(s.has('lone')).toBe(false)
  })

  it('a kind of league that cannot be priced never gets a direction, however many trades there are', async () => {
    const s = await buildTradeStock(market(2, 4), { now: NOW, priced: false })
    expect(s.get('star')!.trades).toBe(STOCK_COUNT_DAYS + 1)
    expect([...s.values()].some((e) => e.move !== undefined)).toBe(false)
  })

  it('🛑 reads no outside price: FantasyCalc\'s terms do not allow a rising-and-falling feature built on its values', () => {
    for (const f of ['tradeStock.ts', 'tradeStockJob.ts', 'tradeStockRead.ts']) {
      const code = readFileSync(`lib/trade-market/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      expect(code, f).not.toMatch(/fantasycalc|playerValueSnapshot|pickListPrice|formatMarkets/i)
    }
  })
})

const row = (over: Partial<StockTradeRow>): StockTradeRow => ({
  id: `r${++seq}`, transactionId: 'tx', platform: 'sleeper', sport: 'nfl', tradeDate: new Date(at(4)), leagueFormat: 'dynasty', isSuperFlex: true,
  playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [], budgetGiven: null, budgetReceived: null, ...over,
})

describe('which trades are used', () => {
  it('a trade stored once per side, and again for a second copy of the league, is ONE deal', () => {
    const groups = stockDealsFrom([
      row({}), row({ playersGiven: ['2'], playersReceived: ['1'] }),
      row({ historyId: 'other' } as never), row({ playersGiven: ['2'], playersReceived: ['1'] }),
    ])
    expect(groups.get('NFL|DYNASTY:SUPERFLEX')!.deals).toHaveLength(1)
  })

  it('three teams, ids from another platform, an unknown kind of league and an unreadable pick are left out', () => {
    expect(stockDealsFrom([row({}), row({ playersGiven: ['2'], playersReceived: ['3'] }), row({ playersGiven: ['3'], playersReceived: ['1'] })]).size).toBe(0)
    expect(stockDealsFrom([row({ platform: 'mfl' })]).size).toBe(0)
    expect(stockDealsFrom([row({ leagueFormat: null })]).size).toBe(0)
    expect(stockDealsFrom([row({ picksGiven: ['1.01'] })]).size).toBe(0)
    expect(stockDealsFrom([row({ playersGiven: [], playersReceived: [], picksGiven: [{ season: 2027, round: 1 }] })]).size).toBe(0)
  })

  it('each football trade is counted in its own kind of league; other sports are one group each', () => {
    expect(stockBookOf({ sport: 'nfl', leagueFormat: 'keeper', isSuperFlex: false })).toBe('DYNASTY:ONE_QB')
    expect(stockBookOf({ sport: 'NFL', leagueFormat: 'redraft', isSuperFlex: true })).toBe('REDRAFT:SUPERFLEX')
    expect(stockBookOf({ sport: 'nfl', leagueFormat: 'dynasty', isSuperFlex: null })).toBeNull()
    expect(stockBookOf({ sport: 'nba', leagueFormat: null, isSuperFlex: null })).toBe('ALL')
  })
})

describe('the nightly job', () => {
  const saved = () => {
    const upsert = vi.fn(async (_: { where: { cacheKey: string }; create: { data: TradeStockDoc; expiresAt: Date } }) => ({}))
    const rows = Array.from({ length: 4 }, (_, i) => row({ transactionId: `n${i}`, sport: 'nba', leagueFormat: 'dynasty', playersGiven: ['7'], playersReceived: [`${i + 20}`] }))
    const findMany = vi.fn(async () => rows)
    return { prisma: { leagueTrade: { findMany }, sportsDataCache: { upsert } } as never, upsert, findMany }
  }

  it('stores one small document per kind of league, holding totals only', async () => {
    const { prisma, upsert, findMany } = saved()
    const run = await runTradeStock(prisma, { now: NOW })
    expect(findMany).toHaveBeenCalledTimes(1)
    expect(run.books).toEqual([{ sport: 'NBA', book: 'ALL', trades: 4, players: 1, up: 0, down: 0, steady: 0 }])
    const { where, create } = upsert.mock.calls[0]![0]
    expect(where.cacheKey).toBe(tradeStockCacheKey('nba', 'ALL'))
    // No league, manager, trade id or other player: only his own count and the last date.
    expect(create.data).toEqual({ generatedAt: NOW.toISOString(), sport: 'NBA', book: 'ALL', players: { '7': { trades: 4, last: at(4) } } })
  })

  it('TRADE_STOCK=off reads and writes nothing', async () => {
    vi.stubEnv('TRADE_STOCK', 'off')
    const { prisma, upsert, findMany } = saved()
    expect(await runTradeStock(prisma, { now: NOW })).toEqual({ off: true, books: [] })
    expect(findMany).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('rides the market rebuild, and a failure costs the rebuild nothing', async () => {
    const recalc = vi.fn(async () => ({ books: [], lineup: { factors: [] }, lineupWritten: false, tradesUsed: 0, tradesStamped: 0, skipped: {} }))
    const base = { now: NOW, recalc: recalc as never, writeLineup: vi.fn() as never, stampAll: vi.fn(async () => null) as never, faabBackfill: vi.fn(async () => null) as never, boardSports: vi.fn(async () => null) as never, holdout: vi.fn(async () => null) as never }
    const tradeStock = vi.fn(async () => ({ books: [] }))
    expect((await runScheduledMarketRecalc({} as never, { ...base, tradeStock: tradeStock as never })).tradeStock).toEqual({ books: [] })
    expect(tradeStock).toHaveBeenCalledWith(expect.anything(), { now: NOW })
    const broken = await runScheduledMarketRecalc({} as never, { ...base, tradeStock: vi.fn(async () => { throw new Error('timeout') }) as never })
    expect(broken.tradeStock).toBeNull()
    expect(broken.books).toEqual([])
  })
})

describe('the card\'s read', () => {
  const doc = (over: Partial<TradeStockDoc> = {}) => ({ data: { generatedAt: new Date().toISOString(), sport: 'NFL', book: 'DYNASTY:SUPERFLEX', players: { '9': { trades: 52, last: 1, move: 'up' }, '8': { trades: 5, last: 1 } }, ...over } })
  const book = { format: 'DYNASTY', qbFormat: 'SUPERFLEX' }
  beforeEach(() => {
    clearTradeStockMemo()
    findUnique.mockReset()
  })

  it('his own line, in the kind of league the card is priced in, and one read for many cards', async () => {
    findUnique.mockResolvedValue(doc())
    expect(await loadPlayerTradeStock({ sport: 'nfl', sleeperId: '9', book })).toEqual({ move: 'up', trades: 52, sport: 'NFL', book: 'DYNASTY:SUPERFLEX' })
    expect(await loadPlayerTradeStock({ sport: 'NFL', sleeperId: '8', book })).toMatchObject({ move: null, trades: 5 })
    expect(await loadPlayerTradeStock({ sport: 'NFL', sleeperId: 'constructor', book })).toBeNull()
    expect(findUnique).toHaveBeenCalledTimes(1)
    expect(findUnique.mock.calls[0]![0].where.cacheKey).toBe(tradeStockCacheKey('NFL', 'DYNASTY:SUPERFLEX'))
  })

  it('a document more than a week old is not read: a stopped job shows no panel, never an old arrow', async () => {
    findUnique.mockResolvedValue(doc({ generatedAt: new Date(Date.now() - 8 * DAY).toISOString() }))
    expect(await loadPlayerTradeStock({ sport: 'NFL', sleeperId: '9', book })).toBeNull()
  })

  it('nothing stored, no id, and a failed read that the next card tries again', async () => {
    expect(await loadPlayerTradeStock({ sport: 'NFL', sleeperId: null, book })).toBeNull()
    findUnique.mockRejectedValueOnce(new Error('down'))
    await expect(loadPlayerTradeStock({ sport: 'NFL', sleeperId: '9', book })).rejects.toThrow('down')
    findUnique.mockResolvedValueOnce(null)
    expect(await loadPlayerTradeStock({ sport: 'NFL', sleeperId: '9', book })).toBeNull()
    expect(findUnique).toHaveBeenCalledTimes(2)
  })

  it('free on every card: the AF Pro lock leaves it, and still takes the trades', () => {
    const tradeStock = { move: 'up' as const, trades: 52, sport: 'NFL', book: 'DYNASTY:SUPERFLEX' }
    const locked = applyPlayerCardDepth({ tradeStock, market: { available: false, reason: '' }, league: null } as never, { unlocked: false, planName: 'AF Pro' } as never)
    expect(locked.tradeStock).toEqual(tradeStock)
    expect(locked.trades.available).toBe(false)
  })
})

describe('the words', () => {
  const s = (move: 'up' | 'down' | 'steady' | null, over = {}) => ({ move, trades: 52, sport: 'NFL', book: 'DYNASTY:SUPERFLEX', ...over })

  it('a direction, the reason, and how many trades it rests on, with no size', () => {
    expect(tradeStockWords(s('up'), 'en')).toEqual({
      title: 'Trade stock', headline: 'Rising', line: 'Managers pay more than they did two months ago.', basis: '52 trades in the last 12 weeks, in dynasty superflex leagues.',
    })
    expect(tradeStockWords(s('down'), 'en').headline).toBe('Falling')
    expect(tradeStockWords(s('steady'), 'en').headline).toBe('No big move')
    for (const m of ['up', 'down', 'steady'] as const) for (const lang of ['en', 'es']) expect(JSON.stringify(tradeStockWords(s(m), lang))).not.toMatch(/%/)
  })

  it('too few says so where we do call a direction, and is a plain count where we never do', () => {
    expect(tradeStockWords(s(null, { trades: 5 }), 'en')).toMatchObject({ headline: '5 trades', line: 'Too few yet to say if the price is rising or falling.' })
    expect(tradeStockWords({ move: null, trades: 6, sport: 'NBA', book: 'ALL' }, 'en')).toEqual({
      title: 'Trade stock', headline: '6 trades', line: null, basis: 'Finished in the last 12 weeks, in NBA leagues.',
    })
    expect(tradeStockWords(s(null, { book: 'REDRAFT:ONE_QB' }), 'en').line).toBeNull()
  })

  it('Spanish has every state in Spanish', () => {
    expect(tradeStockWords(s('up'), 'es-MX')).toEqual({
      title: 'Tendencia en intercambios', headline: 'Al alza', line: 'Los mánagers pagan más que hace dos meses.', basis: '52 intercambios en las últimas 12 semanas, en ligas dinastía superflex.',
    })
    expect(tradeStockWords({ move: null, trades: 6, sport: 'NBA', book: 'ALL' }, 'es').basis).toBe('Cerrados en las últimas 12 semanas, en ligas de NBA.')
  })

  it('the button says whose trades it opens', () => {
    expect(tradeStockButton(false, 'en')).toBe("See your leagues' trades")
    expect(tradeStockButton(true, 'en')).toBe("See this league's trades")
    expect(tradeStockButton(true, 'es')).toBe('Ver los de esta liga')
    expect(missingMessages(tradeStockMessages, 'es')).toEqual([])
  })
})
