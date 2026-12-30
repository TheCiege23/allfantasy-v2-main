/**
 * Post-credential-signup navigation: never land successful signups on auth shells,
 * and only honor explicit in-app return paths (Slice 8 — Neon/Prisma app; not Supabase).
 */

import { isSafeInternalPath } from "@/lib/auth/auth-intent-resolver"
import { canonicalizeProductRoute } from "@/lib/routing/canonicalizeProductRoute"

export function pathnameFromPathAndQuery(pathAndQuery: string): string {
  const t = pathAndQuery.trim()
  const q = t.indexOf("?")
  return q === -1 ? t : t.slice(0, q)
}

/** Login, signup, NextAuth, and raw API paths must never be the post-signup landing target. */
export function isAuthEntrySurfacePathname(pathname: string): boolean {
  const p = pathname || "/"
  if (p === "/login" || p.startsWith("/login/")) return true
  if (p === "/signup" || p.startsWith("/signup/")) return true
  if (p.startsWith("/api")) return true
  return false
}

/**
 * Allowed relative destinations after successful credential signup (before optional /verify hop).
 * Rejects open redirects (caller must still enforce same-origin / leading slash).
 * Old product shells (/leagues, /brackets, /af-legacy, /app, /web) are not allowed here — use
 * {@link canonicalizeProductRoute} on resolved login/invite URLs instead.
 */
export function isAllowedSignupPostAuthDestination(
  pathAndQuery: string,
  isAdmin: boolean | undefined
): boolean {
  const pathname = pathnameFromPathAndQuery(pathAndQuery)
  if (isAuthEntrySurfacePathname(pathname)) return false
  if (pathname.startsWith("/leagues/")) return false
  // /brackets/* are valid post-auth destinations — bracket pool links must survive login redirects.
  // Do NOT block /brackets/leagues/[id] here; canonicalizeProductRoute now preserves these paths.
  if (pathname === "/af-legacy" || pathname.startsWith("/af-legacy/")) return false
  if (pathname === "/app" || pathname.startsWith("/app/")) return false
  if (pathname === "/web" || pathname.startsWith("/web/")) return false
  // /core is the signed-in home; /dashboard remains allowed for existing deep links.
  if (pathname === "/core" || pathname.startsWith("/core/")) return true
  if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) return true
  if (pathname === "/world-cup-intro") return true
  if (pathname.startsWith("/invite/")) return true
  if (pathname.startsWith("/join/")) return true
  if (pathname.startsWith("/verify")) return true
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return isAdmin !== false
  }
  if (pathname === "/onboarding" || pathname.startsWith("/onboarding/")) return true
  if (pathname === "/league" || pathname.startsWith("/league/")) return true
  return false
}

/**
 * A new account's first screen when the person was not on their way anywhere (owner's call, 2026-12-29).
 * `from=signup` lets /import send someone who already plays here to their leagues instead
 * (lib/league-import/returningAccount.ts), because Google and Apple sign up and sign in with one button.
 */
export const FIRST_RUN_IMPORT_PATH = "/import?from=signup"

/** The signed-in home by any of its names: "take me into the app", not a place someone was headed. */
const HOME_PATHS = new Set(["", "/core", "/dashboard"])

/**
 * Where the sign-up screen goes once the account exists: the page the person came from, or the import
 * when there is none.
 *
 * Bare /core counts as none. The installed app opens at /core, and signed out that becomes
 * `/login?callbackUrl=/core`, so everyone who taps "Sign up" there carries it. A /core link with a
 * screen or a query (`/core/players`, `/core?league=…`) is a real destination and is kept.
 *
 * `next` is read only when there is no `callbackUrl`. A dozen links (the bracket pages, a purchase, a
 * locked feature) send only that, and the screen used to ignore it.
 */
export function signupDestination(
  callbackUrl: string | null | undefined,
  next?: string | null
): string {
  const requested = isSafeInternalPath(callbackUrl)
    ? callbackUrl.trim()
    : isSafeInternalPath(next)
      ? canonicalizeProductRoute(next)
      : null
  if (!requested) return FIRST_RUN_IMPORT_PATH
  if (HOME_PATHS.has(requested.replace(/\/+$/, ""))) return FIRST_RUN_IMPORT_PATH
  if (isAuthEntrySurfacePathname(pathnameFromPathAndQuery(requested))) return FIRST_RUN_IMPORT_PATH
  return requested
}

function pathAndQueryFromMaybeAbsoluteUrl(maybeUrl: string): string {
  const t = maybeUrl.trim()
  try {
    const u = new URL(t)
    return u.pathname + u.search
  } catch {
    return t.startsWith("/") ? t : `/${t}`
  }
}

/**
 * NextAuth may return a URL that points at /login or /api/auth even when credentials succeeded.
 * Prefer a safe path+query for client navigation.
 */
export function pickPostCredentialSignupNavigation(
  signInResultUrl: string | null | undefined,
  callbackTarget: string
): string {
  const safeTarget = canonicalizeProductRoute(callbackTarget)
  if (!signInResultUrl) return safeTarget
  const pq = pathAndQueryFromMaybeAbsoluteUrl(signInResultUrl)
  if (!isAllowedSignupPostAuthDestination(pq, undefined)) return safeTarget
  return canonicalizeProductRoute(pq)
}
