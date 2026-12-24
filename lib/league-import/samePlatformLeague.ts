import 'server-only'

import { prisma } from '@/lib/prisma'
import { parseYahooLeagueKey, undatedYahooLeagueKey } from './yahoo/yahooLeagueIdentity'

/** The season and sport a league number belongs to. Read by Yahoo alone; see below. */
export type PlatformLeagueScope = { season?: number | null; sport?: string | null }

/**
 * Every `League.platformLeagueId` that names the SAME provider league as this one.
 *
 * For most providers that is the id itself: Sleeper, ESPN and the rest store the provider's own league
 * id. Fantrax does not. `League.platformLeagueId` for a Fantrax league is the uuid of the
 * `FantraxLeague` snapshot row, and each account (and each "which team is yours?" choice) gets its
 * own row, so two imports of one Fantrax league never shared an id.
 *
 * 🛑 That is why "one copy per league" never applied to Fantrax. Every "is this league already
 * here?" lookup compared `platformLeagueId`, found nothing, and created a whole new copy. Production,
 * 2026-11-22: five Fantrax leagues held 18 copies between them (one 180-team league six times, across
 * three accounts). The provider's real id is `FantraxLeague.sourceLeagueId`; snapshots sharing it,
 * in the same season, are the same league.
 *
 * A snapshot with no `sourceLeagueId` (a CSV-era upload) cannot be matched to anything and answers
 * with its own id alone. Any read failure does the same, so a lookup problem costs a duplicate, never
 * a wrong join.
 *
 * ⚠ YAHOO HAS TWO SPELLINGS OF ONE LEAGUE, and needs `scope` to compare them: a pasted league is stored
 * as `nfl.l.<number>` and a connected one as `470.l.<number>` (`yahoo/yahooLeagueIdentity.ts`). Yahoo
 * reuses the number in every sport and season, so a caller that does not say which gets the id alone.
 */
export async function equivalentPlatformLeagueIds(
  provider: string,
  platformLeagueId: string,
  scope?: PlatformLeagueScope,
): Promise<string[]> {
  if (provider === 'yahoo') return equivalentYahooLeagueIds(platformLeagueId, scope)
  if (provider !== 'fantrax' || !platformLeagueId) return [platformLeagueId]
  try {
    const snapshot = await prisma.fantraxLeague.findUnique({
      where: { id: platformLeagueId },
      select: { sourceLeagueId: true, season: true },
    })
    const sourceLeagueId = snapshot?.sourceLeagueId?.trim()
    if (!snapshot || !sourceLeagueId) return [platformLeagueId]
    const siblings = await prisma.fantraxLeague.findMany({
      where: { sourceLeagueId, season: snapshot.season },
      select: { id: true },
    })
    return [...new Set([platformLeagueId, ...siblings.map((row) => row.id)])]
  } catch {
    return [platformLeagueId]
  }
}

/**
 * A dated key's undated spelling can be written down. An undated key's dated one cannot (the game number
 * is Yahoo's), so it is read off a copy of the same league, season and sport that is already stored.
 */
async function equivalentYahooLeagueIds(platformLeagueId: string, scope?: PlatformLeagueScope): Promise<string[]> {
  const key = parseYahooLeagueKey(platformLeagueId)
  const sport = scope?.sport?.trim().toUpperCase()
  const season = scope?.season
  if (!key || !sport || typeof season !== 'number' || !Number.isFinite(season)) return [platformLeagueId]

  const undated = undatedYahooLeagueKey(sport, key.number)
  if (key.dated) return [platformLeagueId, undated]
  // `nba.l.5` on an NFL import: the key and the import disagree about the sport, so neither is trusted.
  if (platformLeagueId.trim().toLowerCase() !== undated) return [platformLeagueId]
  try {
    const stored = await prisma.league.findMany({
      where: { platform: 'yahoo', season, sport: sport as never, platformLeagueId: { endsWith: `.l.${key.number}` } },
      select: { platformLeagueId: true },
      distinct: ['platformLeagueId'],
    })
    const dated = stored
      .map((row) => row.platformLeagueId)
      .filter((id) => {
        const other = parseYahooLeagueKey(id)
        return other?.dated === true && other.number === key.number
      })
    // One sport and season has one Yahoo game. Two would mean a stored season is wrong, so join neither.
    return dated.length === 1 ? [platformLeagueId, dated[0]!] : [platformLeagueId]
  } catch {
    return [platformLeagueId]
  }
}

/**
 * The `platformLeagueId` condition for an "is this league already here?" query: the plain id when it
 * is the only one (every provider but Fantrax and Yahoo, and a Fantrax league imported once), an `in`
 * list when the same league is stored under several.
 */
export async function platformLeagueIdWhere(
  provider: string,
  platformLeagueId: string,
  scope?: PlatformLeagueScope,
): Promise<string | { in: string[] }> {
  const ids = await equivalentPlatformLeagueIds(provider, platformLeagueId, scope)
  return ids.length > 1 ? { in: ids } : platformLeagueId
}
