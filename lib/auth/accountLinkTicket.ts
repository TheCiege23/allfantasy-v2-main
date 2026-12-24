import { randomUUID } from "crypto"
import { decode, encode } from "next-auth/jwt"
import { resolveAuthSecret } from "@/lib/auth/resolve-auth-secret"

/**
 * "This trip to Google or Apple is to LINK it to the account that is signed in" — carried across the
 * redirect, because NextAuth's callback cannot tell a link from a sign-in and does not know who asked.
 *
 * Settings asks for a ticket (POST /api/user/connected-accounts/[providerId], signed in), and it comes
 * back with the browser as an encrypted, httpOnly cookie naming the person, their session and the
 * provider. lib/auth/accountLinkRequest guards the auth routes with it; linkProviderToAccount spends it.
 *
 * ⚠ PRESENT BUT UNUSABLE IS NOT THE SAME AS ABSENT. A link that expired on Google's page must be refused,
 * never finished as an ordinary sign-in — that would open a different account, which is the bug this
 * replaces. So the cookie outlives the ticket inside it, and outlives the 15 minutes NextAuth gives the
 * round trip: whenever NextAuth would still accept the callback, the cookie is there to say "link".
 */

export type LinkableProvider = "google" | "apple"

export function isLinkableProvider(value: unknown): value is LinkableProvider {
  return value === "google" || value === "apple"
}

/** Long enough for a password and a 2-step code at the provider. */
export const LINK_TICKET_TTL_S = 10 * 60
const COOKIE_MAX_AGE_S = 60 * 60
/** Its own key: a session cookie can never be read as a ticket, nor a ticket as a session. */
const SALT = "af-account-link"

export type LinkTicket = {
  id: string
  userId: string
  provider: LinkableProvider
  /** The session that asked. Signing out ends it, and with it the ticket. */
  sid: string
  sessionIat: number
}

/** Mirrors NextAuth's own rule for its cookies (https base URL), plus production, which is always https. */
export function authCookiesAreSecure(env: Record<string, string | undefined> = process.env): boolean {
  return (env.NEXTAUTH_URL ?? "").startsWith("https://") || env.NODE_ENV === "production"
}

export async function issueLinkTicket(input: Omit<LinkTicket, "id">): Promise<{ id: string; value: string } | null> {
  const secret = resolveAuthSecret()
  if (!secret) return null
  const id = randomUUID()
  const value = await encode({
    token: { lid: id, uid: input.userId, prv: input.provider, sid: input.sid, siat: input.sessionIat },
    secret,
    salt: SALT,
    maxAge: LINK_TICKET_TTL_S,
  })
  return { id, value }
}

/** The ticket, or null for anything expired, altered, or made for the other provider. Never throws. */
export async function readLinkTicket(value: string | null, provider: LinkableProvider): Promise<LinkTicket | null> {
  const secret = resolveAuthSecret()
  if (!value || !secret) return null
  const token = await decode({ token: value, secret, salt: SALT }).catch(() => null)
  if (!token || token.prv !== provider) return null
  if (typeof token.lid !== "string" || typeof token.uid !== "string") return null
  if (typeof token.sid !== "string" || typeof token.siat !== "number") return null
  return { id: token.lid, userId: token.uid, provider, sid: token.sid, sessionIat: token.siat }
}

export function linkTicketCookieName(): string {
  return authCookiesAreSecure() ? "__Secure-af.account-link" : "af.account-link"
}

/**
 * SameSite=None on https because Apple returns with a cross-site POST, which carries no Lax cookie (the
 * same reason as appleFormPostCookies). Sent only to the auth routes.
 */
function cookie(value: string, maxAge: number): string {
  const site = authCookiesAreSecure() ? "SameSite=None; Secure" : "SameSite=Lax"
  return `${linkTicketCookieName()}=${value}; Path=/api/auth; Max-Age=${maxAge}; HttpOnly; ${site}`
}
export const linkTicketCookie = (value: string): string => cookie(value, COOKIE_MAX_AGE_S)
export const clearedLinkTicketCookie = (): string => cookie("", 0)
/** Not a ticket, on purpose: a trip that comes back after its ticket was used up or withdrawn is refused. */
export const spentLinkTicketCookie = (): string => cookie("spent", COOKIE_MAX_AGE_S)

export function linkTicketFromCookieHeader(header: string | null): string | null {
  const prefix = `${linkTicketCookieName()}=`
  const hit = (header ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix))
  return hit?.slice(prefix.length) || null
}

/** What Settings › Connected Accounts says when the browser comes back. */
export const LINK_RESULTS = ["linked", "already", "taken", "has_other", "unverified", "expired", "failed"] as const
export type LinkResult = (typeof LINK_RESULTS)[number]

const RESULT_PARAM = "link_result"

export function linkResultUrl(provider: LinkableProvider, result: LinkResult): string {
  return `/settings?tab=connected&link=${provider}&${RESULT_PARAM}=${result}`
}
export function isLinkResultUrl(location: string | null): boolean {
  return Boolean(location?.includes(`&${RESULT_PARAM}=`))
}
