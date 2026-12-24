// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * Settings › Connected Accounts › Connect, for Google and Apple: it is linked to the account that is
 * signed in, or refused. Never an ordinary sign-in, which finds an account by EMAIL and so opened (or
 * created) a different one whenever the emails differed.
 */

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  auth: { findFirst: vi.fn(), create: vi.fn() },
}))
const restricted = vi.hoisted(() => vi.fn())
const revoked = vi.hoisted(() => vi.fn())
const spend = vi.hoisted(() => vi.fn())
vi.mock("@/lib/prisma", () => ({ prisma: { appUser: db.user, authAccount: db.auth } }))
vi.mock("@/lib/moderation/accountSuspension", () => ({ activeAccountRestriction: restricted }))
vi.mock("@/lib/auth/sessionRevocation", () => ({ isSessionRevoked: revoked }))
vi.mock("@/lib/security/sharedRateLimit", () => ({ consumeSharedRateLimit: spend }))

import { Prisma } from "@prisma/client"
import { withAccountLink } from "@/lib/auth/accountLinkRequest"
import {
  LINK_RESULTS,
  issueLinkTicket,
  linkResultUrl,
  linkTicketCookie,
  linkTicketFromCookieHeader,
  readLinkTicket,
} from "@/lib/auth/accountLinkTicket"
import { finishLink, linkProviderToAccount } from "@/lib/auth/linkProviderToAccount"

const ME = "me"
const GOOGLE = { provider: "google" as const, providerAccountId: "g-1", email: "other@gmail.test", emailVerified: true }
let rows: { userId: string; provider: string; providerAccountId: string }[]

beforeEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
  vi.stubEnv("NEXTAUTH_SECRET", "unit-test-secret")
  vi.stubEnv("NEXTAUTH_URL", "https://allfantasy.test")
  rows = []
  db.user.findUnique.mockResolvedValue({ id: ME, email: "me@work.test", emailVerified: new Date() })
  db.user.update.mockResolvedValue({})
  db.auth.findFirst.mockImplementation(async ({ where }) =>
    rows.find((r) => Object.entries(where).every(([k, v]) => r[k as keyof typeof r] === v)) ?? null,
  )
  db.auth.create.mockImplementation(async ({ data }) => void rows.push(data))
  restricted.mockResolvedValue(null)
  revoked.mockResolvedValue(false)
  spend.mockResolvedValue({ success: true })
})

const ticketFor = async (provider: "google" | "apple" = "google") =>
  (await issueLinkTicket({ userId: ME, provider, sid: "sid-1", sessionIat: 100 }))!

describe("what may be linked", () => {
  it("links an identity with a different email, and leaves the account's email and password alone", async () => {
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("linked")
    expect(rows).toEqual([expect.objectContaining({ userId: ME, provider: "google", providerAccountId: "g-1" })])
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it("links without any email: a phone account, or Apple after the first time", async () => {
    db.user.findUnique.mockResolvedValue({ id: ME, email: null, emailVerified: null })
    expect(await linkProviderToAccount(ME, { provider: "apple", providerAccountId: "a-1" })).toBe("linked")
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it("never takes an identity from the account that signs in with it", async () => {
    rows = [{ userId: "bob", provider: "google", providerAccountId: "g-1" }]
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("taken")
    expect(rows).toHaveLength(1)
    expect(rows[0]!.userId).toBe("bob")
  })

  it("says so when it is already linked here, and refuses a second one of the same provider", async () => {
    rows = [{ userId: ME, provider: "google", providerAccountId: "g-1" }]
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("already")
    expect(await linkProviderToAccount(ME, { ...GOOGLE, providerAccountId: "g-2" })).toBe("has_other")
    expect(await linkProviderToAccount(ME, { provider: "apple", providerAccountId: "a-1" })).toBe("linked")
  })

  it.each([
    ["bob", "taken"],
    [ME, "already"],
  ])("reads the owner again when someone links it at the same moment (%s → %s)", async (winner, expected) => {
    db.auth.create.mockImplementation(async () => {
      rows.push({ userId: winner, provider: "google", providerAccountId: "g-1" })
      throw new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "x" })
    })
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe(expected)
  })

  it("refuses a suspended or missing account", async () => {
    restricted.mockResolvedValue({ kind: "suspended" })
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("failed")
    restricted.mockResolvedValue(null)
    db.user.findUnique.mockResolvedValue(null)
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("failed")
    expect(rows).toEqual([])
  })

  it("adds nothing to an account whose email nobody has proven, unless the provider vouches for that very address", async () => {
    db.user.findUnique.mockResolvedValue({ id: ME, email: "me@work.test", emailVerified: null })
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("unverified")
    expect(await linkProviderToAccount(ME, { ...GOOGLE, email: "Me@Work.test", emailVerified: false })).toBe("unverified")
    expect(await linkProviderToAccount(ME, { provider: "apple", providerAccountId: "a-1" })).toBe("unverified")
    expect(rows).toEqual([])
    expect(db.user.update).not.toHaveBeenCalled()

    expect(await linkProviderToAccount(ME, { ...GOOGLE, email: "Me@Work.test" })).toBe("linked")
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: ME }, data: { emailVerified: expect.any(Date) } })
  })
})

