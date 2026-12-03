// @vitest-environment node
/**
 * Native Sign in with Google (lib/auth/googleNativeSignIn). Tokens are signed here with a local key
 * standing in for Google's, so nothing calls Google. Each refusal case changes ONE thing from a
 * token that is accepted, so every "null" is shown to come from that one difference.
 */
import { createHash } from "node:crypto"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey, type KeyLike } from "jose"

const link = vi.hoisted(() => ({ fn: vi.fn() }))
const restriction = vi.hoisted(() => ({ value: null as unknown }))
vi.mock("@/lib/auth/SocialAccountLinkingService", () => ({ linkSocialAccountToAppUser: link.fn }))
vi.mock("@/lib/moderation/accountSuspension", () => ({
  activeAccountRestriction: async () => restriction.value,
  ACCOUNT_SUSPENDED_ERROR: "ACCOUNT_SUSPENDED",
}))

const AUD = "123456789012-abcdefghijklmnop0123456789abcdef.apps.googleusercontent.com"
const WEB_CLIENT = "123456789012-webclientwebclientwebclient0000.apps.googleusercontent.com"
const NONCE = "f".repeat(64)
const sha = (v: string) => createHash("sha256").update(v).digest("hex")

let privateKey: KeyLike
let otherKey: KeyLike
let jwks: JWTVerifyGetKey

beforeAll(async () => {
  const pair = await generateKeyPair("RS256")
  privateKey = pair.privateKey
  otherKey = (await generateKeyPair("RS256")).privateKey
  const jwk = await exportJWK(pair.publicKey)
  jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: "g1", alg: "RS256", use: "sig" }] })
})

beforeEach(() => {
  link.fn.mockReset()
  link.fn.mockResolvedValue({ id: "user-g", email: "fan@gmail.com", username: "gfan", displayName: "Gina", avatarUrl: null })
  restriction.value = null
})

type Over = {
  iss?: string
  aud?: string
  nonce?: string | null
  iatOffset?: number
  expOffset?: number
  key?: KeyLike
  sub?: string
  claims?: Record<string, unknown>
}

async function token(over: Over = {}) {
  const now = Math.floor(Date.now() / 1000) + (over.iatOffset ?? 0)
  const body: Record<string, unknown> = {
    azp: over.aud ?? AUD,
    email: "fan@gmail.com",
    email_verified: true,
    name: "Gina Fan",
    picture: "https://lh3.googleusercontent.com/a/photo",
    ...(over.claims ?? {}),
  }
  if (over.nonce !== null) body.nonce = over.nonce ?? sha(NONCE)
  return new SignJWT(body)
    .setProtectedHeader({ alg: "RS256", kid: "g1" })
    .setIssuer(over.iss ?? "https://accounts.google.com")
    .setAudience(over.aud ?? AUD)
    .setSubject(over.sub ?? "109876543210987654321")
    .setIssuedAt(now)
    .setExpirationTime(now + (over.expOffset ?? 3600))
    .sign(over.key ?? privateKey)
}

async function verify(t: string, nonce = NONCE, audience: string | null = AUD) {
  const { verifyGoogleNativeIdToken } = await import("@/lib/auth/googleNativeSignIn")
  return verifyGoogleNativeIdToken(t, nonce, { jwks, audience })
}

