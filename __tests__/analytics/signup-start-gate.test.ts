/**
 * acquisition.signup_started (2026-12-03): the middle of the front-door funnel, landing -> sign-up
 * started -> account created. Like a landing view it is a beacon any caller can fire, so every
 * assertion here is about the SERVER refusing to let the number be inflated or poisoned.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ACQUISITION } from "@/lib/analytics/eventNames"
import { ANON_ID_COOKIE } from "@/lib/analytics/attributionCookies"
import {
  LANDING_VIEW_DEDUPE_COOKIE,
  SIGNUP_START_DEDUPE_COOKIE,
  SIGNUP_START_DEDUPE_WINDOW_SECONDS,
  sanitizeSignupStartMeta,
} from "@/lib/analytics/landingView"

const mocks = vi.hoisted(() => ({ create: vi.fn(), getServerSession: vi.fn() }))

vi.mock("@/lib/prisma", () => ({ prisma: { analyticsEvent: { create: mocks.create } } }))
vi.mock("next-auth", () => ({ getServerSession: mocks.getServerSession }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/telemetry/usage", () => ({ withApiUsage: () => (h: unknown) => h }))

function post(body: unknown, cookies: Record<string, string> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" }
  const jar = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ")
  if (jar) headers.cookie = jar
  return new Request("https://allfantasy.ai/api/analytics/track", { method: "POST", headers, body: JSON.stringify(body) })
}

async function callRoute(request: Request) {
  const { POST } = await import("@/app/api/analytics/track/route")
  return (POST as unknown as (r: Request) => Promise<Response>)(request)
}

const start = (cookies: Record<string, string> = {}, meta: unknown = { signup_path: "/signup", from: "tiktok_a" }) =>
  post({ event: ACQUISITION.SIGNUP_STARTED, meta }, cookies)

const ANON = { [ANON_ID_COOKIE]: "anon-1" }

describe("signup_started through /api/analytics/track", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.create.mockResolvedValue({})
    mocks.getServerSession.mockResolvedValue(null)
  })

  it("drops a beacon with no server-issued anonymous id", async () => {
    const res = await callRoute(start())
    expect(await res.json()).toEqual({ ok: true, dropped: true })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it("records one with an anonymous id and marks the visitor for 30 minutes", async () => {
    const res = await callRoute(start(ANON))
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.create.mock.calls[0][0].data.event).toBe(ACQUISITION.SIGNUP_STARTED)
    const cookie = res.headers.get("set-cookie") ?? ""
    expect(cookie).toContain(`${SIGNUP_START_DEDUPE_COOKIE}=`)
    expect(cookie).toContain(`Max-Age=${SIGNUP_START_DEDUPE_WINDOW_SECONDS}`)
    // Its own cookie: a sign-up start never sets the landing one.
    expect(cookie).not.toContain(`${LANDING_VIEW_DEDUPE_COOKIE}=`)
  })

  it("drops a second start inside the window", async () => {
    const res = await callRoute(start({ ...ANON, [SIGNUP_START_DEDUPE_COOKIE]: "2026-12-03T17:00:00.000Z" }))
    expect(await res.json()).toEqual({ ok: true, dropped: true })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it("is not suppressed by the landing view a minute earlier", async () => {
    await callRoute(start({ ...ANON, [LANDING_VIEW_DEDUPE_COOKIE]: "2026-12-03T17:00:00.000Z" }))
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })

  it("replaces the client's meta with the allowlisted copy", async () => {
    await callRoute(start(ANON, { signup_path: "/signup?email=a@b.co", from: "tiktok_a", invite: "1", first_campaign: "forged", email: "a@b.co" }))
    const meta = mocks.create.mock.calls[0][0].data.meta
    expect(meta).toEqual({ signup_path: "/signup", from: "tiktok_a", invite: "1" })
  })

  it("leaves other events' meta alone", async () => {
    await callRoute(post({ event: "signup_method_chosen", meta: { method: "google" } }))
    expect(mocks.create.mock.calls[0][0].data.meta).toEqual({ method: "google" })
  })
})

describe("sanitizeSignupStartMeta", () => {
  it("keeps a plain ad tag and drops anything else", () => {
    expect(sanitizeSignupStartMeta({ from: "reddit-ads_1" })).toEqual({ from: "reddit-ads_1" })
    expect(sanitizeSignupStartMeta({ from: "<script>" })).toEqual({})
    expect(sanitizeSignupStartMeta({ from: "x".repeat(41) })).toEqual({})
  })

  it("only marks an invite with an explicit yes", () => {
    expect(sanitizeSignupStartMeta({ invite: "1" })).toEqual({ invite: "1" })
    expect(sanitizeSignupStartMeta({ invite: "yes" })).toEqual({})
    expect(sanitizeSignupStartMeta(null)).toEqual({})
  })
})
