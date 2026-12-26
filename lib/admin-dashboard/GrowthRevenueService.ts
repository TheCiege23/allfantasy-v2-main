import 'server-only'

import { prisma } from '@/lib/prisma'
import { ACQUISITION, MONETIZATION } from '@/lib/analytics/eventNames'
import { loadInternalUserIds, NOT_A_BOT_SQL } from '@/lib/analytics/realPeople'
import { estimateMrr, type MrrEstimate } from '@/lib/monetization/mrrEstimate'
import { loadRetentionStats } from '@/lib/billing/retentionStats'
import type { RetentionStats } from '@/lib/billing/retention'
import { loadProWeekStats, type ProWeekStats } from '@/lib/referral/proWeekStats'
import { classifyDevice } from '@/lib/observability/requestContext'
import { deviceKeyOf, summarizeByDevice, summarizeGrowth, type DeviceSplit, type GrowthEvent, type GrowthEventNames, type GrowthSummary } from './growthRevenue'
import { EXCLUDE_STORE_TEST_SUBSCRIPTIONS } from '@/lib/monetization/storeTestSubscriptions'

/**
 * The data behind /admin/growth (counting rules in `./growthRevenue.ts`). Read-only. Each section is read
 * on its own and a failed read is REPORTED (`errors`) and leaves that section null — never a zero, which
 * on a revenue page reads as "nobody paid".
 */

export const GROWTH_WINDOWS = [7, 14, 30] as const

const NAMES: GrowthEventNames = {
  landing: ACQUISITION.LANDING_VIEWED,
  signup: ACQUISITION.SIGNUP_COMPLETED,
  emailVerified: ACQUISITION.EMAIL_VERIFIED,
  importStarted: ACQUISITION.IMPORT_STARTED,
  importCompleted: ACQUISITION.IMPORT_COMPLETED,
  trialStarted: MONETIZATION.TRIAL_STARTED,
  checkoutStarted: MONETIZATION.CHECKOUT_STARTED,
  paid: MONETIZATION.PAID_CONVERSION_CONFIRMED,
  offerViewed: MONETIZATION.OFFER_VIEWED,
  offerClicked: MONETIZATION.OFFER_CLICKED,
  tokenCheckout: MONETIZATION.TOKEN_CHECKOUT_STARTED,
  tokenPaid: MONETIZATION.TOKEN_PURCHASE_CONFIRMED,
}

/** Rows read for the user stages. A window that hits it says so rather than undercounting quietly. */
const MAX_EVENTS = 100_000

export type GrowthRevenueReport = {
  days: number
  generatedAt: string
  growth: GrowthSummary | null
  /** This window's path by phone, tablet and PC (growthRevenue.ts `summarizeByDevice`). Null when a read failed. */
  byDevice: DeviceSplit | null
  /** True when the user-stage read hit MAX_EVENTS: the counts are a floor. */
  truncated: boolean
  mrr: MrrEstimate | null
  retention: RetentionStats | null
  proWeek: ProWeekStats | null
  errors: string[]
}

const DAY = 86_400_000

