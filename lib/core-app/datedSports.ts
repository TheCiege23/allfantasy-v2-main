/**
 * The sports that play by DATE, with no week number on their feeds: NBA, NHL, MLB and college basketball.
 *
 * Its own file, and importing nothing, so a browser component can ask without loading the schedule readers behind
 * finderNextGames.ts.
 *
 * Soccer plays by date too and is NOT here: its players carry a club NUMBER ("12") where the schedule
 * carries a club name, so a game could not be matched to him without guessing.
 */
const DATED_SPORTS = new Set(['NBA', 'NHL', 'MLB', 'NCAAB'])

export function isDatedGamesSport(sport: string | null | undefined): boolean {
  return DATED_SPORTS.has(String(sport ?? '').trim().toUpperCase())
}
