import 'server-only'

import { prisma } from '@/lib/prisma'
import { z } from 'zod'
import type { PendingProviderTrade } from './scanPendingSleeperTrades'

const key = (leagueId: string, userId: string) => 'yahoo-open-offers:' + leagueId + ':' + userId
const expiresIn = 5 * 60_000
const teamKey = z.string().regex(/^(?:\d{1,4}|[a-z]{2,8})\.l\.\d{1,14}\.t\.\d{1,6}$/i)
// Yahoo's own key, or the id our rosters store for a player we identified (`declaredSleeperId.ts`,
// `declaredRollingInsightsId.ts`).
const asset = z.object({ playerId: z.string().regex(
  /^(?:(?:\d{1,4}|[a-z]{2,8})\.p\.\d{1,14}|sleeper:[a-z0-9]{1,14}|rolling_insights:\d{1,14})$/i) })
const offer = z.object({
  transactionId: z.string().min(1).max(128),
  viewerRosterExternalId: teamKey,
  counterpartyRosterExternalId: teamKey,
  proposedAt: z.string().nullable(),
  assetsGiven: z.array(asset).max(64),
  assetsReceived: z.array(asset).max(64),
})

export async function saveYahooOfferReviewCache(leagueId: string, userId: string, trades: PendingProviderTrade[], now: Date) {
  const rows = trades.slice(0, 100).flatMap((trade) => {
    const parsed = offer.safeParse(trade)
    return parsed.success && trade.provider === 'yahoo' ? [parsed.data] : []
  })
  const cacheKey = key(leagueId, userId)
  const expiresAt = new Date(now.getTime() + expiresIn)
  await prisma.sportsDataCache.upsert({ where: { cacheKey },
    create: { cacheKey, expiresAt, data: rows }, update: { expiresAt, data: rows } })
}

export async function readYahooOfferForReview(leagueId: string, userId: string, transactionId: string, now: Date) {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: key(leagueId, userId) },
    select: { data: true, expiresAt: true } })
  if (!row || row.expiresAt <= now || !Array.isArray(row.data)) return null
  const matches = row.data.flatMap((value) => {
    const parsed = offer.safeParse(value)
    return parsed.success && parsed.data.transactionId === transactionId ? [parsed.data] : []
  })
  return matches.length === 1 ? matches[0]! : null
}
