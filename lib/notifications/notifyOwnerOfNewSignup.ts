import "server-only"
import { appSourceFrom, APP_SOURCE_COOKIE, type AppSource } from "./appSource"
import { notifySupportOfSignup } from "./supportAlerts"

/**
 * Exported so every OTHER owner alert (outages, partner inquiries, the support inbox) goes to
 * one address, not a copy per sender. New-signup alerts no longer use it: since 2026-12-03 they
 * go to support@allfantasy.ai (lib/notifications/supportAlerts.ts), at the owner's request.
 */
export const OWNER_EMAIL = "allfantasysportsapp@gmail.com"

export type NewSignupMethod = "email" | "phone" | "sleeper" | `oauth:${string}`

export interface NewSignupNotification {
  email: string | null
  method: NewSignupMethod
  userId: string
  username: string | null
  /** Website, iPhone app or Android app. Omitted → "web". */
  source?: AppSource
  createdAt?: Date
}

/**
 * Where the current request came from, for the signup email. Reads the User-Agent (iOS app) and
 * the `af_app` cookie (Android app). Outside a request scope it answers "web" rather than throw.
 * `next/headers` is imported dynamically: SocialAccountLinkingService must never pull it into a
 * non-request server context.
 */
export async function currentRequestAppSource(): Promise<AppSource> {
  try {
    const { headers, cookies } = await import("next/headers")
    const [h, c] = await Promise.all([headers(), cookies()])
    return appSourceFrom({ userAgent: h.get("user-agent"), appCookie: c.get(APP_SOURCE_COOKIE)?.value })
  } catch {
    return "web"
  }
}

/**
 * Emails support@allfantasy.ai exactly once when a NEW AppUser account is created.
 *
 * Deliberately called ONLY on the create branch of a signup, never on
 * find-existing / update — that is what keeps login and repeat visits silent.
 *
 * Fire-and-forget: every failure path is swallowed. Signup must never be blocked,
 * delayed, or failed by this notification, so callers should NOT await it. It is
 * async only so a caller may `void` it; it resolves rather than rejects.
 *
 * Callers pass `source`, read while the request is still in scope: a `void`ed call that
 * finishes after the response cannot rely on reading headers.
 *
 * Not wired to NextAuth `events.createUser`: lib/auth.ts uses strategy "jwt" with no
 * adapter, so that event is never emitted. The real create sites are hooked instead.
 */
export async function notifyOwnerOfNewSignup(
  signup: NewSignupNotification
): Promise<void> {
  try {
    await notifySupportOfSignup({
      method: signup.method,
      source: signup.source ?? "web",
      userId: signup.userId,
      email: signup.email,
      username: signup.username,
      createdAt: signup.createdAt,
    })
  } catch (err) {
    // Never propagate — a broken notification must not affect the signup.
    console.warn("[notifyOwnerOfNewSignup] non-blocking failure:", err)
  }
}
