import { YAHOO_SNAPSHOT_RECEIVER_PATH } from "@/lib/league-import/yahoo/snapshot/yahooSnapshotBookmarklet"

/**
 * Cross-Origin-Opener-Policy (work order 2026-12-12 §7.5). Edge-safe: middleware imports it.
 *
 * `same-origin-allow-popups` cuts the link to any CROSS-origin page that opened ours (tab-nabbing,
 * cross-window leaks), while windows WE open (OAuth, share sheets) keep working.
 *
 * 🛑 ONE FLOW NEEDS A CROSS-ORIGIN OPENER AND MUST BE EXEMPT. The "Send to AllFantasy" bookmark runs
 * on a Yahoo league page and opens `/import/yahoo-receive`, which talks back to Yahoo through
 * `window.opener` (components/core-app/import/YahooSnapshotReceiver.tsx). With COOP on that page the
 * opener is null and the import silently shows "orphan". A signed-out user reaches it through
 * `/login?callbackUrl=/import/yahoo-receive`, and a browser that sees COOP on ANY page in that window
 * severs the opener for good, so that login hop is exempt too. Nothing else is.
 */
export const COOP_VALUE = "same-origin-allow-popups"

export function crossOriginOpenerPolicyFor(pathname: string, searchParams: URLSearchParams): string | null {
  if (pathname === YAHOO_SNAPSHOT_RECEIVER_PATH) return null
  if (pathname === "/login" || pathname === "/signin") {
    const callback = searchParams.get("callbackUrl") ?? ""
    // An absolute URL is parsed for its path; a relative one is cut at its query or fragment. No
    // placeholder base URL: the DB-first host census reads any https:// literal as a fetch.
    let callbackPath = callback.split(/[?#]/)[0]
    if (/^[a-z][a-z0-9+.-]*:/i.test(callback)) {
      try {
        callbackPath = new URL(callback).pathname
      } catch {
        /* not a URL: compare as given */
      }
    }
    if (callbackPath === YAHOO_SNAPSHOT_RECEIVER_PATH) return null
  }
  return COOP_VALUE
}
