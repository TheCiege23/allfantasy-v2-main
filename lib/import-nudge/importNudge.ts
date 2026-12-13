/**
 * "Play in other leagues?" — when the import card may show, and where (work order 2026-12-12 §4).
 *
 * Invited managers land in a league without ever being asked to bring their own leagues, and the
 * join flow must not grow a step to ask them. So a quiet card asks instead, inside the app:
 *
 *   league_home    the league's home tab, the first time (no dismissals yet)
 *   value_moment   right under a playoff-odds read or a trade grade, ONCE more after one dismissal
 *   hub_empty      the League Hub's empty state, until the second dismissal
 *
 * Two dismissals and it never shows again on this device. No pop-ups: it is always an inline card.
 * Who qualifies is the server's call (lib/import-nudge/eligibility.ts): someone who has imported no
 * league of their own, viewing a league they do not own.
 *
 * Client-only state, in localStorage. A blocked storage hides the card rather than nagging forever.
 */

export type ImportNudgePlacement = 'league_home' | 'value_moment' | 'hub_empty'

export const MAX_DISMISSALS = 2
const STATE_KEY = 'af-import-nudge'
const ELIGIBLE_KEY_PREFIX = 'af-import-nudge-eligible:'
/** How long an eligibility answer is reused in this tab before the server is asked again. */
export const ELIGIBLE_CACHE_MS = 10 * 60 * 1000

export type ImportNudgeState = { dismissals: number }

/** The placement rules, without storage or network, so they can be tested on their own. */
export function shouldShowImportNudge(input: { placement: ImportNudgePlacement; dismissals: number; eligible: boolean }): boolean {
  if (!input.eligible || input.dismissals >= MAX_DISMISSALS) return false
  if (input.placement === 'league_home') return input.dismissals === 0
  if (input.placement === 'value_moment') return input.dismissals === 1
  return true
}

export function readImportNudgeState(): ImportNudgeState | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STATE_KEY)
    if (!raw) return { dismissals: 0 }
    const n = Number((JSON.parse(raw) as { dismissals?: unknown }).dismissals)
    return { dismissals: Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 }
  } catch {
    return null
  }
}

export function recordImportNudgeDismissal(): ImportNudgeState {
  const current = readImportNudgeState() ?? { dismissals: 0 }
  const next = { dismissals: Math.min(MAX_DISMISSALS, current.dismissals + 1) }
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(next))
  } catch {
    /* not remembered: storage is blocked, and readImportNudgeState then hides the card anyway */
  }
  return next
}

export function readCachedEligibility(scope: string, now = Date.now()): boolean | null {
  try {
    const raw = window.sessionStorage.getItem(ELIGIBLE_KEY_PREFIX + scope)
    if (!raw) return null
    const held = JSON.parse(raw) as { eligible?: unknown; at?: unknown }
    if (typeof held.eligible !== 'boolean' || typeof held.at !== 'number' || now - held.at > ELIGIBLE_CACHE_MS) return null
    return held.eligible
  } catch {
    return null
  }
}

export function writeCachedEligibility(scope: string, eligible: boolean, now = Date.now()): void {
  try {
    window.sessionStorage.setItem(ELIGIBLE_KEY_PREFIX + scope, JSON.stringify({ eligible, at: now }))
  } catch {
    /* not cached: the next mount asks again */
  }
}

/** Where the card's form sends a Sleeper username: the import screen, name filled in, one tap to find leagues. */
export const IMPORT_NUDGE_SLEEPER_ACTION = '/import'
export const IMPORT_NUDGE_OTHER_PLATFORMS_HREF = '/import'

export function trackImportNudge(event: 'shown' | 'dismissed' | 'submitted' | 'other_platforms', placement: ImportNudgePlacement): void {
  if (typeof window === 'undefined') return
  void fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: `import_nudge_${event}`, toolKey: 'import_nudge', path: window.location?.pathname ?? null, meta: { placement } }),
    keepalive: true,
  }).catch(() => {})
}
