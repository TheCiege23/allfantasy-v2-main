import 'server-only'

import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { equivalentPlatformLeagueIds } from '@/lib/league-import/samePlatformLeague'
import { readLeagueCustomSkin, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { isCommissionersCopy, LEAGUE_COPY_SELECT, WEARS_A_SKIN } from '@/lib/league/leagueSkinNextSeason'

/**
 * The skin the commissioner picked for a league, whichever copy of the league the viewer opened.
 *
 * WHY THIS IS NOT JUST `readLeagueCustomSkin(league.settings)`: one Sleeper (or Yahoo, ESPN, Fantrax…)
 * league is one `League` row PER IMPORTING USER, and a manager who imported it themselves always lands
 * on their own copy, even from the commissioner's link (lib/core-app/leagueRowAlias.ts). The pick is
 * stored on the commissioner's copy, so without this every one of those managers saw the stock look.
 *
 *   1. A pick on the copy that is open wins, and costs no query.
 *   2. An AllFantasy league has one row, so it stops there.
 *   3. Otherwise: the pick on another copy of the same league and season, but only a copy whose importer
 *      IS that league's commissioner (`isCommissionersCopy`). Any importer may dress their own copy; that
 *      must never reach the rest of the league.
 *
 * Within a season nothing is copied between rows, so taking the skin off takes it off everywhere at once.
 * A new season starts with last season's (leagueSkinNextSeason.ts).
 * Never throws: a skin that cannot be read is no skin.
 */
export type SkinnedLeagueRow = {
  id: string
  platform?: string | null
  platformLeagueId?: string | null
  season?: number | null
  settings?: unknown
}

export async function getPickedLeagueSkin(league: SkinnedLeagueRow | null | undefined): Promise<LeagueCustomSkin | null> {
  if (!league) return null
  const own = readLeagueCustomSkin(league.settings)
  if (own) return own

  const platform = String(league.platform ?? '').trim()
  const platformLeagueId = String(league.platformLeagueId ?? '').trim()
  if (!platform || !platformLeagueId || league.season == null || isNativePlatform(platform.toLowerCase())) return null

  try {
    const copies = await prisma.league.findMany({
      where: {
        id: { not: league.id },
        platform: { equals: platform, mode: 'insensitive' },
        // Two people's Fantrax imports of one league are stored under different ids.
        platformLeagueId: { in: await equivalentPlatformLeagueIds(platform.toLowerCase(), platformLeagueId) },
        season: league.season,
        ...WEARS_A_SKIN,
      },
      select: LEAGUE_COPY_SELECT,
      // Two commissioners with two picks: the league's first import decides, so the look never flips between loads.
      orderBy: { createdAt: 'asc' },
      take: 10,
    })
    const fromCommissioner = copies.find(isCommissionersCopy)
    return fromCommissioner ? readLeagueCustomSkin(fromCommissioner.settings) : null
  } catch {
    return null
  }
}
