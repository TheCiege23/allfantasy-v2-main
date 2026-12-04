"use client"

import { useEffect, useRef } from "react"
import { useSearchParams } from "next/navigation"

import { ACQUISITION } from "@/lib/analytics/eventNames"

/**
 * Fires one `acquisition.signup_started` per mount of the sign-up screen (2026-12-03), the middle of
 * the front-door funnel: landing -> sign-up started -> account created. Before this only the two ends
 * were recorded, so nothing could say whether a visitor left at the landing page or at the form.
 *
 * Same shape as LandingViewBeacon, for the same reasons: an effect fires only when a real browser
 * mounts the screen (a server render would count prefetches), the ref absorbs StrictMode's double
 * effect, and the server's gate is the real protection — it requires the anon-id cookie, keeps one per
 * visitor per 30 minutes, and replaces this meta with an allowlisted copy. Renders nothing; a failed
 * beacon is swallowed, because analytics must never be able to break sign-up.
 */
export function SignupStartBeacon() {
  const params = useSearchParams()
  const firedRef = useRef(false)
  const from = params?.get("from") ?? null
  const callbackUrl = params?.get("callbackUrl") ?? ""
  // On the way into a league: an invite page sends people here with its own path as the callback.
  const invite = callbackUrl.startsWith("/join") || callbackUrl.startsWith("/invite")

  useEffect(() => {
    if (firedRef.current) return
    firedRef.current = true
    void fetch("/api/analytics/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: ACQUISITION.SIGNUP_STARTED,
        path: window.location?.pathname ?? null,
        meta: { signup_path: window.location?.pathname ?? null, from, invite: invite ? "1" : undefined },
      }),
      keepalive: true,
    }).catch(() => {})
  }, [from, invite])

  return null
}
