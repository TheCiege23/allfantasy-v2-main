// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * The two doors into linkProviderToAccount: NextAuth's signIn callback (web), and the Connect endpoint,
 * which hands out the ticket and takes the iPhone app's own signed token.
 */

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }))
const finish = vi.hoisted(() => ({ link: vi.fn(), ifAsked: vi.fn() }))
const signInLink = vi.hoisted(() => vi.fn())
const session = vi.hoisted(() => vi.fn())
const token = vi.hoisted(() => vi.fn())
const limit = vi.hoisted(() => vi.fn())
const google = vi.hoisted(() => vi.fn())
const apple = vi.hoisted(() => vi.fn())

vi.mock("@/lib/prisma", () => ({ prisma: { appUser: { findUnique: vi.fn() }, authAccount: {} } }))
vi.mock("@/lib/auth/linkProviderToAccount", () => ({ linkProviderToAccount: finish.link, finishLinkIfAsked: finish.ifAsked }))
vi.mock("@/lib/auth/SocialAccountLinkingService", async (original) => ({
  ...(await original<typeof import("@/lib/auth/SocialAccountLinkingService")>()),
  linkSocialAccountToAppUser: signInLink,
}))
vi.mock("next-auth", () => ({ getServerSession: session }))
vi.mock("next-auth/jwt", async (original) => ({ ...(await original<typeof import("next-auth/jwt")>()), getToken: token }))
vi.mock("@/lib/security/sharedRateLimit", async (original) => ({
  ...(await original<typeof import("@/lib/security/sharedRateLimit")>()),
  consumeSharedRateLimit: limit,
}))
vi.mock("@/lib/auth/googleNativeSignIn", () => ({ verifyGoogleNativeIdToken: google }))
vi.mock("@/lib/auth/appleNativeSignIn", () => ({ verifyAppleNativeIdentityToken: apple }))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (jar.value ? { value: jar.value } : undefined), getAll: () => [] }) }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv("NEXTAUTH_SECRET", "unit-test-secret")
  vi.stubEnv("NEXTAUTH_URL", "https://allfantasy.test")
  session.mockResolvedValue({ user: { id: "me" } })
  token.mockResolvedValue({ id: "me", sid: "sid-1", iat: 100 })
  limit.mockResolvedValue({ success: true })
  finish.link.mockResolvedValue("linked")
})

describe("the signIn callback", () => {
  const ask = async (provider: string) => {
    const { authOptions } = await import("@/lib/auth")
    return authOptions.callbacks!.signIn!({
      user: { id: "x", email: "home@gmail.test" },
      account: { provider, providerAccountId: "p-1", type: "oauth" },
      profile: { email_verified: true, email: "home@gmail.test" } as never,
    })
  }

  it.each(["google", "apple"])("%s: a link goes back to Settings and never looks an account up by email", async (provider) => {
    finish.ifAsked.mockResolvedValue("/settings?done")
    expect(await ask(provider)).toBe("/settings?done")
    expect(finish.ifAsked).toHaveBeenCalledWith({ provider, providerAccountId: "p-1", email: "home@gmail.test", emailVerified: true })
    expect(signInLink).not.toHaveBeenCalled()
  })

  it("an ordinary sign-in goes on as before, and Spotify never asks", async () => {
    finish.ifAsked.mockResolvedValue(null)
    signInLink.mockRejectedValue(new Error("reached the sign-in path"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    await Promise.resolve(ask("google")).catch(() => null)
    expect(signInLink).toHaveBeenCalledOnce()
    await Promise.resolve(ask("spotify")).catch(() => null)
    expect(finish.ifAsked).toHaveBeenCalledOnce()
  })
})

describe("POST /api/user/connected-accounts/[providerId]", () => {
  const post = async (provider: string, body: unknown = {}) => {
    const { POST } = await import("@/app/api/user/connected-accounts/[providerId]/route")
    const { NextRequest } = await import("next/server")
    const req = new NextRequest(`https://allfantasy.test/api/user/connected-accounts/${provider}`, { method: "POST", body: JSON.stringify(body) })
    return POST(req, { params: Promise.resolve({ providerId: provider }) })
  }

  it("needs a signed-in person, Google or Apple, and patience", async () => {
    expect((await post("spotify")).status).toBe(400)
    limit.mockResolvedValueOnce({ success: false })
    expect((await post("google")).status).toBe(429)
    session.mockResolvedValue(null)
    const res = await post("google", { identityToken: "t", nonce: "n" })
    expect(res.status).toBe(401)
    expect(res.headers.get("set-cookie")).toBeNull()
    expect(finish.link).not.toHaveBeenCalled()
  })

  it("hands out a ticket for this person and this session, in the cookie only", async () => {
    const res = await post("apple")
    const { ticket } = await res.json()
    const { linkTicketFromCookieHeader, readLinkTicket } = await import("@/lib/auth/accountLinkTicket")
    const value = linkTicketFromCookieHeader(res.headers.get("set-cookie")!.split(";")[0]!)
    expect(await readLinkTicket(value, "apple")).toEqual({ id: ticket, userId: "me", provider: "apple", sid: "sid-1", sessionIat: 100 })
    expect(finish.link).not.toHaveBeenCalled()
  })

  it.each([null, { id: "bob", sid: "s", iat: 1 }, { id: "me", iat: 1 }])("hands out nothing it could not take back (%j)", async (jwt) => {
    token.mockResolvedValue(jwt)
    const res = await post("google")
    expect(res.status).toBe(503)
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  it("links the iPhone app's token once the provider's own check passes, to the signed-in person", async () => {
    google.mockResolvedValue({ sub: "g-1", email: "home@gmail.test", name: "", picture: null })
    apple.mockResolvedValue({ sub: "a-1", email: null, emailVerified: false })
    expect(await (await post("google", { identityToken: "t", nonce: "n", userId: "bob" })).json()).toEqual({ result: "linked" })
    expect(google).toHaveBeenCalledWith("t", "n")
    expect(finish.link).toHaveBeenLastCalledWith("me", { provider: "google", providerAccountId: "g-1", email: "home@gmail.test", emailVerified: true })
    await post("apple", { identityToken: "t", nonce: "n" })
    expect(finish.link).toHaveBeenLastCalledWith("me", { provider: "apple", providerAccountId: "a-1", email: null, emailVerified: false })
  })

  it("links nothing when that check fails, and never hands out a ticket instead", async () => {
    for (const [provider, verify] of [["google", google], ["apple", apple]] as const) {
      verify.mockResolvedValue(null)
      const res = await post(provider, { identityToken: "forged", nonce: "n" })
      expect(await res.json()).toEqual({ result: "failed" })
      expect(res.headers.get("set-cookie")).toBeNull()
    }
    expect(finish.link).not.toHaveBeenCalled()
  })
})
