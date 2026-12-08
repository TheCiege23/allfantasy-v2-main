import 'server-only'
import type { PrismaClient } from '@prisma/client'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { officialMlbSeasonCacheKey, parsePublishedMlbSchedule } from '@/lib/sports-data/officialSurvivorScoringSchedule'

const hour = 3600_000

/** Refreshes a verified season snapshot for tournament publication. Called by the game stats cron. */
export async function syncOfficialMlbSchedule(db: PrismaClient, season: number, now: Date) {
  const cacheKey = officialMlbSeasonCacheKey(season)
  const cached = await db.sportsDataCache.findUnique({ where: { cacheKey }, select: { expiresAt: true } })
  // A successful sync is valid for 48 hours. Refresh after its first day.
  if (cached && cached.expiresAt.getTime() - now.getTime() > 24 * hour) return { season, status: 'cached' }

  const url = new URL('https://statsapi.mlb.com/api/v1/schedule')
  url.search = new URLSearchParams({ sportId: '1', gameType: 'R', season: String(season) }).toString()
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
  if (!response.ok) throw new Error('The official MLB schedule is unavailable.')
  const games = parsePublishedMlbSchedule(await response.json(), season)
  const data = toPrismaJsonInput({ source: 'mlb_statsapi', games, verifiedAt: now.toISOString() })
  const expiresAt = new Date(now.getTime() + 48 * hour)
  await db.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, data, expiresAt }, update: { data, expiresAt } })
  return { season, status: 'updated', games: games.length }
}
