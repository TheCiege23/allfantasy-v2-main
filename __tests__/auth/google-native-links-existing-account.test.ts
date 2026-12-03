// @vitest-environment node
/**
 * The point of native Google sign-in: someone who created their account with Google on the WEBSITE
 * must land in that same account in the iOS app. This runs authorizeGoogleNative through the REAL
 * linkSocialAccountToAppUser (prisma mocked), with a token signed by a local key standing in for
 * Google's.
 *
 * The web Google provider stores Google's `sub` as AuthAccount.providerAccountId under provider
 * "google"; the native path must find that row and create nothing.
 */
import { createHash } from "node:crypto"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey, type KeyLike } from "jose"

const AUD = "123456789012-abcdefghijklmnop0123456789abcdef.apps.googleusercontent.com"
const NONCE = "e".repeat(64)
const GOOGLE_SUB = "109876543210987654321"
const sha = (v: string) => createHash("sha256").update(v).digest("hex")

const keys = vi.hoisted(() => ({ jwks: null as unknown }))
vi.mock("jose", async (orig) => {
  const real = (await orig()) as typeof import("jose")
  return { ...real, createRemoteJWKSet: () => keys.jwks }
})

const mocks = vi.hoisted(() => ({
  authAccountFindFirst: vi.fn(),
  authAccountCreate: vi.fn(),
  authAccountUpdate: vi.fn(),
  authAccountDeleteMany: vi.fn(),
  appUserFindUnique: vi.fn(),
  appUserFindFirst: vi.fn(),
  appUserCreate: vi.fn(),
  appUserUpdate: vi.fn(),
  transaction: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    authAccount: {
      findFirst: mocks.authAccountFindFirst,
      create: mocks.authAccountCreate,
      update: mocks.authAccountUpdate,
      deleteMany: mocks.authAccountDeleteMany,
    },
    appUser: {
      findUnique: mocks.appUserFindUnique,
      findFirst: mocks.appUserFindFirst,
      create: mocks.appUserCreate,
      update: mocks.appUserUpdate,
    },
    managerXPProfile: { upsert: vi.fn(async () => ({})) },
    $transaction: mocks.transaction,
  },
}))
vi.mock("@/lib/auth/SharedAccountBootstrapService", () => ({ ensureSharedAccountProfile: vi.fn(async () => ({})) }))
vi.mock("@/lib/notifications/notifyOwnerOfNewSignup", () => ({ notifyOwnerOfNewSignup: vi.fn() }))
vi.mock("@/lib/auth/sessionRevocation", () => ({ revokeAllSessionsForUser: vi.fn(async () => undefined) }))
vi.mock("@/lib/moderation/accountSuspension", () => ({
  activeAccountRestriction: async () => null,
  ACCOUNT_SUSPENDED_ERROR: "ACCOUNT_SUSPENDED",
}))
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "placeholder") }, hash: vi.fn(async () => "placeholder") }))

/** An account created on the website with Continue with Google (random password nobody knows). */
const WEB_GOOGLE_USER = {
  id: "web-google-user",
  email: "fan@gmail.com",
  username: "gfan",
  displayName: "Gina",
  avatarUrl: null,
  emailVerified: new Date("2026-11-01T00:00:00Z"),
}

let privateKey: KeyLike

beforeAll(async () => {
  const pair = await generateKeyPair("RS256")
  privateKey = pair.privateKey
  const jwk = await exportJWK(pair.publicKey)
  keys.jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: "g1", alg: "RS256", use: "sig" }] }) as JWTVerifyGetKey
  process.env.GOOGLE_IOS_CLIENT_ID = AUD
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.authAccountUpdate.mockResolvedValue({})
  mocks.authAccountCreate.mockResolvedValue({})
  mocks.appUserUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...WEB_GOOGLE_USER, ...data }))
})

async function googleToken(email = "fan@gmail.com") {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ azp: AUD, email, email_verified: true, name: "Gina Fan", nonce: sha(NONCE) })
    .setProtectedHeader({ alg: "RS256", kid: "g1" })
    .setIssuer("https://accounts.google.com")
    .setAudience(AUD)
    .setSubject(GOOGLE_SUB)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(privateKey)
}

describe("native Google sign-in reaches the account made with Google on the website", () => {
  it("finds the web Google link by provider + sub and signs into that user, creating nothing", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "acct-1", userId: WEB_GOOGLE_USER.id })
    mocks.appUserFindUnique.mockResolvedValue(WEB_GOOGLE_USER)

    const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn")
    const user = await authorizeGoogleNative({ idToken: await googleToken(), nonce: NONCE })

    expect(mocks.authAccountFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { provider: "google", providerAccountId: GOOGLE_SUB } }),
    )
    expect(user).toMatchObject({ id: WEB_GOOGLE_USER.id, username: "gfan", email: "fan@gmail.com" })
    expect(mocks.appUserCreate).not.toHaveBeenCalled()
    expect(mocks.transaction).not.toHaveBeenCalled()
    // The existing link row is refreshed in place, not duplicated, and nothing is revoked.
    expect(mocks.authAccountUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "acct-1" }, data: expect.objectContaining({ provider: "google", providerAccountId: GOOGLE_SUB, userId: WEB_GOOGLE_USER.id }) }),
    )
    expect(mocks.authAccountCreate).not.toHaveBeenCalled()
    expect(mocks.authAccountDeleteMany).not.toHaveBeenCalled()
  })

  it("with no Google link yet, attaches to the verified-email account rather than making a second one", async () => {
    mocks.authAccountFindFirst.mockResolvedValue(null)
    mocks.appUserFindFirst.mockResolvedValue(WEB_GOOGLE_USER)

    const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn")
    const user = await authorizeGoogleNative({ idToken: await googleToken("Fan@Gmail.com"), nonce: NONCE })

    expect(user).toMatchObject({ id: WEB_GOOGLE_USER.id })
    expect(mocks.appUserCreate).not.toHaveBeenCalled()
    expect(mocks.authAccountCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ provider: "google", providerAccountId: GOOGLE_SUB, userId: WEB_GOOGLE_USER.id }),
    })
    // The account's email was already proven, so the takeover neutraliser stays off.
    expect(mocks.authAccountDeleteMany).not.toHaveBeenCalled()
  })

  it("a token for an unverified email never reaches the linker's email match", async () => {
    const now = Math.floor(Date.now() / 1000)
    const unverified = await new SignJWT({ azp: AUD, email: "fan@gmail.com", email_verified: false, nonce: sha(NONCE) })
      .setProtectedHeader({ alg: "RS256", kid: "g1" })
      .setIssuer("https://accounts.google.com")
      .setAudience(AUD)
      .setSubject(GOOGLE_SUB)
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(privateKey)

    const { authorizeGoogleNative } = await import("@/lib/auth/googleNativeSignIn")
    expect(await authorizeGoogleNative({ idToken: unverified, nonce: NONCE })).toBeNull()
    expect(mocks.authAccountFindFirst).not.toHaveBeenCalled()
    expect(mocks.appUserFindFirst).not.toHaveBeenCalled()
  })
})
