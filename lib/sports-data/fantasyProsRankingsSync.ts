import 'server-only'

import { prisma } from '@/lib/prisma'
import { currentScheduleSeason } from '@/lib/sports-data/riSeasonSchedule'
import { fantasyProsFeedRejection, fantasyProsRankingsCacheKey, parseFantasyProsRankings,
  type FantasyProsResult } from '@/lib/decision-os/trade/fantasyProsMarket'

const baseUrl = 'https://api.fantasypros.com/public/v2/json'

/** This path serves a commercial app. A personal/free public API key is insufficient. */
export async function fetchFantasyProsRankings(sport: string, season: number, fetcher: typeof fetch = fetch): Promise<FantasyProsResult> {
  const rejection = fantasyProsFeedRejection(sport, season)
  if (rejection) return { status: rejection }
  const token = process.env.FANTASYPROS_API_KEY!.trim()
  const url = new URL(`${baseUrl}/${sport.toLowerCase()}/${season}/rankings`)
  url.searchParams.set('rankstats', 'true')
  try {
    const result = await fetcher(url, { headers: { Accept: 'application/json', 'x-api-key': token }, redirect: 'error',
      next: { revalidate: 900 }, signal: AbortSignal.timeout(2500) })
    if (!result.ok) return { status: 'unavailable' }
    const rows = parseFantasyProsRankings(await result.json(), sport, season)
    return rows?.length ? { status: 'available', rows } : { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

export async function syncFantasyProsRankings(now: Date) {
  const sports = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF'] as const
  return Promise.all(sports.map(async (sport) => {
    const season = sport === 'MLB' ? now.getUTCFullYear() : currentScheduleSeason(now)
    const disabled = fantasyProsFeedRejection(sport, season)
    if (disabled) return { sport, status: disabled }
    try {
      const cacheKey = fantasyProsRankingsCacheKey(sport, season)
      const existing = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { expiresAt: true } })
      if (existing && existing.expiresAt.getTime() > now.getTime() + 6 * 3600_000) return { sport, status: 'current' }
      const result = await fetchFantasyProsRankings(sport, season)
      if (result.status !== 'available') return { sport, status: result.status }
      const expiresAt = new Date(now.getTime() + 12 * 3600_000)
      const data = result.rows
      await prisma.sportsDataCache.upsert({ where: { cacheKey }, create: { cacheKey, expiresAt, data }, update: { expiresAt, data } })
      return { sport, status: 'refreshed' }
    } catch {
      return { sport, status: 'unavailable' }
    }
  }))
}
