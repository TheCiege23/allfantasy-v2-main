/**
 * Yahoo basketball, baseball and hockey players → our own player records, decided when the league is read.
 * Pure: the registry read is in `snapshot/yahooSnapshotPlayerIdResolver.ts`.
 *
 * WHY. Yahoo keys a player `466.p.5432` and no table of ours holds that key, so a league imported as it
 * came had names and nothing else: no projection, value, injury or news for anybody. The NFL half of this
 * problem is `snapshot/yahooSnapshotPlayerIds.ts`; it resolves to Sleeper ids, which do not exist for these
 * sports, so this one resolves to the Rolling Insights id every registry row carries
 * (`lib/player-identity/declaredRollingInsightsId.ts`).
 *
 * THE RULE IS THE FANTRAX PRO MATCHER'S (`planProFantraxIdentityLinks`), not a new one: the same name, the
 * same current club, a compatible role, and exactly one man who fits. A league's rosters are only part of
 * Yahoo's player list, so none of that matcher's whole-directory rules are switched on.
 *
 * Whoever does not match keeps his Yahoo key with his name, position and club, and is counted, never guessed:
 *  - a player whose club changed after our registry was last updated (he matches again once it has the move);
 *  - Yahoo's split two-way players: "Shohei Ohtani (Batter)" and "(Pitcher)" are two Yahoo players and one
 *    man, and giving both his whole projection would count him twice.
 */
import { planProFantraxIdentityLinks } from '@/lib/player-identity/proFantraxIdentityPlan'
import { toDeclaredRollingInsightsId } from '@/lib/player-identity/declaredRollingInsightsId'
import type { YahooPastePlayerRef } from './snapshot/yahooSnapshotPlayerIds'
import type { YahooProSport } from './yahooProSports'

/** A `PlayerIdentityMap` row as the matcher needs it. */
export type YahooProIdentityRow = {
  id: string
  canonicalName: string
  currentTeam: string | null
  position: string | null
  rollingInsightsId: string | null
}

export type YahooProPlayerIdCoverage = { provided: number; resolved: number; unmatched: number; ambiguous: number }

export function planYahooProPlayerIds(
  sport: YahooProSport,
  refs: readonly YahooPastePlayerRef[],
  identities: readonly YahooProIdentityRow[],
): { ids: Map<string, string>; coverage: YahooProPlayerIdCoverage } {
  /* The matcher calls the provider's id `fantraxId`; here it is Yahoo's key, and no row holds one yet. */
  const plan = planProFantraxIdentityLinks(
    sport,
    refs.map((ref) => ({ fantraxId: ref.id, name: ref.name, team: ref.team, position: ref.position })),
    identities.map((row) => ({ ...row, fantraxId: null })),
  )
  return {
    ids: new Map(plan.links.map((link) => [link.fantraxId, toDeclaredRollingInsightsId(link.rollingInsightsId)])),
    coverage: {
      provided: refs.length,
      resolved: plan.links.length,
      unmatched: plan.unmatched,
      ambiguous: plan.ambiguous,
    },
  }
}