describe("a Sleeper-only account", () => {
  it("can link: its address is one we made up, so there is no owner to protect and no way to verify it", async () => {
    db.user.findUnique.mockResolvedValue({ id: ME, email: "123@sleeper.allfantasy.ai", emailVerified: null })
    expect(await linkProviderToAccount(ME, GOOGLE)).toBe("linked")
  })
})

describe("the ticket", () => {
  it("links for the person it names", async () => {
    expect(await finishLink((await ticketFor()).value, GOOGLE)).toBe(linkResultUrl("google", "linked"))
    expect(rows[0]!.userId).toBe(ME)
  })

  it("works once, for its own provider, unaltered, for ten minutes, while the session that asked lives", async () => {
    const expired = linkResultUrl("google", "expired")
    const { value } = await ticketFor()
    expect(await finishLink((await ticketFor("apple")).value, GOOGLE)).toBe(expired)
    expect(await finishLink("spent", GOOGLE)).toBe(expired)
    expect(await finishLink(value.slice(0, -4) + "AAAA", GOOGLE)).toBe(expired)

    spend.mockResolvedValueOnce({ success: false })
    expect(await finishLink(value, GOOGLE)).toBe(expired)

    revoked.mockResolvedValueOnce(true)
    expect(await finishLink(value, GOOGLE)).toBe(expired)
    expect(revoked).toHaveBeenCalledWith({ sid: "sid-1", id: ME, iat: 100 })

    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ["Date"] })
    expect(await finishLink(value, GOOGLE)).toBe(expired)
    expect(rows).toEqual([])
  })

  it("answers with a page even when the database fails: an error must not become a sign-in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    db.auth.create.mockRejectedValue(new Error("down"))
    expect(await finishLink((await ticketFor()).value, GOOGLE)).toBe(linkResultUrl("google", "failed"))
  })

  it("is not a session, and a session is not a ticket", async () => {
    const { decode, encode } = await import("next-auth/jwt")
    const { value } = await ticketFor()
    await expect(decode({ token: value, secret: "unit-test-secret" })).rejects.toThrow()
    const session = await encode({ token: { lid: "x", uid: ME, prv: "google" }, secret: "unit-test-secret" })
    expect(await readLinkTicket(session, "google")).toBeNull()
  })

  it("travels in a cookie scripts cannot read, that Apple's cross-site return still carries", () => {
    expect(linkTicketCookie("v")).toBe(
      "__Secure-af.account-link=v; Path=/api/auth; Max-Age=3600; HttpOnly; SameSite=None; Secure",
    )
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000")
    expect(linkTicketCookie("v")).toBe("af.account-link=v; Path=/api/auth; Max-Age=3600; HttpOnly; SameSite=Lax")
  })
})

