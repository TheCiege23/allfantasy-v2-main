/**
 * Sports whose imported leagues get a season on the canonical tables, whatever platform they come from.
 * Fantrax adds the sports it plays on its own period calendar (`FANTRAX_PERIOD_CALENDAR_SPORTS`).
 *
 * On its own so the after-sync discovery query can ask the question the season creator answers, without
 * loading the creator: a list copied there would drift the day a sport is added.
 */
export const IMPORTED_SEASON_SPORTS: ReadonlySet<string> = new Set(['NFL', 'NCAAF', 'NBA', 'NHL', 'MLB'])
