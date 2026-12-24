/**
 * The Yahoo sports, besides football, whose players we can match to our own records.
 *
 * Its own file, with no imports, because screens ask this too: the matcher (`yahooProPlayerIds.ts`) brings the whole
 * name-matching module with it.
 */
export type YahooProSport = 'MLB' | 'NBA' | 'NHL'

export const YAHOO_PRO_SPORTS: readonly YahooProSport[] = ['MLB', 'NBA', 'NHL']

/** The sport, when it is one of those. NFL has its own resolver; anything else has none. */
export function yahooProSport(sport: string | null | undefined): YahooProSport | null {
  const key = String(sport ?? '').trim().toUpperCase()
  return YAHOO_PRO_SPORTS.find((known) => known === key) ?? null
}
