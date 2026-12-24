import crypto from "crypto"

import { normalizePrivateKey } from "@/lib/apple/privateKeyPem"
import { hasAppleSigningKey, hasAppleSignInCredentials } from "@/lib/auth/appleSignInEnv"

/**
 * Sign in with Apple's "client secret" is not a secret string — it is an ES256
 * JWT we sign with the .p8 key from the Apple Developer portal, and Apple
 * rejects one whose lifetime exceeds 6 months (15,777,000 s). Generating it
 * here means nobody pastes a token that silently expires half a year later.
 *
 * Synchronous on purpose: NextAuth reads `clientSecret` off the provider
 * options while it builds each request's provider list, so it is exposed as a
 * getter in lib/auth.ts and must not return a Promise.
 */

const APPLE_AUDIENCE = "https://appleid.apple.com"
/** Well inside Apple's 15,777,000 s ceiling. */
export const APPLE_SECRET_LIFETIME_S = 150 * 24 * 60 * 60
/** Re-sign long before expiry, so a long-lived process never serves a stale one. */
const REFRESH_AFTER_S = 30 * 24 * 60 * 60

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url")
}

/** The .p8 as a key we can sign with. Apple only issues EC P-256 keys, so anything else is the wrong key. */
function parseApplePrivateKey(raw: string): crypto.KeyObject {
  const key = crypto.createPrivateKey(normalizePrivateKey(raw))
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("APPLE_PRIVATE_KEY is not an Apple .p8 key (EC P-256)")
  }
  return key
}

/**
 * Can Sign in with Apple actually run? lib/auth.ts asks before registering it and Settings asks
 * before offering Connect Apple. `hasAppleSignInCredentials` only knows the variables are filled in.
 *
 * Never throws: a signing key that is present but unreadable is "no".
 */
export function isAppleSignInReady(env: Record<string, string | undefined> = process.env): boolean {
  if (!hasAppleSignInCredentials(env)) return false
  if (!hasAppleSigningKey(env)) return true
  try {
    parseApplePrivateKey(env.APPLE_PRIVATE_KEY as string)
    return true
  } catch {
    return false
  }
}

/** For the server log when the variables are filled in but the key is no good. Says nothing about its contents. */
export const APPLE_KEY_UNREADABLE =
  "[apple-signin] Sign in with Apple is OFF: APPLE_PRIVATE_KEY cannot be read. Paste the whole .p8 file, " +
  "including its BEGIN and END lines, and redeploy. Every other way to sign in is unaffected."

export function buildAppleClientSecret(input: {
  clientId: string
  teamId: string
  keyId: string
  privateKey: string
  nowS?: number
}): string {
  const iat = input.nowS ?? Math.floor(Date.now() / 1000)
  const header = { alg: "ES256", kid: input.keyId.trim(), typ: "JWT" }
  const payload = {
    iss: input.teamId.trim(),
    iat,
    exp: iat + APPLE_SECRET_LIFETIME_S,
    aud: APPLE_AUDIENCE,
    sub: input.clientId.trim(),
  }
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`
  const key = parseApplePrivateKey(input.privateKey)
  // JWS ES256 wants the raw r||s form, not Node's default DER.
  const signature = crypto.sign("sha256", Buffer.from(signingInput), { key, dsaEncoding: "ieee-p1363" })
  return `${signingInput}.${base64url(signature)}`
}

let cached: { secret: string; issuedAtS: number; fingerprint: string } | null = null

/**
 * The client secret to hand NextAuth: generated from the signing key when one
 * is configured, else the legacy pasted APPLE_CLIENT_SECRET, else "".
 *
 * 🛑 MUST NOT THROW. NextAuth reads this on every /api/auth request, whichever way the person is
 * signing in, so an error here fails email sign-in and the session check for everybody. An
 * unreadable key gives "", which only Apple's own sign-in ever sees.
 */
export function resolveAppleClientSecret(env: Record<string, string | undefined> = process.env, nowS?: number): string {
  const now = nowS ?? Math.floor(Date.now() / 1000)
  if (!hasAppleSigningKey(env)) return env.APPLE_CLIENT_SECRET?.trim() ?? ""

  const clientId = env.APPLE_CLIENT_ID ?? ""
  const teamId = env.APPLE_TEAM_ID as string
  const keyId = env.APPLE_KEY_ID as string
  const fingerprint = `${clientId}|${teamId}|${keyId}`
  if (cached && cached.fingerprint === fingerprint && now - cached.issuedAtS < REFRESH_AFTER_S) {
    return cached.secret
  }
  let secret: string
  try {
    secret = buildAppleClientSecret({ clientId, teamId, keyId, privateKey: env.APPLE_PRIVATE_KEY as string, nowS: now })
  } catch {
    return ""
  }
  cached = { secret, issuedAtS: now, fingerprint }
  return secret
}

export function __resetAppleClientSecretCache(): void {
  cached = null
}

/**
 * Apple returns the user with a cross-site POST (`response_mode=form_post`).
 * NextAuth v4's PKCE, state and callback-url cookies default to SameSite=Lax, which a
 * browser does NOT send on a cross-site POST — so the callback fails with
 * "PKCE code_verifier cookie was missing" and nobody can sign in with Apple.
 * Those three cookies are re-declared SameSite=None (which requires Secure).
 *
 * Names keep NextAuth's own convention, so nothing else has to change. Returns
 * {} on plain http (local dev), where SameSite=None cannot be set at all.
 */
export function appleFormPostCookies(useSecureCookies: boolean) {
  if (!useSecureCookies) return {}
  const options = { httpOnly: true, sameSite: "none" as const, path: "/", secure: true }
  return {
    pkceCodeVerifier: {
      name: "__Secure-next-auth.pkce.code_verifier",
      options: { ...options, maxAge: 60 * 15 },
    },
    state: {
      name: "__Secure-next-auth.state",
      options: { ...options, maxAge: 60 * 15 },
    },
    callbackUrl: {
      name: "__Secure-next-auth.callback-url",
      options,
    },
  }
}
