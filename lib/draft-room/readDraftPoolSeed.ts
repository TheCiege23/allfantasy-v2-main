import { prisma } from '@/lib/prisma'
import { withAfIntelligence } from '@/lib/core-app/afIntelligenceGate'
import { DRAFT_POOL_MAX_STALE_MS, resolveDraftPoolCacheContext } from './ensureDraftPoolReady'
import { stripPoolEntryFallbacks } from './stripPoolEntryFallbacks'
import { parseRookieFilterState } from './rookieFilterState'

/**
 * For the authorized live page only. Never build a cold pool on the HTML path,
 * cross league/roster scopes or reuse one viewer's gated response for another.
 * A single JSON string keeps React Flight from encoding every stat as a prop.
 */
export async function readDraftPoolSeed(leagueId: string, userId: string, sport: string): Promise<string | null> {
  const { effectiveLeagueTemplate, standardCacheKey } = await resolveDraftPoolCacheContext(leagueId)
  if (effectiveLeagueTemplate.leagueVariant === 'season_tournament' || effectiveLeagueTemplate.hasSeasonTournamentBinding) return null
  // Match the live GET’s stale-while-revalidate window, but require the exact key.
  // The page starts the prewarmer and the client still revalidates on mount.
  const floor = () => Date.now() - DRAFT_POOL_MAX_STALE_MS
  const row = await prisma.draftPoolCache.findFirst({
    where: { leagueId, cacheKey: standardCacheKey, expiresAt: { gt: new Date(floor()) }, entryCount: { gt: 0, lte: 1200 } },
    select: { payload: true, syncedAt: true, expiresAt: true },
  })
  if (!row || row.expiresAt.getTime() <= floor()) return null
  const data = row.payload as Record<string, unknown> | null
  if (!data || data.sport !== sport || data.rosterConfigurationIncomplete ||
      !Array.isArray(data.entries) || !data.entries.length || data.entries.length > 1200 ||
      !data.entries.every(e => e && typeof e.name === 'string' && typeof e.position === 'string')) return null

  const payload = stripPoolEntryFallbacks({
    entries: data.entries, sport, count: data.count, poolType: data.poolType,
    devyConfig: data.devyConfig, c2cConfig: data.c2cConfig, isIdp: data.isIdp,
    rookieFilterState: parseRookieFilterState(data.rookieFilterState),
    meta: { source: 'db-cache', cacheKey: standardCacheKey, cachedAt: row.syncedAt.toISOString(), entryCount: data.entries.length },
  })
  const json = JSON.stringify(await withAfIntelligence(payload, userId))
  return json.length <= 2_000_000 && row.expiresAt.getTime() > floor() ? json : null
}

/** Run beside the session read. A failed probe must leave the authenticated GET available. */
export async function draftPoolSeedWithinBudget(leagueId: string, userId: string, sport: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      readDraftPoolSeed(leagueId, userId, sport),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1800) }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
