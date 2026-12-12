"use client"

import { Suspense, useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import Script from "next/script"
import { AuthRouteGlobalChrome } from "@/components/auth/AuthRouteGlobalChrome"
import { RouterCacheFreshness } from "@/components/shell/RouterCacheFreshness"
import { shouldRegisterServiceWorker } from "@/lib/pwa/shouldRegisterServiceWorker"
import { initPWA } from "@/lib/pwa"
import { isInIosAppClient } from "@/lib/platform/iosApp"

/*
 * ⚡ LOADED AFTER HYDRATION. These draw nothing on the first paint (a prompt or banner appears only
 * later, if at all), and as static imports they were in the first JavaScript of every page.
 * `ssr: false` keeps the server and first client render identical: both draw nothing.
 * See components/shell/LazyGlobalWidgets.tsx.
 */
const AgeConfirmationPrompt = dynamic(() => import("@/components/legal/AgeConfirmationPrompt"), { ssr: false })
const OfflineLineupSync = dynamic(() => import("@/components/pwa/OfflineLineupSync").then((m) => m.OfflineLineupSync), { ssr: false })
const NewVersionReload = dynamic(() => import("@/components/shell/NewVersionReload").then((m) => m.NewVersionReload), { ssr: false })
const CareerWidgetSync = dynamic(() => import("@/components/platform/CareerWidgetSync").then((m) => m.CareerWidgetSync), { ssr: false })

const AUTH_ROUTE_PREFIXES = ["/login", "/signup", "/signin", "/auth"]

/**
 * Paths where the entire global chrome (including AuthRouteGlobalChrome and
 * the service-worker lifecycle) must NOT render. These are the historical
 * auth shells where any extra body content would cause hydration drift, PLUS
 * the World Cup bracket routes.
 *
 * Why /brackets/world-cup: SafeGlobalChrome uses `usePathname()` to gate
 * chrome. On the server the hook returns the real pathname; on the client
 * during the first hydration tick it returns `null` and the bail above fires.
 * When the server renders chrome but the client renders null the trees differ →
 * React #418 hydration mismatch → #423 client-only fallback → Next.js activates
 * global error fallback activation → document-root mutation errors.
 * Adding the prefix here makes the server also render null for these paths so
 * both sides agree. Re-enable after the specific chrome culprit is bisected.
 */
const FULL_CHROME_BAIL_PREFIXES = [
  ...AUTH_ROUTE_PREFIXES,
  "/brackets/world-cup",
]

/**
 * Paths where DOM-mutating third-party scripts (Meta Pixel + Facebook SDK)
 * must NOT execute, but the React-only chrome (toaster, back-to-top, mode
 * toggle, service-worker lifecycle) is still safe to render. These cover
 * `/api/*` (so any not-found page served under an API path never injects the
 * pixel into the document), `/_next/*` (defensive), the username gate, and
 * the high-traffic product surfaces (`/dashboard`, `/brackets`) where the
 * Meta Pixel ↔ React hydration race has been observed crashing pages with
 * React #418/#423, HierarchyRequestError, and removeChild errors.
 */
const THIRD_PARTY_SCRIPT_BAIL_PREFIXES = [
  ...AUTH_ROUTE_PREFIXES,
  "/choose-username",
  "/dashboard",
  // `/core` (the canonical home) and `/league/*` carry the same DOM-heavy,
  // hydration-sensitive shells `/dashboard` did, and were never added here when
  // `/dashboard` was. Measured on /league/<id>: with the SDK injected an
  // intermittent `TypeError: Cannot read properties of null (reading
  // 'parentNode')` fires alongside FB's own "getLoginStatus can no longer be
  // called from http pages"; bailing the SDK here removed both, and restoring it
  // brought a fresh one back. NOTE this gate only suppresses the Facebook SDK —
  // the Meta Pixel is injected from app/layout.tsx and is NOT routed through
  // here, so conversion tracking is unaffected (verified: `fbq` still a
  // function, `window.FB` undefined).
  "/core",
  "/league",
  "/brackets",
  "/api",
  "/_next",
]

function matchesPrefix(
  pathname: string | null | undefined,
  prefixes: readonly string[],
): boolean {
  if (!pathname) return false
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

function isAuthPath(pathname: string | null | undefined): boolean {
  return matchesPrefix(pathname, AUTH_ROUTE_PREFIXES)
}

function shouldBailChrome(pathname: string | null | undefined): boolean {
  return matchesPrefix(pathname, FULL_CHROME_BAIL_PREFIXES)
}

function shouldBailThirdPartyScripts(
  pathname: string | null | undefined,
): boolean {
  return matchesPrefix(pathname, THIRD_PARTY_SCRIPT_BAIL_PREFIXES)
}

/**
 * Client-side service worker lifecycle. Runs in `useEffect` so the work happens
 * after hydration and never participates in the SSR/CSR diff. Mirrors the
 * previous inline `beforeInteractive` script behaviour: register when the flag
 * is on, otherwise unregister any stale registration and purge our caches.
 */
function ServiceWorkerLifecycle() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return
    }

    if (shouldRegisterServiceWorker()) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        /* ignore registration failures — non-critical */
      })
      /*
       * 🛑 `beforeinstallprompt` WAS ONLY EVER CAPTURED ON AUTH ROUTES, WHICH IS THE ONE
       * PLACE IT IS USELESS. `initPWA` attaches the listener that stores the install
       * prompt, and its only caller was `ServiceWorkerRegistration`, mounted solely by
       * `AuthRouteGlobalChrome` (/login, /signup). The browser fires the event once, early;
       * a signed-in user on /core never had it captured, so `canInstallApp()` was
       * permanently false and every install affordance fell back to a manual alert.
       *
       * It only adds listeners — it does NOT register a service worker (see PWAClient) — so
       * there is no duplicate registration with the line above, and it is idempotent via
       * its own `initialized` guard. Gated on the same flag because a browser will not fire
       * the event without a service worker anyway.
       *
       * This is the same shape as the push opt-in: built, correct, and mounted where it
       * could not do its job.
       */
      initPWA()
      return
    }

    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations.map((reg) => {
            const scriptUrl =
              reg.active?.scriptURL ||
              reg.waiting?.scriptURL ||
              reg.installing?.scriptURL ||
              ""
            if (!scriptUrl.includes("/sw.js")) {
              return Promise.resolve(false)
            }
            return reg.unregister()
          }),
        ),
      )
      .catch(() => {
        /* ignore — purely cleanup */
      })

    if (typeof caches === "undefined") return
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("AllFantasy-"))
            .map((key) => caches.delete(key)),
        ),
      )
      .catch(() => {
        /* ignore — purely cleanup */
      })
  }, [])

  return null
}

