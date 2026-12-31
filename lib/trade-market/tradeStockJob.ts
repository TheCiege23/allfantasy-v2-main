import type { PrismaClient } from '@prisma/client'

import { isForeignIdSpace } from '@/lib/core-app/rosterIdSpace'
import { parsePicks } from './pickMarketLearner'
import { buildTradeStock, STOCK_HISTORY_DAYS, type StockDeal, type StockEntry, type StockSide } from './tradeStock'

/**
 * Reads our own finished trades once a day and stores each player's trade stock (`tradeStock.ts`), one small document
 * per kind of league. Rides the nightly market rebuild (`scheduledMarketRecalc.ts`). No provider call, no outside price.
 *
 * ⚠ ONLY LEAGUES THAT SPEAK SLEEPER IDS. Another platform's "6038" is a different man (`isForeignIdSpace`).
 */

const DAY_MS = 24 * 60 * 60 * 1000
const PAGE = 2000
/** A sport whose trades are not split by kind of league. */
export const STOCK_ALL_LEAGUES = 'ALL'
/** A document older than this is not read, so a job that stops shows as no panel, never as an old arrow. */
export const STOCK_MAX_AGE_DAYS = 7

/** `TRADE_STOCK=off` stops the job. The last documents then age out within `STOCK_MAX_AGE_DAYS`. */
export const TRADE_STOCK_ENV = 'TRADE_STOCK'
export function tradeStockOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env[TRADE_STOCK_ENV] ?? '').trim().toLowerCase() !== 'off'
}

export const tradeStockCacheKey = (sport: string, book: string) =>
  `af-trade-market:trade-stock:v1:${sport.trim().toUpperCase()}:${book}`

export type TradeStockDoc = { generatedAt: string; sport: string; book: string; players: Record<string, StockEntry> }

export type StockTradeRow = {
  id: string
  transactionId: string
  platform: string
  sport: string
  tradeDate: Date | null
  leagueFormat: string | null
  isSuperFlex: boolean | null
  playersGiven: unknown
  playersReceived: unknown
  picksGiven: unknown
  picksReceived: unknown
  budgetGiven: number | null
  budgetReceived: number | null
}

const idsOf = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.map((x) => (x == null ? '' : String(x).trim())).filter(Boolean) : []

/**
 * The kind of league, from the columns the market rebuild stamps on every trade (`stampTradeFormats`). Null when it has
 * not been worked out: a trade is left out rather than counted in the wrong kind.
 */
export function stockBookOf(row: Pick<StockTradeRow, 'sport' | 'leagueFormat' | 'isSuperFlex'>): string | null {
  if (row.sport.trim().toUpperCase() !== 'NFL') return STOCK_ALL_LEAGUES
  const format = row.leagueFormat?.trim().toLowerCase()
  if (!format || row.isSuperFlex == null) return null
  const book = format === 'dynasty' || format === 'keeper' ? 'DYNASTY' : format === 'redraft' ? 'REDRAFT' : null
  return book && `${book}:${row.isSuperFlex ? 'SUPERFLEX' : 'ONE_QB'}`
}

type StockGroup = { sport: string; book: string; deals: StockDeal[] }

/** Every trade is stored once per side, and again for each history of the same league: one deal each, three-team trades out. */
export function stockDealsFrom(rows: readonly StockTradeRow[]): Map<string, StockGroup> {
  const byTrade = new Map<string, StockTradeRow[]>()
  for (const r of rows) {
    if (!r.transactionId || !r.tradeDate || isForeignIdSpace(r.platform, r.sport)) continue
    const list = byTrade.get(r.transactionId)
    if (list) list.push(r)
    else byTrade.set(r.transactionId, [r])
  }
  const out = new Map<string, StockGroup>()
  const shape = (r: StockTradeRow) => JSON.stringify([idsOf(r.playersGiven).sort(), idsOf(r.playersReceived).sort()])
  for (const [id, sides] of byTrade) {
    if (new Set(sides.map(shape)).size > 2) continue
    const row = sides.find((r) => stockBookOf(r) != null) ?? sides[0]!
    const book = stockBookOf(row)
    const gave = parsePicks(row.picksGiven)
    const got = parsePicks(row.picksReceived)
    if (!book || !gave || !got) continue
    const side = (players: string[], picks: typeof gave, faab: number | null): StockSide => ({
      players,
      picks: picks.map((p) => [p.season, p.round]),
      faab: Math.max(0, Number(faab ?? 0) || 0),
    })
    const deal: StockDeal = {
      id,
      at: row.tradeDate!.getTime(),
      a: side(idsOf(row.playersGiven), gave, row.budgetGiven),
      b: side(idsOf(row.playersReceived), got, row.budgetReceived),
    }
    if (deal.a.players.length + deal.b.players.length === 0) continue
    const sport = row.sport.trim().toUpperCase()
    const key = `${sport}|${book}`
    const group = out.get(key)
    if (group) group.deals.push(deal)
    else out.set(key, { sport, book, deals: [deal] })
  }
  return out
}

export type TradeStockRun = {
  off?: true
  books: Array<{ sport: string; book: string; trades: number; players: number; up: number; down: number; steady: number }>
}

export async function runTradeStock(prisma: PrismaClient, opts: { now?: Date } = {}): Promise<TradeStockRun> {
  if (!tradeStockOn()) return { off: true, books: [] }
  const now = opts.now ?? new Date()
  const from = new Date(now.getTime() - STOCK_HISTORY_DAYS * DAY_MS)
  const rows: StockTradeRow[] = []
  let cursor: string | undefined
  for (;;) {
    const page = (await prisma.leagueTrade.findMany({
      where: { tradeDate: { gte: from, lte: now } },
      orderBy: { id: 'asc' },
      take: PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true, transactionId: true, platform: true, sport: true, tradeDate: true, leagueFormat: true, isSuperFlex: true,
        playersGiven: true, playersReceived: true, picksGiven: true, picksReceived: true, budgetGiven: true, budgetReceived: true,
      },
    })) as StockTradeRow[]
    rows.push(...page)
    if (page.length < PAGE) break
    cursor = page[page.length - 1]!.id
  }

  const run: TradeStockRun = { books: [] }
  for (const { sport, book, deals } of stockDealsFrom(rows).values()) {
    // Only dynasty football trades can be priced (measured, `tradeStock.ts`). The rest get a count and no direction.
    const stock = await buildTradeStock(deals, { now, priced: sport === 'NFL' && book.startsWith('DYNASTY:') })
    const doc: TradeStockDoc = { generatedAt: now.toISOString(), sport, book, players: Object.fromEntries(stock) }
    const cacheKey = tradeStockCacheKey(sport, book)
    const expiresAt = new Date(now.getTime() + STOCK_MAX_AGE_DAYS * DAY_MS)
    await prisma.sportsDataCache.upsert({
      where: { cacheKey },
      create: { cacheKey, expiresAt, data: doc as unknown as object },
      update: { expiresAt, data: doc as unknown as object },
    })
    const count = (m: StockEntry['move']) => [...stock.values()].filter((e) => e.move === m).length
    run.books.push({
      sport, book, trades: deals.length, players: stock.size,
      up: count('up'), down: count('down'), steady: count('steady'),
    })
  }
  return run
}
