'use client'

import { DEMO_REDRAFT_LEAGUE_ID, DEMO_WRITE_MESSAGE, demoResponses } from '@/lib/demo-league/redraft/redraftDemoData'
import { FIXTURE_LEAGUE_ID, fixtureApiResponses } from '@/app/e2e/draft-room-fixture/fixtures'

/**
 * The redraft demo answers its screens' own API calls from sample data (lib/demo-league/redraft), so a visitor with
 * no account sees the real screens and nothing reaches the database.
 *
 * 🛑 SCOPED TO THE DEMO. The wrapper answers only while the page is under /demo/redraft and only same-origin /api/
 * calls; everywhere else it hands the call to the real fetch untouched. It is installed once per page load, when a
 * demo screen first imports this module, and a later client-side navigation out of the demo passes straight through.
 * Any write (non-GET) gets a 403 with a plain "create a league" message: a demo button never changes anything.
 */
const DEMO_PATH = '/demo/redraft'
let installed = false

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

export function installRedraftDemoFetch(opts: { auction: boolean }): void {
  if (typeof window === 'undefined') return
  ;(window as unknown as { __afDemoAuction?: boolean }).__afDemoAuction = opts.auction
  if (installed) return
  installed = true
  // The draft room's live stream (EventSource) never reaches the server from the demo either: a closed, silent stream.
  const RealEventSource = window.EventSource
  if (RealEventSource) {
    const DemoEventSource = function (this: unknown, url: string | URL, init?: EventSourceInit) {
      const target = new URL(String(url), window.location.href)
      if (window.location.pathname.startsWith(DEMO_PATH) && target.origin === window.location.origin && target.pathname.startsWith('/api/')) {
        const quiet = new EventTarget() as EventTarget & { readyState: number; url: string; withCredentials: boolean; close: () => void; onmessage: null; onerror: null; onopen: null }
        Object.assign(quiet, { readyState: 2, url: target.href, withCredentials: false, close: () => {}, onmessage: null, onerror: null, onopen: null })
        return quiet
      }
      return new RealEventSource(url, init)
    } as unknown as typeof EventSource
    Object.assign(DemoEventSource, { CONNECTING: 0, OPEN: 1, CLOSED: 2 })
    window.EventSource = DemoEventSource
  }
  const real = window.fetch.bind(window)
  const responses = demoResponses()
  const keys = Object.keys(responses).sort((a, b) => b.length - a.length)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!window.location.pathname.startsWith(DEMO_PATH)) return real(input, init)
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, window.location.href)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return real(input, init)
    const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    if (method !== 'GET') return json({ error: DEMO_WRITE_MESSAGE, demo: true }, 403)

    // The draft room (its own sample draft, the e2e fixture's): per-league paths, then the room's global reads.
    const fx = fixtureApiResponses(Date.now(), { auction: Boolean((window as unknown as { __afDemoAuction?: boolean }).__afDemoAuction), sport: 'MLB' })
    const roomBase = `/api/leagues/${FIXTURE_LEAGUE_ID}/`
    if (url.pathname.startsWith(roomBase)) {
      const rest = url.pathname.slice(roomBase.length)
      return Object.prototype.hasOwnProperty.call(fx.league, rest) ? json((fx.league as Record<string, unknown>)[rest]) : json({})
    }
    // The room's global reads (its settings, pool, profile) only on the Draft room page; elsewhere the league's own.
    const inRoom = window.location.pathname.startsWith(`${DEMO_PATH}/draft-room`)
    if (inRoom && Object.prototype.hasOwnProperty.call(fx.global, url.pathname)) return json((fx.global as Record<string, unknown>)[url.pathname])

    const full = url.pathname + url.search
    const key = keys.find((k) => full.includes(k))
    if (key) return json(responses[key])
    // Not part of the demo: an empty answer, never the real API.
    void DEMO_REDRAFT_LEAGUE_ID
    return json({}, 404)
  }
}
