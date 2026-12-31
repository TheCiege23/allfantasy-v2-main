/**
 * [NEW] Resolve roster IDs to display names for Big Brother UI and AI.
 */

import { loadBigBrotherTeamNames } from '../houseNames'

export async function getRosterDisplayNamesForLeague(
  leagueId: string,
  rosterIds?: string[]
): Promise<Record<string, string>> {
  return loadBigBrotherTeamNames(leagueId, rosterIds)
}
