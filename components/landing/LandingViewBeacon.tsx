"use client"

import { useEffect, useRef } from "react"

import { ACQUISITION } from "@/lib/analytics/eventNames"

/**
 * Fires exactly one `acquisition.landing_viewed` beacon per mount.
 *
 * Deliberately client-side rather than emitted from the landing server component: Next
 * prefetches links to `/`, and a server component would count every prefetch and every
 * re-render as a visit. An effect fires only when a real browser actually mounts the page.
 *
 * The ref guard handles React 18 StrictMode, which double-invokes effects in development —
 * without it, local runs would report exactly twice the real landing traffic. The server's
 * dedup window is the authoritative protection (it also covers reloads and duplicate
 * requests from other tabs); this guard just avoids an obviously wasted request.
 *
 * `event` lets a page fire one of the other views the server gates the same way.
 *
 * `entry` also says how the visitor reached this page (`arrival` below); the server keeps only the host.
 *
 * Renders nothing and never blocks the page: a rejected or failed beacon is swallowed,
 * because analytics must not be able to break the landing page.
 */
export function LandingViewBeacon({
  landingPath,
  event = ACQUISITION.LANDING_VIEWED,
  entry = false,
}: {
  landingPath?: string
  event?: string
  entry?: boolean
}) {
  const firedRef = useRef(false)

  useEffect(() => {
    if (firedRef.current) return
    firedRef.current = true

    const path = landingPath ?? (typeof window !== "undefined" ? window.location.pathname : "/")

    // No campaign data is sent: the server reads it from httpOnly attribution cookies, so
    // a client cannot claim a campaign it did not arrive through.
    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, meta: { landing_path: path, ...(entry ? arrival() : {}) } }),
      keepalive: true,
    }).catch(() => {})
  }, [landingPath, event, entry])

  return null
}

/**
 * How this page was reached: from another site, straight in, or from inside AllFantasy.
 *
 * ⚠ `document.referrer` DESCRIBES THE FIRST PAGE OF THE VISIT, NOT THIS ONE. It never changes while someone
 * moves around by link, so a visitor who came from Google to the homepage and then opened a player would
 * read as "Google sent them to this player". The browser's own record of the page it loaded settles it.
 */
function arrival(): { entry: "referrer" | "direct" | "inside"; referrer?: string } {
  const loaded = performance.getEntriesByType?.("navigation")[0]?.name
  if (loaded && new URL(loaded).pathname !== window.location.pathname) return { entry: "inside" }
  if (!document.referrer) return { entry: "direct" }
  const { origin } = new URL(document.referrer)
  return origin === window.location.origin ? { entry: "inside" } : { entry: "referrer", referrer: origin }
}
