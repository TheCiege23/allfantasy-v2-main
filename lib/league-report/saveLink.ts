import { normalizeSleeperUsername } from '@/lib/sleeper-check/username'
import { normalizeSleeperLeagueId } from './leagueId'

/**
 * "Save this report", carried through sign-up. Client-safe.
 *
 * The league and username travel in the URL, because sign-up can cross to Google, an emailed link or a
 * username screen and back. What does NOT travel in the URL is permission to act on them.
 *
 * 🛑 A LINK ALONE MUST NEVER IMPORT A LEAGUE OR LINK A SLEEPER USERNAME. Anybody can write
 * `/league-health/save?u=someone&league=…` and send it to a signed-in person, and a linked username is
 * first come, first served. So the button press leaves a note in this browser, and the save page acts on
 * its own only when it finds that note for that league. Otherwise it asks first.
 */

export type SaveIntent = {
  username: string
  leagueId: string
  /** Where to land afterwards: the league itself, its alert settings, or (from a shared link) their own team. */
  then: 'league' | 'alerts' | 'team'
  /** They run this league on Sleeper, so it opens on the Commissioner Hub. */
  runs: boolean
}

export function savePath(intent: SaveIntent, lang: 'en' | 'es' = 'en'): string {
  const params = new URLSearchParams({ u: intent.username, league: intent.leagueId })
  if (intent.then !== 'league') params.set('then', intent.then)
  if (intent.runs) params.set('runs', '1')
  if (lang === 'es') params.set('lang', 'es')
  return `/league-health/save?${params.toString()}`
}

type Query = Record<string, string | string[] | undefined>
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

export function readSaveIntent(query: Query): SaveIntent | null {
  const username = normalizeSleeperUsername(first(query.u))
  const leagueId = normalizeSleeperLeagueId(first(query.league))
  if (!username || !leagueId) return null
  const then = first(query.then)
  return { username, leagueId, then: then === 'alerts' || then === 'team' ? then : 'league', runs: first(query.runs) === '1' }
}

export function reportPath(intent: Pick<SaveIntent, 'username' | 'leagueId'>, lang: 'en' | 'es' = 'en'): string {
  const params = new URLSearchParams({ u: intent.username, league: intent.leagueId })
  if (lang === 'es') params.set('lang', 'es')
  return `/league-health?${params.toString()}`
}

/** The AllFantasy screen to open once the league is in. */
export function savedLeaguePath(leagueId: string, intent: Pick<SaveIntent, 'then' | 'runs'>): string {
  const league = `?league=${encodeURIComponent(leagueId)}`
  if (intent.then === 'alerts') return `/core/notifications${league}`
  if (intent.then === 'team') return `/core/my-team${league}`
  return intent.runs ? `/core/commissioner${league}` : `/core${league}`
}

const NOTE_KEY = 'af_league_report_save'
/** Long enough to confirm an email; short enough that it is still the same intention. */
const NOTE_TTL_MS = 24 * 60 * 60_000

export function rememberSavePress(leagueId: string, now = Date.now()): void {
  try {
    window.localStorage.setItem(NOTE_KEY, JSON.stringify({ leagueId, at: now }))
  } catch {
    /* private mode: the save page asks instead */
  }
}

export function savePressRemembered(leagueId: string, now = Date.now()): boolean {
  try {
    const note = JSON.parse(window.localStorage.getItem(NOTE_KEY) ?? 'null') as { leagueId?: unknown; at?: unknown } | null
    const age = typeof note?.at === 'number' ? now - note.at : Infinity
    return note?.leagueId === leagueId && age >= 0 && age < NOTE_TTL_MS
  } catch {
    return false
  }
}

export function forgetSavePress(): void {
  try {
    window.localStorage.removeItem(NOTE_KEY)
  } catch {
    /* nothing to forget */
  }
}
