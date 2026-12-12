"use client"

import { usePathname } from "next/navigation"
import dynamic from "next/dynamic"
import { Toaster } from "sonner"
import { BackToTop } from "@/components/BackToTop"
import { ErrorTrackingInit } from "@/components/error-handling/ErrorTrackingInit"
import { GlobalModeToggle } from "@/components/theme/GlobalModeToggle"

/*
 * ⚡ LOADED AFTER HYDRATION: none of these draws anything on the first paint, and as static imports
 * they were in the first JavaScript of every page. ErrorTrackingInit stays static so errors during
 * load are still caught. See components/shell/LazyGlobalWidgets.tsx.
 */
const SyncProfilePreferences = dynamic(() => import("@/components/auth/SyncProfilePreferences"), { ssr: false })
const SessionIdleMonitor = dynamic(() => import("@/components/auth/SessionIdleMonitor"), { ssr: false })
const WebVitalsTracker = dynamic(() => import("@/components/performance/WebVitalsTracker"), { ssr: false })
const ServiceWorkerRegistration = dynamic(() => import("@/components/pwa/ServiceWorkerRegistration"), { ssr: false })
const ReferralTracker = dynamic(() => import("@/components/referral/ReferralTracker").then((m) => m.ReferralTracker), { ssr: false })
const TimeEngineClientSync = dynamic(() => import("@/components/time/TimeEngineClientSync").then((m) => m.TimeEngineClientSync), { ssr: false })

const AUTH_ROUTE_PREFIXES = ["/login", "/signup", "/signin", "/auth"]

/**
 * Paths where ALL chrome (Toaster portal, SW reg, GlobalModeToggle, etc.)
 * must be suppressed to prevent hydration mismatches. Mirrors the list in
 * SafeGlobalChrome — keep them in sync.
 *
 * /brackets/world-cup is included because usePathname() returns null during
 * the first client render tick (before the router initialises). On the server
 * the real pathname is returned and chrome would render; on the client the
 * null bail fires and chrome returns null → server/client tree mismatch →
 * React #418/#423 → HierarchyRequestError. Adding the prefix here ensures
 * both sides agree on null output.
 */
const FULL_CHROME_BAIL_PREFIXES = [
  ...AUTH_ROUTE_PREFIXES,
  "/brackets/world-cup",
]

function shouldBailChrome(pathname: string | null): boolean {
  if (!pathname) return false
  return FULL_CHROME_BAIL_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

export function AuthRouteGlobalChrome() {
  const pathname = usePathname()

  // Bail when pathname is unknown (first client render tick before router
  // initialises). This matches the server's null output for unknown paths
  // so both sides of hydration agree.
  if (pathname === null || pathname === undefined) {
    return null
  }
  // Bail on /brackets root — crashing after Phase 6 page rollback.
  if (pathname === "/brackets") {
    return null
  }

  if (shouldBailChrome(pathname)) {
    return null
  }

  return (
    <>
      <ErrorTrackingInit />
      <WebVitalsTracker />
      <ServiceWorkerRegistration />
      <ReferralTracker />
      <SyncProfilePreferences />
      <TimeEngineClientSync />
      <SessionIdleMonitor />
      <GlobalModeToggle />
      <Toaster position="top-center" richColors closeButton />
      <BackToTop />
    </>
  )
}
