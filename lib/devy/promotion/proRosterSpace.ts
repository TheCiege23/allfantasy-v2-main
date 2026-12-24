/**
 * Does a team have a pro roster spot for a player it is promoting?
 *
 * The count is the one waivers, trades and the draft use (lib/league/rosterLimit.ts), and a held college player never
 * takes a pro spot. Promotion used to compare EVERY player against `League.rosterSize`, prospects included, so a team
 * with a full devy section was told its roster was full before it had filled its pro spots.
 */
import { leagueRosterLimit, uncountedPlayerIds, type LimitLeague } from '@/lib/league/rosterLimit'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'

/** What `leagueRosterLimit` reads. */
export const PROMOTION_LEAGUE_SELECT = {
  sport: true, settings: true, rosterSize: true, platform: true, irSlots: true,
} as const

const DEFAULT_ROSTER_SIZE = 22

export function proRosterSpace(
  league: LimitLeague | null | undefined,
  playerData: unknown,
  heldCollegeIds: readonly string[],
): { used: number; limit: number } {
  const { limit, counts } = leagueRosterLimit(league ?? {}, DEFAULT_ROSTER_SIZE)
  const uncounted = uncountedPlayerIds(playerData, counts)
  for (const id of heldCollegeIds) uncounted.add(id)
  return { used: getRosterPlayerIds(playerData).filter((id) => !uncounted.has(id)).length, limit }
}
