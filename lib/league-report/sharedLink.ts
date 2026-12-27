/**
 * The link a commissioner sends to their league: `/league-health/<Sleeper league id>`.
 *
 * It names the league and nothing else. No username, no account, no tracking tag: the address itself is
 * what says "somebody shared this" (`lib/analytics/attribution.ts`). Client-safe.
 */
export function sharedReportPath(leagueId: string, lang: 'en' | 'es' = 'en'): string {
  return `/league-health/${leagueId}${lang === 'es' ? '?lang=es' : ''}`
}

/** The picture a chat app shows for that link. `asOf` changes the address when the numbers may have. */
export function sharedReportImagePath(leagueId: string, lang: 'en' | 'es', asOf: string | null): string {
  const params = new URLSearchParams()
  if (lang === 'es') params.set('lang', 'es')
  if (asOf) params.set('v', asOf.slice(0, 10))
  return `/league-health/${leagueId}/card${params.size > 0 ? `?${params}` : ''}`
}

const NOTE_KEY = 'af_league_report_shared'

/** This browser is the one that shared it, so its own look at the link is not a leaguemate opening it. */
export function rememberShare(leagueId: string): void {
  try {
    window.localStorage.setItem(NOTE_KEY, leagueId)
  } catch {
    /* private mode: their own look counts as one open */
  }
}

export function sharedFromHere(leagueId: string): boolean {
  try {
    return window.localStorage.getItem(NOTE_KEY) === leagueId
  } catch {
    return false
  }
}
