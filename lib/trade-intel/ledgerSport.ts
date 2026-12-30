/**
 * Which sport a graded-trade ledger (`trade-grades:v2:*`) was written for. PURE.
 *
 * 🛑 A SLEEPER PLAYER ID MEANS NOTHING WITHOUT ITS SPORT. Each sport numbers its players from its own list:
 * 2133 is Davante Adams in the NFL and Anthony Edwards in the NBA. Until 2026-12-29 the ledger named and
 * scored every league's players from the NFL's boards, so of the 431 players traded in imported NBA leagues,
 * 172 showed a football player's name and 259 showed "Player 2133".
 */

/** The only sport the ledger has points for: its stat boards are the NFL's. */
export const LEDGER_POINTS_SPORT = 'nfl'

const lower = (sport: unknown): string | null => (sport == null || sport === '' ? null : String(sport).trim().toLowerCase())

/**
 * A ledger saved before it carried its sport, for a league that does not play the NFL. Every name and every
 * point in it is a football player's: it is not old, it is wrong, and nothing may show it. It is replaced the
 * next time the league's trades are read (`getTradeGrades`).
 */
export function ledgerNamesFootballPlayers(ledger: { sport?: string | null }, leagueSport: unknown): boolean {
  const sport = lower(leagueSport)
  return !ledger.sport && sport != null && sport !== LEDGER_POINTS_SPORT
}

/** Whether the points in this ledger mean anything. False for every sport but the NFL, so no result may be drawn from them. */
export function ledgerHasPoints(ledger: { sport?: string | null }, leagueSport: unknown): boolean {
  return (lower(ledger.sport) ?? lower(leagueSport) ?? LEDGER_POINTS_SPORT) === LEDGER_POINTS_SPORT
}