describe("verifyGoogleNativeIdToken", () => {
  it("accepts a fresh Google token for our iOS client, this nonce, and a verified email", async () => {
    expect(await verify(await token())).toEqual({
      sub: "109876543210987654321",
      email: "fan@gmail.com",
      name: "Gina Fan",
      picture: "https://lh3.googleusercontent.com/a/photo",
    })
  })

  it("accepts Google's bare-host issuer form too", async () => {
    expect(await verify(await token({ iss: "accounts.google.com" }))).not.toBeNull()
  })

  it("refuses a token issued to another client (bad aud)", async () => {
    expect(await verify(await token({ aud: WEB_CLIENT }))).toBeNull()
  })

  it("refuses a token whose azp names a different client than its aud", async () => {
    expect(await verify(await token({ claims: { azp: WEB_CLIENT } }))).toBeNull()
  })

  it("refuses a token not issued by Google (bad iss)", async () => {
    expect(await verify(await token({ iss: "https://evil.example" }))).toBeNull()
  })

  it("refuses a token signed by a key that is not Google's", async () => {
    expect(await verify(await token({ key: otherKey }))).toBeNull()
  })

  it("refuses an expired token", async () => {
    expect(await verify(await token({ iatOffset: -120, expOffset: 60 }))).toBeNull()
  })

  it("refuses a token minted more than 10 minutes ago, even if not yet expired", async () => {
    expect(await verify(await token({ iatOffset: -11 * 60 }))).toBeNull()
  })

  it("refuses a token carrying a different nonce (replayed from another sign-in)", async () => {
    expect(await verify(await token({ nonce: sha("a".repeat(64)) }))).toBeNull()
  })

  it("refuses a token with no nonce at all", async () => {
    expect(await verify(await token({ nonce: null }))).toBeNull()
  })

  it("refuses the raw nonce in place of its hash", async () => {
    expect(await verify(await token({ nonce: NONCE }))).toBeNull()
  })

  it("refuses an unverified email", async () => {
    expect(await verify(await token({ claims: { email_verified: false } }))).toBeNull()
  })

  it("refuses a string 'true' for email_verified (Google sends a boolean)", async () => {
    expect(await verify(await token({ claims: { email_verified: "true" } }))).toBeNull()
  })

  it("refuses a token with no email", async () => {
    expect(await verify(await token({ claims: { email: undefined } }))).toBeNull()
  })

  it("refuses everything when the iOS client id is not configured", async () => {
    expect(await verify(await token(), NONCE, null)).toBeNull()
  })

  it("refuses junk without throwing", async () => {
    expect(await verify("not.a.jwt")).toBeNull()
    expect(await verify(await token(), "short")).toBeNull()
  })
})

describe("googleNativeAudience", () => {
  it("reads GOOGLE_IOS_CLIENT_ID and ignores anything that is not an OAuth client id", async () => {
    const { googleNativeAudience } = await import("@/lib/auth/googleNativeSignIn")
    expect(googleNativeAudience({ GOOGLE_IOS_CLIENT_ID: ` ${AUD} ` } as unknown as NodeJS.ProcessEnv)).toBe(AUD)
    expect(googleNativeAudience({} as NodeJS.ProcessEnv)).toBeNull()
    expect(googleNativeAudience({ GOOGLE_IOS_CLIENT_ID: "ai.allfantasy.app" } as unknown as NodeJS.ProcessEnv)).toBeNull()
  })
})

describe("authorizeGoogleNative", () => {
  it("returns null and links nothing for a bad token", async () => {
    const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn")
    expect(await authorizeGoogleNative({ idToken: "junk", nonce: NONCE })).toBeNull()
    expect(link.fn).not.toHaveBeenCalled()
  })
})

describe("authorizeGoogleNative with a verified identity", () => {
  it("calls the shared linker as provider google with Google's sub, and returns the session user", async () => {
    vi.resetModules()
    vi.doMock("jose", async (orig) => {
      const real = (await orig()) as typeof import("jose")
      return { ...real, createRemoteJWKSet: () => jwks }
    })
    const prev = process.env.GOOGLE_IOS_CLIENT_ID
    process.env.GOOGLE_IOS_CLIENT_ID = AUD
    try {
      const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn")
      const user = await authorizeGoogleNative({ idToken: await token(), nonce: NONCE })
      expect(link.fn).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: "google",
          providerAccountId: "109876543210987654321",
          email: "fan@gmail.com",
          emailVerified: true,
          name: "Gina Fan",
        }),
      )
      expect(user).toMatchObject({ id: "user-g", username: "gfan", name: "Gina" })

      link.fn.mockClear()
      expect(await authorizeGoogleNative({ idToken: await token({ claims: { email_verified: false } }), nonce: NONCE })).toBeNull()
      expect(link.fn).not.toHaveBeenCalled()

      restriction.value = { kind: "suspended" }
      await expect(authorizeGoogleNative({ idToken: await token(), nonce: NONCE })).rejects.toThrow("ACCOUNT_SUSPENDED")
    } finally {
      if (prev === undefined) delete process.env.GOOGLE_IOS_CLIENT_ID
      else process.env.GOOGLE_IOS_CLIENT_ID = prev
      vi.doUnmock("jose")
    }
  })
})
