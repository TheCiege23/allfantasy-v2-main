/**
 * Which way a player's form is going: his recent games against his EARLIER games this season, both scored under
 * the league's own rules. Pure and client-safe; the loader is `playerForm.ts`.
 *
 * ⚠ EARLIER GAMES, NOT THE SEASON AVERAGE. The season average already contains the recent games, so comparing
 * the two would dampen every move — a player whose last ten were twice his first twenty would read as only a
 * third up. Season minus recent is the honest baseline.
 *
 * ⚠ NO ARROW WITHOUT ENOUGH OF BOTH. Fewer than MIN_RECENT recent games, or fewer than MIN_EARLIER earlier ones,
 * returns null — "not measured", which renders nothing — rather than a confident arrow off two games.
 */
export type PlayerForm = {
  direction: 'up' | 'down' | 'flat'
  /** Points per game over the recent games, league scoring. */
  recentPerGame: number
  /** Points per game over his earlier games this season. */
  earlierPerGame: number
  recentGames: number
}

export const FORM_MIN_RECENT_GAMES = 5
export const FORM_MIN_EARLIER_GAMES = 3
/** A move smaller than this share of his earlier rate is noise, and reads as steady. */
export const FORM_BAND = 0.15
/** Nor does a tiny absolute move on a fringe player count (points per game). */
export const FORM_MIN_POINTS = 1

const round1 = (n: number) => Math.round(n * 10) / 10

export function formDirection(args: { recentPoints: number; recentGames: number; seasonPoints: number; seasonGames: number }): PlayerForm | null {
  const { recentPoints, recentGames, seasonPoints, seasonGames } = args
  if (![recentPoints, recentGames, seasonPoints, seasonGames].every(Number.isFinite)) return null
  const earlierGames = seasonGames - recentGames
  if (recentGames < FORM_MIN_RECENT_GAMES || earlierGames < FORM_MIN_EARLIER_GAMES) return null
  const recentPerGame = recentPoints / recentGames
  const earlierPerGame = (seasonPoints - recentPoints) / earlierGames
  const delta = recentPerGame - earlierPerGame
  const moved = Math.abs(delta) >= FORM_MIN_POINTS && Math.abs(delta) >= Math.abs(earlierPerGame) * FORM_BAND
  return {
    direction: !moved ? 'flat' : delta > 0 ? 'up' : 'down',
    recentPerGame: round1(recentPerGame),
    earlierPerGame: round1(earlierPerGame),
    recentGames,
  }
}
