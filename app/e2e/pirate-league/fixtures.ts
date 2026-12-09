/**
 * DB-free fixtures for the Pirate league harness (app/e2e/pirate-league). Answers the Pirate Deck's own API
 * (`/api/leagues/<id>/pirate`, `?view=rules`) and lets everything else 404, so a page that reaches further shows its
 * real empty state rather than production data.
 */
export { PIRATE_LEAGUE_ID, PIRATE_HARNESS_STATES, pirateState, type PirateHarnessState } from '@/lib/pirate/demo'
import { PIRATE_LEAGUE_ID, pirateState, type PirateHarnessState } from '@/lib/pirate/demo'
export const PIRATE_HARNESS_TABS = ['pirate', 'rules'] as const
export type PirateHarnessTab = (typeof PIRATE_HARNESS_TABS)[number]

export function installPirateHarnessFetch(state: PirateHarnessState) {
  if (typeof window === 'undefined') return
  const w = window as Window & { __pirateHarnessFetch?: boolean }
  if (w.__pirateHarnessFetch) return
  w.__pirateHarnessFetch = true
  const real = window.fetch.bind(window)
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin)
    if (url.origin !== window.location.origin || url.pathname.startsWith('/_next')) return real(input, init)
    const path = url.pathname
    if (path === `/api/leagues/${PIRATE_LEAGUE_ID}/pirate`) {
      const s = pirateState(state)
      if ((init?.method ?? 'GET') !== 'GET') return json({ message: 'Saved.', rules: s.rules })
      return json(url.searchParams.get('view') === 'rules' ? { rules: s.rules } : s)
    }
    if (path.startsWith(`/api/leagues/${PIRATE_LEAGUE_ID}/pirate/`)) return json({ message: 'Saved.' })
    return json({ error: 'Not part of this harness.' }, 404)
  }
}
