"use client"

import { useEffect, useRef, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { refreshInBackground } from "@/lib/core-app/deployGuard"
import { landedOnStaleScreen, noteWrite, resetScreenLoads, screenRequest, trackScreen, writeCount } from "@/lib/core-app/screenLoads"

/**
 * Keeps the 30-second tab cache (`experimental.staleTimes.dynamic` in next.config.js) honest.
 *
 * That cache is what makes a tab you just left come back instantly. Its risk is showing what the
 * server rendered BEFORE a change you made — measured 2026-11-14: of 77 /core components that send a
 * write, ~40 update only their own panel and never call `router.refresh()`, which is fine without a
 * cache (every tab visit re-rendered) and wrong with one (approve a join request, tap away and back
 * within 30s, and it is still listed as pending).
 *
 * So: a successful write through `fetch` marks the cache dirty, and the NEXT navigation refreshes
 * the route once, in the background. The tab you land on still appears at once; if it came from the
 * cache, it corrects itself a moment later — stale-while-revalidate, the way Sleeper behaves.
 * Nothing happens until you navigate, so a write costs no extra render while you stay put.
 *
 * ⚠ ONLY WHAT CAME FROM THE CACHE NEEDS CORRECTING (2026-12-24). A screen the router asked the server for AFTER the
 * write is already right, and refreshing it loaded the same page twice, side by side. `screenLoads.ts` keeps that
 * score. Moving between tabs of one section still refreshes, because the frame around them is not fetched again.
 *
 * ⚠ NOT EVERY POST IS A WRITE. Analytics, tracking, previews, analysis, AI/Chimmy questions and chat
 * all POST without changing what any tab shows — and some fire per keystroke or per message. The device's time zone
 * is sent on every open, and a language switch refreshes the page itself.
 * `SKIP_PATH` keeps them from triggering a refresh; a write it wrongly skips only means that one
 * change can show up to 30s late, exactly as before this cache existed it would have shown at once.
 * A route that is asked often and usually changes nothing can say so with `UNCHANGED_HEADER`.
 */

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

export const SKIP_PATH =
  /\/(analytics|telemetry|track|tracking|events?|beacon|vitals?|logs?|typing|presence|heartbeat|ping|unread|seen|search|previews?|analy[sz]e|evaluate|estimate|simulate|ai|chimmy|chat|auth|af-debug|time-context|i18n)(\/|$)|preview|analytics|telemetry|track-/i

/** Set by a route whose write turned out to change nothing (the automatic lineup check, most of the time). */
export const UNCHANGED_HEADER = "x-af-unchanged"

export { writeCount }

let patchedFetch: typeof fetch | null = null
let originalFetch: typeof fetch | null = null

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase()
  if (typeof Request !== "undefined" && input instanceof Request) return input.method.toUpperCase()
  return "GET"
}

function requestPath(input: RequestInfo | URL): string | null {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url
    const url = new URL(raw, window.location.origin)
    return url.origin === window.location.origin ? url.pathname : null
  } catch {
    return null
  }
}

/** True for a same-origin `/api/` write that can change what a tab renders. */
export function isAppWrite(input: RequestInfo | URL, init?: RequestInit): boolean {
  if (!WRITE_METHODS.has(requestMethod(input, init))) return false
  const path = requestPath(input)
  if (!path || !path.startsWith("/api/")) return false
  return !SKIP_PATH.test(path)
}

function installFetchWatch() {
  if (typeof window === "undefined" || patchedFetch) return
  originalFetch = window.fetch
  const base = originalFetch
  patchedFetch = async function watchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const loaded = trackScreen(screenRequest(input, init))
    let response: Response
    try {
      response = await base.call(window, input, init)
    } catch (error) {
      loaded(null)
      throw error
    }
    loaded(response)
    try {
      if (response.ok && isAppWrite(input, init) && response.headers.get(UNCHANGED_HEADER) !== "1") noteWrite()
    } catch {
      /* watching must never break a request */
    }
    return response
  } as typeof fetch
  window.fetch = patchedFetch
}

/*
 * 🛑 AS THIS FILE LOADS, NOT IN AN EFFECT (2026-12-25). The iOS app opens on /app-start, whose own effect asks the router
 * for /core — before any effect here had run, so that request was never counted. The home then looked finished while it
 * was still streaming: work meant to wait for it started 3-5 s in, and a lineup it moved loaded the page a second time.
 */
installFetchWatch()

/** Test seam. */
export function __resetRouterCacheFreshnessForTests() {
  if (typeof window !== "undefined" && patchedFetch && window.fetch === patchedFetch && originalFetch) {
    window.fetch = originalFetch
  }
  patchedFetch = null
  originalFetch = null
  resetScreenLoads()
}

export function RouterCacheFreshness() {
  const router = useRouter()
  const pathname = usePathname() ?? "" // Typed as always set, but null is possible (Next's compat types).
  const search = useSearchParams()?.toString() ?? ""
  const [, startTransition] = useTransition()
  const from = useRef("")

  // Already on in the app (above). This is for a watch that was taken off, which only tests do.
  useEffect(() => {
    installFetchWatch()
  }, [])

  useEffect(() => {
    const previous = from.current
    from.current = pathname
    // The first page came fresh from the server with this document, before any write: nothing to correct.
    if (!landedOnStaleScreen(previous, pathname, search)) return
    void refreshInBackground(() => startTransition(() => router.refresh()))
  }, [pathname, search, router])

  return null
}

export default RouterCacheFreshness
