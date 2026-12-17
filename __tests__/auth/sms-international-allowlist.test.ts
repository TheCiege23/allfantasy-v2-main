/**
 * Texts to other countries, for paying subscribers adding a phone from Settings only
 * (lib/phone/smsRegion, 2026-12-02). The public routes stay US and Canada only — see
 * sms-us-canada-only.test.ts, which this must not loosen. Every refusal happens BEFORE the number
 * is written to the profile or Twilio is called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  decideSmsNumberForSignedInUser,
  internationalSmsCountry,
  internationalSmsCountryCodes,
} from "@/lib/phone/smsRegion"

const sends = vi.hoisted(() => [] as Array<{ to: string }>)
const profileUpdates = vi.hoisted(() => [] as unknown[])
const entitlement = vi.hoisted(() => ({ hasAccess: false, throws: false, calls: 0 }))

vi.mock("@/lib/rate-limit", () => ({ getClientIp: () => "127.0.0.1" }))
vi.mock("@/lib/security/sharedRateLimit", () => ({ consumeSharedRateLimit: async () => ({ success: true, count: 1 }) }))
vi.mock("@/lib/twilio-client", () => ({
  getTwilioClient: async () => ({
    verify: {
      v2: {
        services: () => ({
          verifications: { create: async (args: { to: string }) => (sends.push(args), { sid: "v" }) },
        }),
      },
    },
  }),
}))
vi.mock("@/lib/auth-guard", () => ({
  getSessionAndProfile: async () => ({ userId: "u1", profile: { phone: null } }),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    userProfile: {
      findUnique: async () => null,
      update: async (args: unknown) => (profileUpdates.push(args), {}),
    },
  },
}))
vi.mock("@/lib/subscription/EntitlementResolver", () => ({
  EntitlementResolver: class {
    async resolveForUser() {
      entitlement.calls += 1
      if (entitlement.throws) throw new Error("db down")
      return { hasAccess: entitlement.hasAccess, entitlement: {}, message: "" }
    }
  },
}))

const GUATEMALA = "+50255550123"
const post = (body: unknown) =>
  new Request("http://localhost/api/verify/phone/start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  sends.length = 0
  profileUpdates.length = 0
  entitlement.hasAccess = false
  entitlement.throws = false
  entitlement.calls = 0
  process.env.TWILIO_VERIFY_SERVICE_SID = "service_sid"
  delete process.env.SMS_INTERNATIONAL_COUNTRY_CODES
})
afterEach(() => {
  delete process.env.SMS_INTERNATIONAL_COUNTRY_CODES
})

describe("internationalSmsCountryCodes", () => {
  it("reads calling codes, tolerating +, spaces and duplicates", () => {
    expect(internationalSmsCountryCodes(" +502, 52 ;502 ")).toEqual(["502", "52"])
    expect(internationalSmsCountryCodes(undefined)).toEqual([])
    expect(internationalSmsCountryCodes("")).toEqual([])
  })

  it("never accepts +1, a stray single digit, or anything that is not a code", () => {
    // "1" would undo the finer +1 rules (Caribbean pumping routes); "5" would match every +5x country.
    expect(internationalSmsCountryCodes("1,5,0,02,5021,abc,+")).toEqual([])
    expect(internationalSmsCountryCodes("7")).toEqual(["7"])
  })
})

describe("internationalSmsCountry", () => {
  it("names the listed code a number belongs to, and nothing else", () => {
    expect(internationalSmsCountry(GUATEMALA, ["502"])).toBe("502")
    expect(internationalSmsCountry("+5215555012345", ["502", "52"])).toBe("52")
    expect(internationalSmsCountry("+447700900123", ["502"])).toBeNull()
    expect(internationalSmsCountry("+18765550123", ["502"])).toBeNull()
    expect(internationalSmsCountry("50255550123", ["502"])).toBeNull()
  })
})

describe("decideSmsNumberForSignedInUser", () => {
  const paid = async () => true
  const free = async () => false

  it("allows US and Canada without asking about the subscription", async () => {
    const isPaid = vi.fn(paid)
    expect(await decideSmsNumberForSignedInUser("+12015550123", { env: {}, isPaid })).toEqual({
      allowed: true,
      scope: "us_ca",
      country: null,
    })
    expect(isPaid).not.toHaveBeenCalled()
  })

  it("refuses an unlisted country without asking about the subscription", async () => {
    const isPaid = vi.fn(paid)
    const d = await decideSmsNumberForSignedInUser(GUATEMALA, { env: {}, isPaid })
    expect(d).toMatchObject({ allowed: false, error: "PHONE_REGION_NOT_SUPPORTED" })
    expect(isPaid).not.toHaveBeenCalled()
  })

  it("allows a listed country only for a paying subscriber", async () => {
    const env = { SMS_INTERNATIONAL_COUNTRY_CODES: "502" }
    expect(await decideSmsNumberForSignedInUser(GUATEMALA, { env, isPaid: paid })).toEqual({
      allowed: true,
      scope: "international",
      country: "502",
    })
    expect(await decideSmsNumberForSignedInUser(GUATEMALA, { env, isPaid: free })).toMatchObject({
      allowed: false,
      error: "PHONE_INTERNATIONAL_NEEDS_SUBSCRIPTION",
    })
  })

  it("fails closed when the subscription read throws", async () => {
    const env = { SMS_INTERNATIONAL_COUNTRY_CODES: "502" }
    const d = await decideSmsNumberForSignedInUser(GUATEMALA, {
      env,
      isPaid: async () => {
        throw new Error("db down")
      },
    })
    expect(d).toMatchObject({ allowed: false, error: "PHONE_INTERNATIONAL_NEEDS_SUBSCRIPTION" })
  })

  it("still refuses the +1 pumping routes whatever is listed", async () => {
    const env = { SMS_INTERNATIONAL_COUNTRY_CODES: "1,876,502" }
    const d = await decideSmsNumberForSignedInUser("+18765550123", { env, isPaid: paid })
    expect(d).toMatchObject({ allowed: false, error: "PHONE_REGION_NOT_SUPPORTED" })
  })
})

describe("POST /api/verify/phone/start — another country", () => {
  it("texts a paying subscriber's listed-country number and records consent for it", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "502"
    entitlement.hasAccess = true
    const { POST } = await import("@/app/api/verify/phone/start/route")
    const res = await POST(post({ phone: GUATEMALA, smsConsent: true }))
    expect(res.status).toBe(200)
    expect(sends).toEqual([expect.objectContaining({ to: GUATEMALA })])
    expect(profileUpdates).toContainEqual(expect.objectContaining({ data: { phone: GUATEMALA } }))
  })

  it("refuses a free account with 403, before writing or texting", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "502"
    const { POST } = await import("@/app/api/verify/phone/start/route")
    const res = await POST(post({ phone: GUATEMALA, smsConsent: true }))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      error: "PHONE_INTERNATIONAL_NEEDS_SUBSCRIPTION",
      message: "Texts to numbers outside the US and Canada are available with an AllFantasy subscription.",
    })
    expect(profileUpdates).toEqual([])
    expect(sends).toEqual([])
  })

  it("refuses a paying subscriber in a country that is not listed", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "52"
    entitlement.hasAccess = true
    const { POST } = await import("@/app/api/verify/phone/start/route")
    const res = await POST(post({ phone: GUATEMALA, smsConsent: true }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("PHONE_REGION_NOT_SUPPORTED")
    expect(entitlement.calls).toBe(0)
    expect(sends).toEqual([])
  })

  it("does not touch the subscription for a US number", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "502"
    const { POST } = await import("@/app/api/verify/phone/start/route")
    const res = await POST(post({ phone: "+12015550123", smsConsent: true }))
    expect(res.status).toBe(200)
    expect(entitlement.calls).toBe(0)
  })
})

describe("the public routes stay US and Canada only", () => {
  it("sign-up refuses a listed country even with the allowlist set", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "502"
    entitlement.hasAccess = true
    const { POST } = await import("@/app/api/auth/phone/signup/start/route")
    const res = await POST(
      new Request("http://localhost/api/auth/phone/signup/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: GUATEMALA }),
      }) as any,
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("PHONE_REGION_NOT_SUPPORTED")
    expect(sends).toEqual([])
  })

  it("sign-in by text refuses a listed country too", async () => {
    process.env.SMS_INTERNATIONAL_COUNTRY_CODES = "502"
    const { startPhoneCodeSignIn } = await import("@/lib/auth/phoneCodeSignIn")
    expect(await startPhoneCodeSignIn(GUATEMALA)).toEqual({ ok: false, error: "PHONE_REGION_NOT_SUPPORTED" })
    expect(sends).toEqual([])
  })
})
