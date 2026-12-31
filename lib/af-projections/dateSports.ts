/**
 * The sports a season projection covers by DATE rather than by week: clubs play several games a week, so what is
 * left of their season is a number of games. Football counts weeks. College football and soccer are not here yet.
 */
const DATE_SPORTS: ReadonlySet<string> = new Set(['NBA', 'NHL', 'MLB', 'NCAAB'])

export function playsByDate(sport: string | null | undefined): boolean {
  return DATE_SPORTS.has(String(sport ?? '').trim().toUpperCase())
}
