import { prisma } from '@/lib/prisma'
import { STOCK_ALL_LEAGUES, STOCK_MAX_AGE_DAYS, tradeStockCacheKey, type TradeStockDoc } from './tradeStockJob'

/**
 * One player's trade stock for his card, from the document the nightly job stored (`tradeStockJob.ts`).
 *
 * TOTALS ONLY. No trade, league or manager is in the document: the card once showed trades out of other people's
 * private leagues and that was closed on purpose (`loadTrades` in `lib/core-app/playerCard.ts`).
 */

export type PlayerTradeStock = {
  /** Null: not enough recent trades to say, or a kind of league we cannot price. Never read as "no change". */
  move: 'up' | 'down' | 'steady' | null
  /** Finished trades in the last twelve weeks. */
  trades: number
  sport: string
  /** `DYNASTY:SUPERFLEX`…, or `ALL` for a sport not split by kind of league. */
  book: string
}

const DAY_MS = 24 * 60 * 60 * 1000
const MEMO_MS = 10 * 60 * 1000
const memo = new Map<string, { at: number; doc: Promise<TradeStockDoc | null> }>()
export const clearTradeStockMemo = () => memo.clear()

async function readDoc(cacheKey: string, now: number): Promise<TradeStockDoc | null> {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { data: true } })
  const doc = (row?.data ?? null) as TradeStockDoc | null
  const at = doc?.players ? Date.parse(doc.generatedAt) : NaN
  return Number.isFinite(at) && now - at <= STOCK_MAX_AGE_DAYS * DAY_MS ? doc : null
}

export async function loadPlayerTradeStock(args: {
  sport: string
  sleeperId: string | null | undefined
  /** The kind of league the card's price is in. Football only. */
  book: { format: string; qbFormat: string }
}): Promise<PlayerTradeStock | null> {
  const id = args.sleeperId?.trim()
  if (!id) return null
  const sport = args.sport.trim().toUpperCase()
  const book = sport === 'NFL' ? `${args.book.format}:${args.book.qbFormat}` : STOCK_ALL_LEAGUES
  const key = tradeStockCacheKey(sport, book)
  const now = Date.now()
  let hit = memo.get(key)
  if (!hit || now - hit.at > MEMO_MS) {
    // Bounded by the kinds of league there are, but a caller's sport is free text.
    if (memo.size > 40) memo.clear()
    hit = { at: now, doc: readDoc(key, now) }
    memo.set(key, hit)
    // A failed read is tried again by the next card, not remembered for ten minutes.
    hit.doc.catch(() => memo.delete(key))
  }
  const doc = await hit.doc
  const entry = doc && Object.prototype.hasOwnProperty.call(doc.players, id) ? doc.players[id] : undefined
  return entry ? { move: entry.move ?? null, trades: entry.trades, sport, book } : null
}
