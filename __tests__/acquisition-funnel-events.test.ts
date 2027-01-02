/**
 * The acquisition-funnel emitter. Per the launch decision, admin funnel truth is
 * first-party and server-emitted; these assertions cover the properties that make the
 * resulting campaign numbers trustworthy.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ACQUISITION } from "@/lib/analytics/eventNames"
import { encodeTouch, parseAttributionTouch } from "@/lib/analytics/attribution"
import { ANON_ID_COOKIE, FIRST_TOUCH_COOKIE, LATEST_TOUCH_COOKIE } from "@/lib/analytics/attributionCookies"

const mocks = vi.hoisted(() => ({ create: vi.fn(), findMany: vi.fn() }))

vi.mock("@/lib/prisma", () => ({ prisma: { analyticsEvent: { create: mocks.create, findMany: mocks.findMany } } }))

const NOW = new Date("2026-07-23T12:00:00.000Z")

function touchFor(href: string) {
  return encodeTouch(parseAttributionTouch({ url: new URL(href), referrer: null, now: NOW })!)
}

async function emit(args: {
  event?: string
  userId?: string | null
  jar?: Record<string, string>
  meta?: Record<string, string | number | boolean | null>
  userAgent?: string | null
}) {
  const { recordFunnelEvent } = await import("@/lib/analytics/recordFunnelEvent")
  return recordFunnelEvent({
    event: args.event ?? ACQUISITION.SIGNUP_COMPLETED,
    userId: args.userId === undefined ? "user-1" : args.userId,
    getCookie: (name) => (args.jar ?? {})[name],
    meta: args.meta,
    ...(args.userAgent === undefined ? {} : { userAgent: args.userAgent }),
  })
}

describe("recordFunnelEvent", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.create.mockResolvedValue({})
  })

  it("attaches campaign context and correlates to the anonymous journey", async () => {
    await emit({
      jar: {
        [ANON_ID_COOKIE]: "anon-5",
        [FIRST_TOUCH_COOKIE]: touchFor("https://allfantasy.ai/?utm_source=tiktok&utm_campaign=launch&af_cid=c1"),
        [LATEST_TOUCH_COOKIE]: touchFor("https://allfantasy.ai/?utm_source=instagram"),
      },
      meta: { auth_method: "email" },
    })

    const { data } = mocks.create.mock.calls[0][0]
    expect(data).toMatchObject({
      event: "acquisition.signup_completed",
      userId: "user-1",
      sessionId: "anon-5",
    })
    expect(data.meta).toMatchObject({
      auth_method: "email",
      first_platform: "tiktok",
      first_campaign: "launch",
      first_campaign_id: "c1",
      latest_platform: "instagram",
      has_attribution: true,
    })
  })

  it("marks has_attribution false when cookies were cleared, instead of implying direct traffic", async () => {
    // Treating a cleared cookie as "direct" would inflate direct signups and
    // understate every campaign's conversion count.
    await emit({ jar: { [ANON_ID_COOKIE]: "anon-6" } })

    const { data } = mocks.create.mock.calls[0][0]
    expect(data.meta.has_attribution).toBe(false)
    expect(data.meta).not.toHaveProperty("first_platform")
  })

  it("records a null sessionId rather than synthesizing one when cookies are blocked", async () => {
    await emit({ jar: {} })
    expect(mocks.create.mock.calls[0][0].data.sessionId).toBeNull()
  })

  it("keeps every funnel stage on one canonical name set", () => {
    expect(Object.values(ACQUISITION)).toEqual([
      "acquisition.landing_viewed",
      "acquisition.player_searched",
      "acquisition.store_badge_tapped",
      "acquisition.landing_scrolled",
      "acquisition.username_submitted",
      "acquisition.report_viewed",
      "acquisition.report_shared",
      "acquisition.player_page_viewed",
      "acquisition.shared_report_opened",
      "acquisition.signup_started",
      "acquisition.signup_completed",
      "acquisition.email_verified",
      "acquisition.import_started",
      "acquisition.import_completed",
      "acquisition.dashboard_activated",
    ])
  })

  it("distinguishes auth methods so per-provider conversion is separable", async () => {
    await emit({ meta: { auth_method: "oauth:discord" } })
    expect(mocks.create.mock.calls[0][0].data.meta.auth_method).toBe("oauth:discord")
  })

  it("returns false instead of throwing when the write fails", async () => {
    // These calls sit inside signup and import flows that must not fail on analytics.
    mocks.create.mockRejectedValue(new Error("db down"))
    await expect(emit({})).resolves.toBe(false)
  })

  it("returns true on a successful write", async () => {
    await expect(emit({})).resolves.toBe(true)
  })
})

describe("recordFunnelEvent records the browser, for the growth page's device split", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.create.mockResolvedValue({})
  })

  it("reads the request's user agent when the caller does not pass one", async () => {
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "Mozilla/5.0 (iPhone)" }) }))
    await emit({})
    expect(mocks.create.mock.calls[0][0].data.userAgent).toBe("Mozilla/5.0 (iPhone)")
    vi.doUnmock("next/headers")
  })

  it("a webhook passes null, and records none even inside a request", async () => {
    vi.doMock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "Stripe/1.0" }) }))
    await emit({ userAgent: null })
    expect(mocks.create.mock.calls[0][0].data.userAgent).toBeNull()
    vi.doUnmock("next/headers")
  })

  it("outside a request it records none and still records the event", async () => {
    vi.doMock("next/headers", () => ({ headers: async () => { throw new Error("outside a request scope") } }))
    expect(await emit({})).toBe(true)
    expect(mocks.create.mock.calls[0][0].data.userAgent).toBeNull()
    vi.doUnmock("next/headers")
  })
})

describe("the source reaches the payment (2026-12-24)", () => {
  const paid = { event: "monetization.paid_conversion_confirmed", userAgent: null, meta: { sku: "af_commissioner_monthly" } }

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.create.mockResolvedValue({})
    mocks.findMany.mockResolvedValue([])
  })

  it("Stripe has no cookies, so the account's first real source is used", async () => {
    mocks.findMany.mockResolvedValue([
      { meta: { first_platform: "other", first_referrer_host: "accounts.google.com" } }, // only a sign-in page
      { meta: { first_platform: "reddit", first_source: "reddit", first_medium: "cpc", latest_platform: "email", auth_method: "oauth:google" } },
      { meta: { first_platform: "youtube", first_source: "youtube" } },
    ])
    await emit(paid)
    const { meta } = mocks.create.mock.calls[0][0].data
    expect(meta).toEqual({
      sku: "af_commissioner_monthly",
      first_platform: "reddit", first_source: "reddit", first_medium: "cpc", latest_platform: "email",
      attribution_from: "account",
      has_attribution: true,
    })
    expect(mocks.findMany.mock.calls[0][0]).toMatchObject({ where: { userId: "user-1" }, orderBy: { createdAt: "asc" }, take: 20 })
  })

  it("the browser's own cookies win, and nothing extra is read", async () => {
    await emit({ jar: { [FIRST_TOUCH_COOKIE]: touchFor("https://allfantasy.ai/?utm_source=tiktok") } })
    expect(mocks.findMany).not.toHaveBeenCalled()
    expect(mocks.create.mock.calls[0][0].data.meta).toMatchObject({ first_platform: "tiktok" })
  })

  it("an account with no source stays unknown, and a failed read still records the payment", async () => {
    await emit(paid)
    mocks.findMany.mockRejectedValue(new Error("db busy"))
    expect(await emit(paid)).toBe(true)
    for (const [{ data }] of mocks.create.mock.calls) expect(data.meta).toEqual({ sku: "af_commissioner_monthly", has_attribution: false })
  })
})
