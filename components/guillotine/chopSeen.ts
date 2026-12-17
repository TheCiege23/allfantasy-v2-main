/**
 * Which chop this browser has already watched, per league: one record for the chop moment on the Chop page and for
 * the chopped manager's full-screen reveal, so watching either one settles both. Browser storage, a convenience: when
 * it is blocked the chop simply starts armed again, which is the safe direction.
 */

/** localStorage key: the latest chop week this browser has watched in this league. */
export const chopSeenKey = (leagueId: string) => `guillotine_chop_seen_${leagueId}`
/** The chopped manager's reveal kept its own mark before 2026-12-16; still read, so nobody is chopped twice. */
export const choppedRevealKey = (leagueId: string, week: number | null) => `af:guilly-chopped-seen:${leagueId}:${week ?? 'x'}`

export function chopSeenWeek(leagueId: string): number {
  try {
    const n = Number(window.localStorage.getItem(chopSeenKey(leagueId)))
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

/** Never moves backwards: replaying week 3 does not re-arm week 6. */
export function rememberChopSeen(leagueId: string, week: number): void {
  try {
    if (chopSeenWeek(leagueId) < week) window.localStorage.setItem(chopSeenKey(leagueId), String(week))
  } catch {
    /* nothing to remember it in */
  }
}

export function hasSeenOwnChop(leagueId: string, week: number | null): boolean {
  try {
    return window.localStorage.getItem(choppedRevealKey(leagueId, week)) === '1'
  } catch {
    return false
  }
}

export function rememberOwnChop(leagueId: string, week: number | null): void {
  try {
    window.localStorage.setItem(choppedRevealKey(leagueId, week), '1')
  } catch {
    /* it plays again next visit */
  }
  if (week != null) rememberChopSeen(leagueId, week)
}
