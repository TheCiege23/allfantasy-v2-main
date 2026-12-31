import type { Prisma } from '@prisma/client'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'

/**
 * Instant injury alerts for leagues hosted here in the NBA, the NHL, men's college basketball and MLB.
 *
 * A hosted league in these sports stores the Rolling Insights number as the player id
 * (`leagueIdentityColumns` in lib/player-identity/externalIdNamespace.ts is the rule). The alert lookups
 * asked only for Sleeper, CFBD and Fantrax ids, so they found nobody: measured 2026-12-30, 0 of 1,950
 * hosted roster spots, against 1,933 that hold this number (744 of 744 in baseball).
 *
 * 🛑 THE NUMBER ALONE IS NOT A PERSON. It needs both of these, and each has a real counterexample:
 *   - THE SPORT. Every hosted NBA and MLB player's number is also somebody in another sport. The callers' own
 *     `sport` predicate does this; never use this match without it.
 *   - A LEAGUE HOSTED HERE. `redraft_roster_players` holds imported leagues too, and 1,247 spots in
 *     Sleeper-imported NBA leagues hold a Sleeper id that is a different NBA player's number here.
 *
 * NFL is absent on purpose: hosted NFL rosters hold Sleeper ids, and 305 of those numbers are another NFL
 * player's Rolling Insights number.
 *
 * This list also decides which sports take an alert before sending it (`claimPlayerNews`), so a sport added here
 * is covered against a second alert from the 15-minute news check at the same time.
 */
const HOSTED_ALERT_SPORTS: ReadonlySet<string> = new Set(['NBA', 'NHL', 'NCAAB', 'MLB'])

export function isHostedAlertSport(sport: string | null | undefined): boolean {
  return HOSTED_ALERT_SPORTS.has(String(sport ?? '').trim().toUpperCase())
}

/**
 * A league hosted here, as a `where`. The same list as `isNativePlatform`.
 *
 * 🛑 ASK FOR IT IN THE QUERY, NEVER AFTERWARDS. `redraft_roster_players` holds every imported league too: a star
 * has over 1,100 rows there and at most 5 are hosted. A search that took the first 500 and then kept the hosted
 * ones could miss the hosted managers of 75 players by name and 214 by id (production, 2026-12-31).
 */
export const HOSTED_LEAGUE = {
  platform: { in: [...NATIVE_PLATFORMS], mode: 'insensitive' },
} satisfies Prisma.LeagueWhereInput

/** The hosted-league half of "does this roster spot hold him", or null when this sport does not use it. */
export function hostedRosterSpotWhere(identity: {
  sport: string
  rollingInsightsId: string | null
}): Prisma.RedraftRosterPlayerWhereInput | null {
  const playerId = identity.rollingInsightsId?.trim()
  if (!playerId || !isHostedAlertSport(identity.sport)) return null
  return {
    playerId,
    roster: { season: { league: HOSTED_LEAGUE } },
  }
}
