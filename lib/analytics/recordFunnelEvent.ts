/**
 * Server-side emitter for acquisition-funnel events, with campaign attribution attached.
 *
 * One emitter for every funnel stage so campaign context is attached identically at each
 * one. If each call site read cookies itself, stages would drift and a campaign's
 * stage-to-stage conversion rate would compare differently-derived numbers.
 *
 * First-party and server-emitted by design: these stages decide revenue attribution, and
 * a client beacon can be blocked, replayed, or forged. Attribution is read from the
 * httpOnly cookies set in middleware; userId is always supplied by the caller from an
 * authenticated/just-committed server context, never from a request body.
 */
import { prisma } from "@/lib/prisma"

import { namesASource, touchToMeta } from "@/lib/analytics/attribution"
import { readAttributionState } from "@/lib/analytics/attributionCookies"
import { ACQUISITION, ANALYTICS_TOOL_PRODUCT } from "@/lib/analytics/eventNames"
import { ATTRIBUTION_LINK_EVENT } from "@/lib/analytics/linkAttributionToUser"

export type RecordFunnelEventArgs = {
  event: string
  /** Null only for genuinely pre-account stages. A stage that implies an account must pass one. */
  userId: string | null
  getCookie: (name: string) => string | undefined
  /** Stage-specific context (provider, outcome, league counts). Never secrets or raw query strings. */
  meta?: Record<string, string | number | boolean | null>
  /**
   * The browser's user agent, for the admin funnel's phone / tablet / PC split. Omit it and the current
   * request's is read; pass null for a stage no browser triggers (a payment webhook), so the split falls
   * back to the person's visit instead of recording the webhook's.
   */
  userAgent?: string | null
}

const MAX_USER_AGENT = 512

/** The current request's user agent, or null outside a request. Never throws. */
async function requestUserAgent(): Promise<string | null> {
  try {
    const { headers } = await import("next/headers")
    return (await headers()).get("user-agent")
  } catch {
    return null
  }
}

/** Rows written with a person's own cookies, which is where their source is on file. */
const ACCOUNT_SOURCE_EVENTS = [
  ACQUISITION.SIGNUP_COMPLETED,
  ATTRIBUTION_LINK_EVENT,
  ACQUISITION.DASHBOARD_ACTIVATED,
  ACQUISITION.IMPORT_COMPLETED,
]

/**
 * The source this account already has on file, oldest first, for a request that carries none.
 *
 * A payment is confirmed by Stripe's server, not the buyer's browser, so there are no cookies to read and
 * every payment used to be stored with no source. The same goes for a second device.
 */
async function accountSource(userId: string): Promise<Record<string, string>> {
  try {
    const rows = await prisma.analyticsEvent.findMany({
      where: { userId, event: { in: ACCOUNT_SOURCE_EVENTS } },
      orderBy: { createdAt: "asc" },
      take: 20,
      select: { meta: true },
    })
    for (const row of rows) {
      const meta = (row.meta ?? {}) as Record<string, unknown>
      const touch = {
        source: meta.first_source,
        campaign: meta.first_campaign,
        referralCode: meta.first_referral_code,
        referrerHost: meta.first_referrer_host,
      }
      if (typeof meta.first_platform !== "string" || !namesASource(touch)) continue
      const kept = Object.entries(meta).filter(
        (entry): entry is [string, string] => /^(first|latest)_/.test(entry[0]) && typeof entry[1] === "string",
      )
      return { ...Object.fromEntries(kept), attribution_from: "account" }
    }
  } catch (error) {
    console.warn("[analytics] could not read the account's source", error)
  }
  return {}
}

/**
 * Best-effort by contract: returns rather than throws on every path, because these calls
 * sit inside signup, import, and dashboard flows that must not fail because analytics did.
 */
export async function recordFunnelEvent(args: RecordFunnelEventArgs): Promise<boolean> {
  try {
    const { anonId, firstTouch, latestTouch } = readAttributionState(args.getCookie)
    const userAgent = (args.userAgent === undefined ? await requestUserAgent() : args.userAgent)?.slice(0, MAX_USER_AGENT) || null
    const fromAccount = !firstTouch && !latestTouch && args.userId ? await accountSource(args.userId) : {}

    await prisma.analyticsEvent.create({
      data: {
        event: args.event,
        toolKey: ANALYTICS_TOOL_PRODUCT,
        userId: args.userId,
        userAgent,
        // Correlates this stage back to the anonymous pre-auth journey. Absent when the
        // visitor blocked cookies — recorded as null rather than a synthesized id, so a
        // missing correlation is visible instead of looking like a distinct visitor.
        sessionId: anonId,
        meta: {
          ...(args.meta ?? {}),
          ...(firstTouch ? touchToMeta(firstTouch, "first") : {}),
          ...(latestTouch ? touchToMeta(latestTouch, "latest") : {}),
          ...fromAccount,
          // Distinguishes "no campaign" from "campaign unknown". Without this, a stage with
          // cleared cookies is indistinguishable from genuine direct traffic, which would
          // silently inflate direct and understate every campaign.
          has_attribution: Boolean(firstTouch || latestTouch) || "attribution_from" in fromAccount,
        },
      },
    })
    return true
  } catch (error) {
    console.warn("[analytics] recordFunnelEvent failed", args.event, error)
    return false
  }
}
