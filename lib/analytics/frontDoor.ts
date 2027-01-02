/**
 * What visitors do on the front pages before they sign up (2027-01-02): search a player, tap an app store
 * badge, scroll. Until now only "arrived" and "opened sign-up" were recorded, so nobody could say what the
 * people in between had done.
 *
 * Same three gates as a landing view (lib/analytics/landingView.ts), with one difference. A landing view
 * counts once per visitor per window; here a visitor counts once per THING they did, so the cookie lists
 * what was already counted. Searching twice is one search; a search that found nobody is its own row.
 *
 * ⚠ NEVER WHAT WAS TYPED, AND NEVER WHICH PLAYER. Only that a search happened, its sport and how it ended.
 */

export const FRONT_DOOR_COOKIE = "af_fd_seen"
export const FRONT_DOOR_WINDOW_SECONDS = 30 * 60

/** How much of the page somebody reached. The first step only says that they scrolled at all. */
export const SCROLL_DEPTHS = [10, 25, 50, 75, 100] as const

const PAGE = /^[a-z-]{1,24}$/
const SEARCH_RESULTS = new Set(["answered", "no_match", "failed"])
const SPORT = /^[A-Z]{2,8}$/
const STORES = new Set(["app_store", "google_play"])

type Clean = Record<string, string>

function pageOf(raw: unknown): { source: Record<string, unknown>; page: string } | null {
  if (!raw || typeof raw !== "object") return null
  const source = raw as Record<string, unknown>
  return typeof source.page === "string" && PAGE.test(source.page) ? { source, page: source.page } : null
}

export function sanitizePlayerSearch(raw: unknown): Clean {
  const from = pageOf(raw)
  if (!from || typeof from.source.result !== "string" || !SEARCH_RESULTS.has(from.source.result)) return {}
  const { sport } = from.source
  return {
    page: from.page,
    result: from.source.result,
    ...(typeof sport === "string" && SPORT.test(sport) ? { sport } : {}),
  }
}

export function sanitizeStoreTap(raw: unknown): Clean {
  const from = pageOf(raw)
  if (!from || typeof from.source.store !== "string" || !STORES.has(from.source.store)) return {}
  return { page: from.page, store: from.source.store }
}

export function sanitizeScroll(raw: unknown): Clean {
  const from = pageOf(raw)
  const depth = Number(from?.source.depth)
  if (!from || !(SCROLL_DEPTHS as readonly number[]).includes(depth)) return {}
  return { page: from.page, depth: String(depth) }
}

/** What the cookie remembers about one event, or null when nothing worth recording was left of it. */
export function frontDoorKind(meta: Clean): string | null {
  const parts = [meta.page, meta.result ?? meta.store ?? meta.depth, meta.sport]
  return parts[0] && parts[1] ? parts.filter(Boolean).join("-") : null
}

/** A visitor cannot make the cookie grow without end; the oldest entries fall off. */
const MAX_KINDS = 40

export function readKinds(cookie: string | undefined): string[] {
  return (cookie ?? "").split(".").filter(Boolean)
}

export function writeKinds(seen: readonly string[], kind: string): string {
  return [...seen, kind].slice(-MAX_KINDS).join(".")
}
