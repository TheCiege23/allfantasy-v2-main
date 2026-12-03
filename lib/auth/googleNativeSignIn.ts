import "server-only"

import { createHash } from "node:crypto"
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"

/**
 * Native Sign in with Google, for the iOS app (ios-app/ GoogleSignInHandler.swift).
 *
 * WHY. Half of new accounts are made with Google on the website, and every one of them carries a
 * random password nobody knows. Inside the app the website runs in a WKWebView, where Google
 * refuses OAuth outright (`disallowed_useragent`), so the Google button was hidden there and those
 * people could not get in at all. Reported 2026-12-02: "I created an account (via Google) on the
 * site. But Google was not an option on the App."
 *
 * HOW, AND WHY IT IS ALLOWED. The app opens Google's own page in ASWebAuthenticationSession — the
 * system browser sheet Google's policy names as the supported way for a native app (it is not an
 * embedded WebView, so Google does not refuse it). It is a standard OAuth 2.0 authorization-code
 * flow with PKCE against our iOS OAuth client, and the app trades the code for Google's signed ID
 * token. No secret is involved: an iOS client has none, PKCE stands in for it.
 *
 * WHAT IS CHECKED HERE. The ID token is a JWT signed by Google (keys at
 * www.googleapis.com/oauth2/v3/certs): issuer Google, audience OUR iOS client id (a token Google
 * issued to some other app is refused), not expired and minted in the last 10 minutes, and carrying
 * the nonce THIS page asked for — the page makes a random nonce, the app hands Google its sha256,
 * and the token comes back holding that hash. A token lifted from somewhere else does not carry it.
 * Google must also say the email is verified; an unverified address is refused outright, because
 * the email is what attaches this sign-in to an account made on the website.
 *
 * THE SAME ACCOUNT AS THE WEB GOOGLE BUTTON. Google's `sub` identifies the Google account itself,
 * the same value for every OAuth client, and NextAuth's web Google provider stores exactly that as
 * `providerAccountId`. So the account is linked through the same `linkSocialAccountToAppUser` call
 * the web callback makes (provider "google"): someone who signed up with Google on the website
 * lands in that same account in the app, with every account-takeover protection that call carries.
 */

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"]
const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs")
const MAX_TOKEN_AGE = "10m"
const IOS_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/

/**
 * The iOS OAuth client id from Google Cloud Console (type "iOS", bundle id ai.allfantasy.app).
 * Not a secret — it ships inside the app. Null when unset or malformed: then nothing is accepted.
 */
export function googleNativeAudience(env: NodeJS.ProcessEnv = process.env): string | null {
  const id = env.GOOGLE_IOS_CLIENT_ID?.trim() ?? ""
  return IOS_CLIENT_ID_PATTERN.test(id) ? id : null
}

let defaultJwks: JWTVerifyGetKey | null = null
function googleJwks(): JWTVerifyGetKey {
  defaultJwks ??= createRemoteJWKSet(GOOGLE_JWKS_URL)
  return defaultJwks
}

export function sha256HexOf(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex")
}

export type VerifiedGoogleIdentity = {
  sub: string
  email: string
  name: string | null
  picture: string | null
}

/**
 * Verify an ID token from the app's Google sheet. Returns null for anything that is not a fresh
 * token Google issued to our iOS client, for this nonce, for a verified email. Never throws.
 */
export async function verifyGoogleNativeIdToken(
  idToken: unknown,
  rawNonce: unknown,
  opts: { jwks?: JWTVerifyGetKey; audience?: string | null } = {},
): Promise<VerifiedGoogleIdentity | null> {
  const token = typeof idToken === "string" ? idToken.trim() : ""
  const nonce = typeof rawNonce === "string" ? rawNonce.trim() : ""
  if (!token || token.length > 8192 || nonce.length < 16 || nonce.length > 256) return null
  const audience = opts.audience === undefined ? googleNativeAudience() : opts.audience
  if (!audience) return null
  try {
    const { payload } = await jwtVerify(token, opts.jwks ?? googleJwks(), {
      issuer: GOOGLE_ISSUERS,
      audience,
      maxTokenAge: MAX_TOKEN_AGE,
      algorithms: ["RS256"],
    })
    if (typeof payload.sub !== "string" || !payload.sub) return null
    // `azp` is the client that asked; for an iOS client it equals `aud`. A mismatch means the
    // token was minted for one client on behalf of another, which this flow never does.
    if (payload.azp !== undefined && payload.azp !== audience) return null
    if (payload.nonce !== sha256HexOf(nonce)) return null
    // Google sends a boolean. Anything but `true` is unverified, and unverified is refused.
    if (payload.email_verified !== true) return null
    const email = typeof payload.email === "string" ? payload.email.trim() : ""
    if (!email.includes("@")) return null
    const name = typeof payload.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 80) : null
    const picture =
      typeof payload.picture === "string" && payload.picture.startsWith("https://") ? payload.picture : null
    return { sub: payload.sub, email, name, picture }
  } catch {
    return null
  }
}

/**
 * The `google-native` credentials provider's authorize step: verify, then link exactly as the web
 * Google callback does (lib/auth.ts signIn callback → linkSocialAccountToAppUser).
 */
export async function authorizeGoogleNative(credentials: Record<string, unknown> | undefined) {
  const identity = await verifyGoogleNativeIdToken(credentials?.idToken, credentials?.nonce)
  if (!identity) return null

  const { linkSocialAccountToAppUser } = await import("@/lib/auth/SocialAccountLinkingService")
  const linked = await linkSocialAccountToAppUser({
    provider: "google",
    providerAccountId: identity.sub,
    type: "oauth",
    email: identity.email,
    emailVerified: true,
    name: identity.name,
    image: identity.picture,
  })

  const { activeAccountRestriction, ACCOUNT_SUSPENDED_ERROR } = await import("@/lib/moderation/accountSuspension")
  if (await activeAccountRestriction(linked.id)) throw new Error(ACCOUNT_SUSPENDED_ERROR)

  return {
    id: linked.id,
    email: linked.email,
    name: linked.displayName || linked.username || linked.email,
    username: linked.username,
    image: linked.avatarUrl,
  }
}