describe("the auth routes", () => {
  const COOKIE = "__Secure-af.account-link"
  const SESSION = "__Secure-next-auth.session-token=new; Path=/"
  const inner = vi.fn()
  const auth = withAccountLink(inner)
  const call = (method: string, path: string, opts: { ticket?: string; form?: Record<string, string> } = {}) =>
    auth(
      new Request(`https://allfantasy.test/api/auth/${path}`, {
        method,
        headers: opts.ticket ? { cookie: `a=1; ${COOKIE}=${opts.ticket}` } : {},
        body: method === "POST" ? new URLSearchParams(opts.form) : undefined,
      }),
      {},
    )
  const redirect = (location: string, ...cookies: string[]) => {
    const headers = new Headers({ location })
    for (const c of cookies) headers.append("set-cookie", c)
    return new Response(null, { status: 302, headers })
  }
  const started = () =>
    Response.json({ url: "https://provider.test" }, { headers: { "set-cookie": "__Secure-next-auth.pkce.code_verifier=abc; Path=/" } })
  const ticketCookie = (res: Response) =>
    res.headers.getSetCookie().filter((c) => c.startsWith(COOKIE)).map((c) => c.split(";")[0]!.split("=")[1])

  beforeEach(() => {
    inner.mockReset()
    inner.mockImplementation(async () => started())
  })

  it("touches nothing when no link is going on", async () => {
    const answer = redirect("/core", SESSION)
    inner.mockResolvedValue(answer)
    for (const [method, path] of [["POST", "signin/google"], ["GET", "callback/google"], ["POST", "callback/apple"], ["POST", "signout"]] as const) {
      expect(await call(method, path, { form: { csrfToken: "t" } })).toBe(answer)
    }
  })

  it("starts a link only with the ticket that was just handed out, and still passes the form on", async () => {
    const { id, value } = await ticketFor()
    inner.mockImplementation(async (req: Request) => new Response(await req.text()))
    const res = await call("POST", "signin/google", { ticket: value, form: { linkTicket: id, csrfToken: "t" } })
    expect(await res.text()).toBe(`linkTicket=${id}&csrfToken=t`)
    expect(ticketCookie(res)).toEqual([])
  })

  it("does not fall back to a sign-in when the ticket is missing, stale or another one", async () => {
    const { id } = await ticketFor()
    for (const ticket of [undefined, "spent", (await ticketFor()).value, (await ticketFor("apple")).value]) {
      const res = await call("POST", "signin/google", { ticket, form: { linkTicket: id } })
      expect(await res.json()).toEqual({ url: linkResultUrl("google", "expired") })
    }
    expect(inner).not.toHaveBeenCalled()
  })

  it("drops an abandoned ticket when somebody signs in with Google or Apple the ordinary way", async () => {
    const res = await call("POST", "signin/apple", { ticket: (await ticketFor()).value, form: { csrfToken: "t" } })
    expect(inner).toHaveBeenCalledOnce()
    expect(ticketCookie(res)).toEqual([""])
  })

  // A refused sign-in started nothing, so the link under way must survive it.
  it.each([
    ["no cookie", {}],
    ["an emptied cookie", { "set-cookie": "__Secure-next-auth.pkce.code_verifier=; Max-Age=0" }],
  ])("keeps the ticket when that sign-in was refused (%s)", async (_what, headers) => {
    inner.mockResolvedValue(Response.json({ url: "/api/auth/signin?csrf=true" }, { headers: headers as HeadersInit }))
    const res = await call("POST", "signin/google", { ticket: (await ticketFor()).value })
    expect(ticketCookie(res)).toEqual([])
  })

  it.each([["signout"], ["callback/credentials"], ["callback/google-native"], ["signin/spotify"]])(
    "leaves the ticket spent, not gone, after %s: the trip may still come back",
    async (path) => {
      const res = await call("POST", path, { ticket: (await ticketFor()).value })
      expect(ticketCookie(res)).toEqual(["spent"])
    },
  )

  it("leaves the ticket alone while the page asks who is signed in", async () => {
    const res = await call("GET", "session", { ticket: (await ticketFor()).value })
    expect(ticketCookie(res)).toEqual([])
  })

  it("passes a finished link through and spends the ticket", async () => {
    inner.mockResolvedValue(redirect(linkResultUrl("google", "linked"), "pkce=; Max-Age=0"))
    const res = await call("GET", "callback/google", { ticket: (await ticketFor()).value })
    expect(res.headers.get("location")).toBe(linkResultUrl("google", "linked"))
    expect(res.headers.getSetCookie()).toContain("pkce=; Max-Age=0")
    expect(ticketCookie(res)).toEqual(["spent"])
  })

  it.each([["GET", "callback/google"], ["POST", "callback/apple"]])(
    "brings a cancelled trip back to Settings, and issues no session whatever happened (%s %s)",
    async (method, path) => {
      inner.mockResolvedValue(redirect("https://allfantasy.test/auth/error?error=OAuthCallback", SESSION, "pkce=; Max-Age=0"))
      const res = await call(method, path, { ticket: "spent" })
      expect(res.status).toBe(302)
      expect(res.headers.get("location")).toBe(linkResultUrl(path === "callback/google" ? "google" : "apple", "failed"))
      expect(res.headers.getSetCookie().join()).not.toContain("session-token")
      expect(res.headers.getSetCookie()).toContain("pkce=; Max-Age=0")
    },
  )

  it("reads its own cookie and no lookalike", () => {
    expect(linkTicketFromCookieHeader(`x${COOKIE}=no; ${COOKIE}=yes`)).toBe("yes")
    expect(linkTicketFromCookieHeader(`${COOKIE}=`)).toBeNull()
    expect(LINK_RESULTS).toContain("expired")
  })
})
