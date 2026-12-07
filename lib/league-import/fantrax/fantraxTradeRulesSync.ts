import 'server-only'

import { prisma } from '@/lib/prisma'
import { fantraxTradeRulesCacheKey, parseFantraxCategoryRulesSummary } from './fantraxCategoryRulesSummary'
import type { FantraxLeagueInfo } from './fantraxApi'

async function fetchFantraxCategoryRulesSummary(sourceLeagueId: string, info: FantraxLeagueInfo) {
  if (!/^[A-Za-z0-9]{5,64}$/.test(sourceLeagueId)) return null
  const url = new URL('https://www.fantrax.com/newui/fantasy/leagueRulesSummary.go')
  url.searchParams.set('leagueId', sourceLeagueId)
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return null
    const html = await response.text()
    if (html.length > 1_000_000 || !/League Rules Summary/i.test(html) || !html.includes('Lineup changes are executed')) return null
    return parseFantraxCategoryRulesSummary(html, info)
  } catch {
    return null
  }
}

export async function syncFantraxTradeRules(sourceLeagueId: string, season: number, info: FantraxLeagueInfo, now: Date) {
  if (Number(info.seasonYear) !== season || !/ROTI|CATEGOR|^(H2H|HEAD_TO_HEAD)_POINTS/i.test(String(info.scoringSystem?.type))) return
  const cacheKey = fantraxTradeRulesCacheKey(sourceLeagueId, season)
  const existing = await prisma.sportsDataCache.findUnique({ where: { cacheKey }, select: { expiresAt: true } })
  if (existing && existing.expiresAt.getTime() > now.getTime() + 6 * 3600_000) return
  const data = await fetchFantraxCategoryRulesSummary(sourceLeagueId, info)
  if (!data) return
  const expiresAt = new Date(now.getTime() + 24 * 3600_000)
  await prisma.sportsDataCache.upsert({ where: { cacheKey }, update: { data, expiresAt }, create: { cacheKey, data, expiresAt } })
}
