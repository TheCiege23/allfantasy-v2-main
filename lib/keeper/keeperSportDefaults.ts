/**
 * How many keepers a new native keeper league allows per team, by sport (owner, 2026-11-30, keeper list item 2):
 *
 *   NFL 3 · NCAAF 3   the football keeper contract (`lib/league-concepts/keeperDefaults.ts`), unchanged
 *   NBA 4 · SOCCER 4  about 30% of a 13–15-player roster
 *   MLB 8 · NHL 8     deep rosters (25+ MLB, 20+ NHL); the 8 `resolveKeeperPolicy` already recommended
 *   NCAAB 3           college players leave after one to four seasons
 *
 * The ONE table: league creation (`mapKeeperCreationFromWizard`) and the format engine's keeper recommendation
 * (`resolveKeeperPolicy`) both read it. Before this, creation used 3 for every sport while the recommendation said
 * 8 / 4, so the two disagreed. A commissioner's own number always wins; an unknown sport gets 3.
 */
export const KEEPER_DEFAULT_MAX_KEEPERS: Readonly<Record<string, number>> = {
  NFL: 3,
  NCAAF: 3,
  NBA: 4,
  MLB: 8,
  NHL: 8,
  NCAAB: 3,
  SOCCER: 4,
}

export const FALLBACK_MAX_KEEPERS = 3

export function defaultMaxKeepers(sport: string | null | undefined): number {
  return KEEPER_DEFAULT_MAX_KEEPERS[String(sport ?? '').trim().toUpperCase()] ?? FALLBACK_MAX_KEEPERS
}