export async function getGrowthRevenueReport(opts: { days?: number; now?: Date; db?: typeof prisma } = {}): Promise<GrowthRevenueReport> {
  const db = opts.db ?? prisma
  const days = (GROWTH_WINDOWS as readonly number[]).includes(Number(opts.days)) ? Number(opts.days) : 7
  const now = opts.now ?? new Date()
  const from = new Date(now.getTime() - days * DAY)
  const prevFrom = new Date(now.getTime() - 2 * days * DAY)
  const errors: string[] = []
  const report: GrowthRevenueReport = {
    days, generatedAt: now.toISOString(), growth: null, byDevice: null, truncated: false, mrr: null, retention: null, proWeek: null, errors,
  }

  const userStages = Object.values(NAMES).filter((e) => e !== NAMES.landing)
  const [events, visitors, subs, retention, proWeek, internal] = await Promise.allSettled([
    db.analyticsEvent.findMany({
      where: { event: { in: userStages }, createdAt: { gte: prevFrom, lt: now } },
      select: { event: true, userId: true, sessionId: true, userAgent: true, createdAt: true, meta: true },
      take: MAX_EVENTS,
    }),
    /*
     * Visitors are anonymous sessions and the most numerous event by far, so they are counted in SQL,
     * per window, rather than loaded row by row.
     */
    db.$queryRaw<Array<{ now: bigint | number; before: bigint | number }>>`
      SELECT
        COUNT(DISTINCT "sessionId") FILTER (WHERE "createdAt" >= ${from}) AS now,
        COUNT(DISTINCT "sessionId") FILTER (WHERE "createdAt" < ${from}) AS before
      FROM "AnalyticsEvent"
      WHERE event = ${NAMES.landing} AND "createdAt" >= ${prevFrom} AND "createdAt" < ${now} AND "sessionId" IS NOT NULL AND ${NOT_A_BOT_SQL}`,
    db.userSubscription.findMany({ where: EXCLUDE_STORE_TEST_SUBSCRIPTIONS, select: { status: true, source: true, sku: true, plan: { select: { code: true } } } }),
    loadRetentionStats(db as never, now, days),
    loadProWeekStats(db as never, now),
    loadInternalUserIds(db),
  ])

  if (internal.status === 'rejected') errors.push('Could not leave out our own and test accounts')
  const ours = new Set(internal.status === 'fulfilled' ? internal.value : [])
  const people = events.status === 'fulfilled' ? (events.value as unknown as DeviceEvent[]).filter((e) => !e.userId || !ours.has(e.userId)) : []

  if (events.status === 'fulfilled') {
    const rows: GrowthEvent[] = people
    report.truncated = events.value.length >= MAX_EVENTS
    const growth = summarizeGrowth(rows, NAMES, { from, to: now, prevFrom, days })
    if (visitors.status === 'fulfilled') {
      const v = visitors.value[0]
      const stage = growth.funnel[0]!
      stage.count = Number(v?.now ?? 0)
      stage.previous = Number(v?.before ?? 0)
      const next = growth.funnel[1]!
      next.fromPrevious = stage.count > 0 ? next.count / stage.count : null
    } else {
      errors.push('Could not count visitors')
    }
    report.growth = growth
  } else {
    errors.push('Could not read the funnel events')
  }

  if (events.status === 'fulfilled') {
    try {
      report.byDevice = await readDeviceSplit(db, people, { from, now })
    } catch (err) {
      console.warn('[admin/growth] device split failed', err)
      errors.push('Could not split the path by device')
    }
  }

  if (subs.status === 'fulfilled') {
    report.mrr = estimateMrr(subs.value.map((s) => ({ status: s.status, source: s.source, sku: s.sku, planCode: s.plan?.code ?? null })))
  } else errors.push('Could not read subscriptions for MRR')
  if (retention.status === 'fulfilled') report.retention = retention.value
  else errors.push('Could not read payment, trial and cancellation events')
  if (proWeek.status === 'fulfilled') report.proWeek = proWeek.value
  else errors.push('Could not read referral weeks')

  return report
}

type DeviceEvent = GrowthEvent & { userAgent: string | null }

/** Visits reach back this far to name the device of a sign-up that came from an earlier visit. */
const VISIT_LOOKBACK_DAYS = 90
const classify = (ua: string | null | undefined) => deviceKeyOf(classifyDevice(ua))

/**
 * The reads behind the device split: this window's visits, the visit behind each stage event's browser
 * session, and each person's latest browser user agent. Counting is pure, in `summarizeByDevice`.
 */
async function readDeviceSplit(db: typeof prisma, events: readonly DeviceEvent[], w: { from: Date; now: Date }): Promise<DeviceSplit> {
  const lookback = new Date(Math.min(w.from.getTime(), w.now.getTime() - VISIT_LOOKBACK_DAYS * DAY))
  const inWindow = events.filter((e) => e.createdAt >= w.from && e.createdAt < w.now)
  const userIds = [...new Set(inWindow.map((e) => e.userId).filter((u): u is string => Boolean(u)))]
  const [visits, latest] = await Promise.all([
    db.analyticsEvent.findMany({
      where: { event: { in: [NAMES.landing] }, createdAt: { gte: lookback, lt: w.now }, sessionId: { not: null } },
      select: { sessionId: true, userAgent: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: MAX_EVENTS,
    }),
    userIds.length
      ? db.analyticsEvent.findMany({
          // A browser's user agent; a webhook's ("Stripe/1.0") or a server's says nothing about the person.
          where: { userId: { in: userIds }, userAgent: { startsWith: 'Mozilla/' } },
          select: { userId: true, userAgent: true },
          orderBy: { createdAt: 'desc' },
          distinct: ['userId'],
        })
      : Promise.resolve([]),
  ])
  const sessionUserAgent = new Map<string, string>()
  for (const v of visits) if (v.sessionId && v.userAgent && !sessionUserAgent.has(v.sessionId)) sessionUserAgent.set(v.sessionId, v.userAgent)
  const latestUserAgent = new Map<string, string>()
  for (const r of latest) if (r.userId && r.userAgent) latestUserAgent.set(r.userId, r.userAgent)
  return summarizeByDevice(inWindow, NAMES, { from: w.from, to: w.now }, {
    visits: visits.filter((v) => v.createdAt >= w.from),
    sessionUserAgent,
    latestUserAgent,
    classify,
  })
}
