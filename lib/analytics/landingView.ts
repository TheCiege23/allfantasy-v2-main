/**
 * Server-side admission control for `acquisition.landing_viewed`.
 *
 * A landing beacon is the one funnel event a caller can fire freely, so the server —
 * not the client — decides whether it counts. Three gates, each closing a specific way
 * the number could be inflated into a lie:
 *
 *  1. ANON-ID REQUIRED. The beacon is dropped unless the request carries the `af_anon_id`
 *     cookie that middleware sets on a real page load. A bot, uptime probe, or scripted
 *     POST straight at the API never loaded a page, so it has no cookie and cannot
 *     manufacture landing visits.
 *  2. DEDUPLICATION WINDOW. One landing view per anonymous visitor per window. React
 *     rerenders, StrictMode double-effects, duplicate requests, and back-navigation all
 *     reuse the same cookie jar and collapse to one event.
 *  3. BOUNDED METADATA. Only an allowlisted, length-capped set of fields is stored.
 *
 * The window is 30 minutes: long enough to absorb a visitor reading the page, opening a
 * pricing link, and returning, but short enough that a genuine later session on the same
 * device is still counted as a distinct visit. It is deliberately cookie-based rather
 * than a database lookup — the landing page is the highest-traffic surface on the site,
 * and a read-before-write on every visit would be the most expensive query we own.
 */

import { extractReferrerHost } from "@/lib/analytics/attribution"
import { getPublicSiteOrigin } from "@/lib/site-public-origin"

/** Marks that a landing view was already counted for this visitor. Value is the ISO time. */
export const LANDING_VIEW_DEDUPE_COOKIE = "af_lv_seen"

/** 30 minutes, in seconds. */
export const LANDING_VIEW_DEDUPE_WINDOW_SECONDS = 30 * 60

type LandingViewDecision =
  | { accept: true }
  | { accept: false; reason: "no_anon_id" | "duplicate_in_window" }

/**
 * Decide whether this landing beacon should be recorded.
 *
 * Never throws: a malformed cookie must not turn an analytics beacon into a 500.
 */
export function decideLandingView(input: {
  anonId: string | null
  dedupeCookie: string | undefined
}): LandingViewDecision {
  if (!input.anonId) return { accept: false, reason: "no_anon_id" }
  if (input.dedupeCookie) return { accept: false, reason: "duplicate_in_window" }
  return { accept: true }
}

/** Allowlisted, length-capped landing metadata. Everything else is discarded. */
const MAX_VALUE_LENGTH = 120

/**
 * Sanitize the client-supplied portion of a landing beacon.
 *
 * Only `landing_path` survives, and only its pathname — the query string is dropped
 * entirely rather than filtered, because an allowlist of *safe* query keys would still
 * leak the next unanticipated one (a reset token, an email in a share link). Campaign
 * data does not come from here at all; it is read server-side from the attribution
 * cookies, so nothing of value is lost by discarding the client's version.
 */
export function sanitizeLandingMeta(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  const source = raw as Record<string, unknown>
  const out: Record<string, string> = {}

  const path = source.landing_path ?? source.path
  if (typeof path === "string" && path.trim()) {
    let pathname = path.trim()
    try {
      // Accept either a bare path or a full URL; keep only the pathname.
      pathname = new URL(pathname, "http://placeholder.invalid").pathname
    } catch {
      pathname = pathname.split("?")[0].split("#")[0]
    }
    out.landing_path = pathname.slice(0, MAX_VALUE_LENGTH)
  }

  return out
}

/**
 * `acquisition.signup_started` rides the same three gates (2026-12-03): a beacon from the sign-up screen
 * is just as free to fire as a landing one. Its own cookie, so a landing view never suppresses the
 * sign-up start that follows it a minute later.
 */
export const SIGNUP_START_DEDUPE_COOKIE = "af_ss_seen"

/** 30 minutes, in seconds — the landing window, for the same reasons. */
export const SIGNUP_START_DEDUPE_WINDOW_SECONDS = 30 * 60

/** `acquisition.shared_report_opened`: a League Health report opened from a link sent to a league. Same three gates. */
export const SHARED_REPORT_DEDUPE_COOKIE = "af_sr_seen"
export const SHARED_REPORT_DEDUPE_WINDOW_SECONDS = 30 * 60

/** `acquisition.player_page_viewed`: a signed-out visit to a public player page. Same three gates, its own cookie. */
export const PLAYER_PAGE_DEDUPE_COOKIE = "af_pp_seen"
export const PLAYER_PAGE_DEDUPE_WINDOW_SECONDS = 30 * 60

const ENTRIES = new Set(["referrer", "direct", "inside"])

/**
 * Sanitize a player-page visit: the page's pathname, how the visitor reached it, and the outside site's host.
 *
 * Only the host is kept. A search engine's address can carry what the person typed, and a private page's
 * address can carry anything, so the rest of the referrer is dropped here even if a client sends it.
 */
export function sanitizePlayerPageMeta(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  const source = raw as Record<string, unknown>
  const out = sanitizeLandingMeta(raw)
  const host = typeof source.referrer === "string" ? extractReferrerHost(source.referrer, new URL(getPublicSiteOrigin()).hostname) : null
  if (host && source.entry === "referrer") return { ...out, entry: "referrer", referrer_host: host }
  if (typeof source.entry !== "string" || !ENTRIES.has(source.entry)) return out
  // An outside referrer we could not name (an app, a sign-in hop, our own domain) is not an outside visit.
  return { ...out, entry: source.entry === "referrer" ? "inside" : source.entry }
}

const SIGNUP_FROM = /^[a-z0-9_-]{1,40}$/i

/**
 * Sanitize the client-supplied portion of a sign-up start: the screen's pathname (`/signup`, or the app
 * shell's `/core/signup`), the ad's `from` tag when it is a plain tag, and `invite: "1"` when the person
 * is signing up on the way into a league. Everything else is discarded, and no query string is kept.
 */
export function sanitizeSignupStartMeta(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  const source = raw as Record<string, unknown>
  const out: Record<string, string> = {}
  const path = sanitizeLandingMeta({ landing_path: source.signup_path }).landing_path
  if (path) out.signup_path = path
  if (typeof source.from === "string" && SIGNUP_FROM.test(source.from)) out.from = source.from
  if (source.invite === "1" || source.invite === true) out.invite = "1"
  return out
}
