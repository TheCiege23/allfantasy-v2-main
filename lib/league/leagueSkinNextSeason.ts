import type { LeagueSport, Prisma } from '@prisma/client'

import { prisma } from '@/lib/prisma'
import { followsRenewalAutomatically } from '@/lib/league-import/sleeper/followRenewedLeagues'
import { LEAGUE_CUSTOM_SKIN_SETTINGS_KEY, LEAGUE_CUSTOM_SKINS, readLeagueCustomSkin } from '@/lib/league/leagueCustomSkin'

/**
 * An imported league keeps its skin from one season to the next (owner, 2026-12-24).
 *
 * An AllFantasy league renews on the row it has, so it always did. An imported league's new season is a
 * NEW row, written by whichever door it came through, and every one of them starts from the platform's
 * settings. Each calls `withLastSeasonsSkin` when it writes that row for the first time.
 *
 * 🛑 THE FIRST TIME ONLY. Choosing Standard removes the key, so a row without a skin may be one whose
 * commissioner took it off. Looking back on a later sync would put it on again.
 */

export const WEARS_A_SKIN = {
  OR: LEAGUE_CUSTOM_SKINS.map((skin) => ({ settings: { path: [LEAGUE_CUSTOM_SKIN_SETTINGS_KEY], equals: skin } })),
} satisfies Prisma.LeagueWhereInput

export const LEAGUE_COPY_SELECT = {
  userId: true,
  settings: true,
  user: { select: { profile: { select: { sleeperUserId: true } } } },
  teams: { where: { isCommissioner: true }, select: { claimedByUserId: true, platformUserId: true } },
} satisfies Prisma.LeagueSelect

type LeagueCopy = {
  userId: string
  user?: { profile?: { sleeperUserId?: string | null } | null } | null
  teams: Array<{ claimedByUserId: string | null; platformUserId?: string | null }>
}

/**
 * Did the league's own commissioner import this copy? They hold its commissioner team, or nobody is recorded as
 * holding it and it belongs to the Sleeper account they linked: the season job writes teams without holders.
 */
export function isCommissionersCopy(copy: LeagueCopy): boolean {
  const sleeperUserId = copy.user?.profile?.sleeperUserId
  return copy.teams.some((team) =>
    team.claimedByUserId ? team.claimedByUserId === copy.userId : Boolean(sleeperUserId) && team.platformUserId === sleeperUserId,
  )
}

export type NewSeasonRow = {
  /** The row about to be written over, or null when this creates it. */
  existing: { settings?: unknown; leagueVariant?: string | null } | null
  userId: string
  platform: string
  platformLeagueId: string
  /** ESPN numbers each sport's leagues separately, so the id alone can name two. */
  sport: LeagueSport
  season: number
  /** The ids the platform gave this league in earlier seasons, when it says. */
  previousIds?: ReadonlyArray<string | null | undefined>
}

/** `settings`, wearing what the league wore last season when this is the new season's first write. Never throws. */
export async function withLastSeasonsSkin(settings: Record<string, unknown>, row: NewSeasonRow): Promise<Record<string, unknown>> {
  // A career-history row holds results only: nobody could open it to pick a skin, so the full import is the first write.
  const setUp = row.existing != null && row.existing.settings != null && row.existing.leagueVariant !== 'legacy_summary'
  if (setUp || readLeagueCustomSkin(settings)) return settings
  try {
    const platform = row.platform.trim().toLowerCase()
    // ESPN, MFL and Fleaflicker keep one id for good. Yahoo hands last season's league number to somebody else.
    const ids = [...new Set([platform === 'yahoo' ? null : row.platformLeagueId, ...(row.previousIds ?? [])].map((id) => String(id ?? '').trim()))].filter(Boolean)
    if (!ids.length) return settings
    const earlier = {
      platform: { equals: platform, mode: 'insensitive' },
      platformLeagueId: { in: ids },
      sport: row.sport,
      season: { lt: row.season },
    } satisfies Prisma.LeagueWhereInput
    const last = await prisma.league.findFirst({ where: earlier, orderBy: { season: 'desc' }, select: { season: true } })
    if (!last) return settings
    const worn = await prisma.league.findMany({
      where: { ...earlier, season: last.season, ...WEARS_A_SKIN },
      select: LEAGUE_COPY_SELECT,
      orderBy: { createdAt: 'asc' },
      take: 10,
    })

    const own = worn.find((copy) => copy.userId === row.userId)
    const commissioners = worn.find(isCommissionersCopy)
    // Somebody else imported it and the commissioner joined them there.
    const joined = worn.find((copy) => !isCommissionersCopy(copy) && copy.teams.some((team) => team.claimedByUserId))
    /*
     * On Sleeper every copy gets its own next season, and the commissioner's is read across copies
     * (leagueCustomSkinStore.ts); storing it here too would leave this one behind when they change it.
     * Elsewhere the first import of the season is the copy everyone joins, so it takes the league's pick.
     */
    const from = followsRenewalAutomatically(platform) ? own ?? joined : commissioners ?? joined ?? own
    const skin = from ? readLeagueCustomSkin(from.settings) : null
    return skin ? { ...settings, [LEAGUE_CUSTOM_SKIN_SETTINGS_KEY]: skin } : settings
  } catch (error) {
    console.warn('[league-skin] could not read last season\'s skin:', error instanceof Error ? error.message : String(error))
    return settings
  }
}
