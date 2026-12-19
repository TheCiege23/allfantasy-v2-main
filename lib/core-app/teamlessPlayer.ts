/**
 * Whether an NFL player is on NO club this week — a free agent or retired — so he has no game and
 * scores a guaranteed 0.
 *
 * ⚠ ONLY WHEN SLEEPER DESCRIBED HIM. `composePlayerIdentities` takes the club from the Sleeper row and
 * from nowhere else, because a vendor row keeps a free agent's LAST club (Aaron Rodgers, 2026-12-19:
 * Sleeper `null`, Rolling Insights and TheSportsDB "Pittsburgh Steelers"). So a null club on a
 * Sleeper-described player is a fact. With no Sleeper row, a null club is a gap in OUR data — the
 * name-only bridge rows carry no club by construction — and calling that "free agent" would bench a
 * starter we simply failed to look up.
 *
 * NFL only: Sleeper's other sports are not the club authority there, and college rosters have no
 * free agency. Pure and client-safe.
 */
export function isTeamlessNflPlayer(sport: string | null | undefined, team: string | null | undefined, sleeperDescribed: boolean): boolean {
  if (String(sport ?? '').trim().toUpperCase() !== 'NFL' || !sleeperDescribed) return false
  const t = String(team ?? '').trim()
  return t === '' || /^(?:FA|UFA|RFA|FREE AGENT|UNSIGNED)$/i.test(t)
}
