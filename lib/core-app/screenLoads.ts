/**
 * What the Next router has asked the server for: which screens are newer than the reader's last change, and whether
 * one is still streaming in. Fed by the one `fetch` watch in components/shell/RouterCacheFreshness.tsx.
 *
 * WHY (production, 2026-12-24). The home of a 100-league account took ~15 s because it was loaded twice. The tab
 * cache's correction could not tell "this screen came from the cache, before your change" from "this screen is being
 * fetched right now", so it re-fetched both. And work meant to wait for the page waited a fixed 2.5 s, because an
 * in-app navigation has no `load` event; the page was still streaming. The router's own requests answer both.
 */

export type ScreenRequest = {
  /** `/core?league=L1` — the address without the router's own `_rsc` parameter. */
  key: string
  /** `router.refresh()`: the server sends the whole page again and the router drops everything it had kept. */
  whole: boolean
}

const keyOf = (pathname: string, search: string) => (search ? `${pathname}?${search}` : pathname)
/** `/core/standings` and `/core` share a frame (the league list, the header); `/settings` and `/core` do not. */
const section = (pathname: string) => pathname.split('/')[1] ?? ''

function isWholeRefresh(stateTree: string | null): boolean {
  if (!stateTree) return false
  try {
    const tree: unknown = JSON.parse(decodeURIComponent(stateTree))
    return Array.isArray(tree) && tree[3] === 'refetch'
  } catch {
    return false // Unknown shape: treated as an ordinary screen, which costs at most one extra refresh.
  }
}

/** The screen this `fetch` asks the server to render, or null when it is not the router asking for one. */
export function screenRequest(input: RequestInfo | URL, init?: RequestInit): ScreenRequest | null {
  try {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    // A prefetch brings only the skeleton of a /core screen, so it makes nothing current.
    if (headers.get('rsc') !== '1' || headers.has('next-router-prefetch')) return null
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin)
    if (url.origin !== window.location.origin) return null
    url.searchParams.delete('_rsc')
    return { key: keyOf(url.pathname, url.searchParams.toString()), whole: isWholeRefresh(headers.get('next-router-state-tree')) }
  } catch {
    return null
  }
}

// ── Which screens are newer than the last change ────────────────────────────────────────────────

let writes = 0
/** Changes already made when everything the router keeps was last known to be current. */
let cleanAt = 0
/** The same for the frame around the current section, which a tab change does not fetch again. */
let frameAt = 0
/** Per address: changes already made when the server was last asked for it. */
const askedAt = new Map<string, number>()

export function noteWrite(): void {
  writes += 1
}
export function writeCount(): number {
  return writes
}

function markCurrent(): void {
  askedAt.clear()
  cleanAt = writes
  frameAt = writes
}

/**
 * The reader landed on `pathname`. True when what they see may be older than their last change, and then counts as
 * dealt with: the caller refreshes once.
 */
export function landedOnStaleScreen(from: string, pathname: string, search: string): boolean {
  const screenAt = askedAt.get(keyOf(pathname, search)) ?? cleanAt
  if (section(from) !== section(pathname)) frameAt = screenAt // The whole section came with this screen.
  if (screenAt >= writes && frameAt >= writes) return false
  markCurrent()
  return true
}

// ── Is one still streaming in? ──────────────────────────────────────────────────────────────────

/** A screen that never finishes must not hold back the work waiting for it for good. */
export const SCREEN_WAIT_LIMIT_MS = 60_000

let loading = 0
/** When the newest of them was asked for. */
let loadAskedAt = 0
const waiting = new Set<() => void>()

/**
 * Call as a screen's request starts, then call the result with its response (null when it failed). Reads a copy of the
 * body, so the router's own copy is untouched.
 */
export function trackScreen(request: ScreenRequest | null): (response: Response | null) => Response | null {
  if (!request) return (response) => response
  if (request.whole) markCurrent()
  askedAt.set(request.key, writes)
  loading += 1
  loadAskedAt = Date.now()
  let open = true
  const done = () => {
    if (!open) return
    open = false
    loading = Math.max(0, loading - 1)
    if (loading === 0) for (const run of [...waiting]) run()
  }
  return (response) => {
    try {
      const reader = response?.body ? response.clone().body?.getReader() : null
      if (!reader) {
        done()
        return response
      }
      const drain = (): Promise<void> => reader.read().then((part) => (part.done ? undefined : drain()))
      void drain().then(done, done)
    } catch {
      done()
    }
    return response
  }
}

/**
 * True while a screen is on its way from the server. A refresh on a timer, or on coming back to the tab, has nothing to
 * add to one: the server would build the same page twice, side by side. One that never finishes stops counting.
 */
export function screenIsLoading(): boolean {
  return loading > 0 && Date.now() - loadAskedAt < SCREEN_WAIT_LIMIT_MS
}

/** Run once no screen is streaming in: at once when none is. Returns a cancel. */
export function whenScreensLoaded(run: () => void): () => void {
  if (loading === 0) {
    run()
    return () => {}
  }
  const stop = () => {
    waiting.delete(go)
    clearTimeout(limit)
  }
  const go = () => {
    stop()
    run()
  }
  const limit = setTimeout(go, SCREEN_WAIT_LIMIT_MS)
  waiting.add(go)
  return stop
}

/** Test seam. */
export function resetScreenLoads(): void {
  writes = cleanAt = frameAt = loading = loadAskedAt = 0
  askedAt.clear()
  waiting.clear()
}