/**
 * The Facebook JS SDK sets Facebook cookies — tracking — so the iOS app never
 * loads it (lib/platform/iosApp).
 *
 * 🛑 RENDERED ONLY AFTER MOUNT, BECAUSE THE SERVER CANNOT SEE THE iOS MARKER
 * (2026-09-28). The gate used to sit in the render: `!isInIosAppClient()`. On
 * the server that is always false, so the server rendered this <Script>, and
 * Next.js emits an `afterInteractive` script from the server as
 * `<link rel="preload" as="script">`. The app then FETCHED the SDK from
 * connect.facebook.net on `/`, `/privacy` and `/terms` even though it never ran
 * it — measured with a WebKit probe on the app's User-Agent: one request, `FB`
 * undefined, no cookies. Waiting for mount keeps it out of the server HTML, so
 * the only render that decides is one that can read the User-Agent. The web
 * loses nothing: `afterInteractive` already waited for hydration.
 */
function FacebookSdkScript({ appId }: { appId: string }) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])
  if (!mounted || isInIosAppClient()) return null
  return (
    <Script
      src={`https://connect.facebook.net/en_US/sdk.js#xfbml=1&version=v25.0&appId=${appId}`}
      // After the page has loaded, not as it becomes interactive: the SDK is a large third-party
      // script nothing on the first screen needs, and running it during load is blocking time.
      strategy="lazyOnload"
      crossOrigin="anonymous"
    />
  )
}

interface SafeGlobalChromeProps {
  fbAppId?: string
}

/**
 * Render-once umbrella for every piece of root chrome that must NOT execute on
 * auth routes (`/login`, `/signup`, `/signin`, `/auth/*`).
 *
 * Detection runs entirely inside a client component using `usePathname()` so it
 * does not depend on the middleware-injected `x-af-pathname` header surviving
 * the upstream proxy. The component is rendered as part of the root layout for
 * every request, so the server-rendered HTML and the client tree are always
 * consistent — eliminating the hydration mismatches (#418/#423,
 * HierarchyRequestError, NotFoundError) that previously crashed `/login` on
 * Railway when the header was stripped.
 */
export function SafeGlobalChrome({
  fbAppId = "",
}: SafeGlobalChromeProps) {
  const pathname = usePathname()
  // EMERGENCY HARD BAIL: /brackets root has been crashing with React #418/#423,
  // HierarchyRequestError, and body-wipe even after the page was rolled back to
  // the minimal Phase 6 hardened JSX. The culprit lives somewhere in this chrome
  // umbrella (third-party scripts, double SW registration, Toaster portal, etc.).
  // While we bisect, refuse to mount ANY chrome on the exact /brackets path, and
  // also treat an unknown pathname (first client render) as unsafe.
  if (pathname === null || pathname === undefined) {
    return null
  }
  if (pathname === "/brackets") {
    return null
  }
  if (shouldBailChrome(pathname)) {
    return null
  }

  // On product surfaces and any /api/* fallback render, keep the React-only
  // chrome but suppress the DOM-mutating third-party scripts that race
  // against React hydration.
  const allowThirdPartyScripts = !shouldBailThirdPartyScripts(pathname)
  const renderFacebookSdk = allowThirdPartyScripts && Boolean(fbAppId)

  return (
    <>
      <ServiceWorkerLifecycle />
      {isAuthPath(pathname) ? null : <OfflineLineupSync />}
      {isAuthPath(pathname) ? null : <NewVersionReload />}
      {/* iOS app only: keeps the home-screen career widget current on open and resume. */}
      {isAuthPath(pathname) ? null : <CareerWidgetSync />}
      {/* Suspense: it reads useSearchParams, which must not bail a static page out of prerendering. */}
      {isAuthPath(pathname) ? null : (
        <Suspense fallback={null}>
          <RouterCacheFreshness />
        </Suspense>
      )}

      {renderFacebookSdk ? <div id="fb-root" /> : null}
      {renderFacebookSdk ? <FacebookSdkScript appId={fbAppId} /> : null}

      {/*
        Mounted here rather than in the root layout so it inherits this component's route
        bailouts: it must never appear on /login, /signup or /auth/* — asking someone to
        confirm their age on top of the signup form they are already filling in would be
        both confusing and redundant. It self-hides for signed-out visitors.
      */}
      {isAuthPath(pathname) ? null : <AgeConfirmationPrompt />}

      <AuthRouteGlobalChrome />
    </>
  )
}

