import 'server-only'

import { Prisma } from '@prisma/client'

import { ACQUISITION, MONETIZATION } from '@/lib/analytics/eventNames'
import { APP_OPEN_EVENT } from '@/lib/analytics/appOpen'
import { loadInternalUserIds, NOT_A_BOT_SQL } from '@/lib/analytics/realPeople'
import { MRR_PAID_SOURCES } from '@/lib/monetization/mrrEstimate'
import { EXCLUDE_STORE_TEST_SUBSCRIPTIONS_SQL } from '@/lib/monetization/storeTestSubscriptions'
import { prisma } from '@/lib/prisma'
import { bucketKeyFor, buildBucketKeys } from './AdminGrowthSeriesService'
import {
  buildWeeklyFunnel, RETURN_BEFORE_DAYS, RETURN_FROM_DAYS,
  type AccountRow, type AppPlatform, type StepRow, type StoredTouch, type WeeklyFunnel, type WeeklyFunnelFilter,
} from './weeklyFunnel'

/**
 * The reads behind /admin/growth/funnel. Read-only. Counting rules: `./weeklyFunnel.ts`.
 *
 * Sign-ups, imports and subscriptions come from their own tables, not from analytics rows: those tables are
 * the fact, and they go back further. "Came back" is a real page or app open by that person, so it is worked
 * out here rather than stored.
 *
 * ⚠ EVERY READ OF "AnalyticsEvent" IS BOUNDED, and only the few text fields needed leave the database. An
 * unbounded read of that table has taken /admin down before.
 */

export const FUNNEL_WEEKS = 8
const DAY = 86_400_000
/** Browsers read per step. A window that hits it says so rather than undercounting quietly. */
const MAX_ROWS = 50_000

const STEP_OF: Record<string, StepRow['step']> = {
  [ACQUISITION.LANDING_VIEWED]: 'landing',
  [ACQUISITION.USERNAME_SUBMITTED]: 'username',
  [ACQUISITION.REPORT_VIEWED]: 'report',
  [ACQUISITION.REPORT_SHARED]: 'shared',
  [ACQUISITION.SHARED_REPORT_OPENED]: 'opened',
}

export type WeeklyFunnelReport = WeeklyFunnel & { weekKeys: string[]; truncated: boolean }

const TOUCH_SQL = Prisma.sql`
  meta->>'first_source' AS source, meta->>'first_medium' AS medium, meta->>'first_campaign' AS campaign,
  meta->>'first_referral_code' AS referral, meta->>'first_referrer_host' AS host, meta->>'first_at' AS touched`
type TouchColumns = { source: string | null; medium: string | null; campaign: string | null; referral: string | null; host: string | null; touched: string | null }
const toTouch = (r: TouchColumns): StoredTouch => ({
  source: r.source, medium: r.medium, campaign: r.campaign, referralCode: r.referral, referrerHost: r.host, at: r.touched,
})

/** The iPhone app names itself in its user agent. The Android app only does in its daily ping. */
const PLATFORM_SQL = Prisma.sql`CASE WHEN "userAgent" LIKE '%AllFantasyiOS%' THEN 'ios_app' ELSE COALESCE(meta->>'app_platform', 'web') END`

export async function getWeeklyFunnelReport(
  filter: WeeklyFunnelFilter = {},
  opts: { now?: Date; db?: typeof prisma } = {},
): Promise<WeeklyFunnelReport> {
  const db = opts.db ?? prisma
  const now = opts.now ?? new Date()
  const weekKeys = buildBucketKeys('week', now).slice(-FUNNEL_WEEKS)
  // A day early, whatever the clock is doing in New York; the week buckets drop the extra.
  const from = new Date(new Date(`${weekKeys[0]}T00:00:00Z`).getTime() - DAY)
  const steps = Prisma.join(Object.keys(STEP_OF))

  const [stepRows, since, androidRows, internal] = await Promise.all([
    db.$queryRaw<Array<TouchColumns & { event: string; sessionId: string; userId: string | null; at: Date; platform: AppPlatform }>>`
      SELECT DISTINCT ON (event, "sessionId") event, "sessionId", "userId", "createdAt" AS at, ${PLATFORM_SQL} AS platform, ${TOUCH_SQL}
      FROM "AnalyticsEvent"
      WHERE event IN (${steps}) AND "createdAt" >= ${from} AND "createdAt" < ${now} AND "sessionId" IS NOT NULL AND ${NOT_A_BOT_SQL}
      ORDER BY event, "sessionId", "createdAt"
      LIMIT ${MAX_ROWS}`,
    db.$queryRaw<Array<{ event: string; since: Date }>>`
      SELECT event, MIN("createdAt") AS since FROM "AnalyticsEvent" WHERE event IN (${steps}) GROUP BY event`,
    db.$queryRaw<Array<{ sessionId: string; at: Date }>>`
      SELECT "sessionId", MIN("createdAt") AS at FROM "AnalyticsEvent"
      WHERE event = ${APP_OPEN_EVENT} AND "createdAt" >= ${from} AND "createdAt" < ${now}
        AND "sessionId" IS NOT NULL AND meta->>'app_platform' = 'android_app'
      GROUP BY "sessionId" LIMIT ${MAX_ROWS}`,
    loadInternalUserIds(db),
  ])

  const sessionIds = [...new Set(stepRows.map((r) => r.sessionId))]
  const links = await db.$queryRaw<Array<{ sessionId: string; userId: string }>>`
    SELECT "sessionId", "userId" FROM "AnalyticsEvent"
    WHERE "sessionId" = ANY(${sessionIds}::text[]) AND "userId" IS NOT NULL
    GROUP BY 1, 2 ORDER BY MIN("createdAt")`

  const linkedIds = [...new Set(links.map((l) => l.userId))]
  const accountRows = await db.$queryRaw<
    Array<{ id: string; createdAt: Date; imported: Date | null; returned: Date | null; subscribed: Date | null; commissioner: boolean; plays: boolean }>
  >`
    WITH imports AS (
      SELECT "userId", MIN("createdAt") AS at FROM leagues WHERE "importedAt" IS NOT NULL GROUP BY 1
    ), subs AS (
      SELECT "userId", MIN("createdAt") AS at FROM user_subscriptions
      WHERE source IN (${Prisma.join([...MRR_PAID_SOURCES])}) AND status NOT IN ('trialing', 'incomplete', 'incomplete_expired')
        AND ${EXCLUDE_STORE_TEST_SUBSCRIPTIONS_SQL}
      GROUP BY 1
    ), payments AS (
      SELECT "userId", MIN("createdAt") FILTER (WHERE event = ${MONETIZATION.PAID_CONVERSION_CONFIRMED}) AS paid,
        MIN("createdAt") FILTER (WHERE event = ${MONETIZATION.TRIAL_STARTED}) AS trial
      FROM "AnalyticsEvent" WHERE event IN (${MONETIZATION.PAID_CONVERSION_CONFIRMED}, ${MONETIZATION.TRIAL_STARTED}) GROUP BY 1
    ), teams AS (
      SELECT "claimedByUserId" AS "userId", BOOL_OR("isCommissioner") AS commissioner FROM league_teams
      WHERE "claimedByUserId" IS NOT NULL AND role <> 'viewer' GROUP BY 1
    ), owned AS (
      SELECT "userId", BOOL_OR("isCommissioner") AS commissioner FROM leagues GROUP BY 1
    )
    SELECT u.id, u."createdAt", imports.at AS imported,
      (
        SELECT MIN(e."createdAt") FROM "AnalyticsEvent" e
        WHERE e."userId" = u.id AND e."userAgent" LIKE 'Mozilla/%'
          AND e."createdAt" >= imports.at + make_interval(days => ${RETURN_FROM_DAYS}::int)
          AND e."createdAt" < imports.at + make_interval(days => ${RETURN_BEFORE_DAYS}::int)
      ) AS returned,
      -- A trial that never paid is not a subscriber, even though it leaves a row behind.
      CASE WHEN payments.paid IS NOT NULL THEN payments.paid WHEN payments.trial IS NULL THEN subs.at END AS subscribed,
      COALESCE(teams.commissioner, false) OR COALESCE(owned.commissioner, false) AS commissioner,
      teams."userId" IS NOT NULL AS plays
    FROM app_users u
    LEFT JOIN imports ON imports."userId" = u.id
    LEFT JOIN subs ON subs."userId" = u.id
    LEFT JOIN payments ON payments."userId" = u.id
    LEFT JOIN teams ON teams."userId" = u.id
    LEFT JOIN owned ON owned."userId" = u.id
    WHERE u."createdAt" >= ${from} OR u.id = ANY(${linkedIds}::text[])
      OR imports.at >= ${new Date(from.getTime() - RETURN_BEFORE_DAYS * DAY)} OR subs.at >= ${from} OR payments.paid >= ${from}`

  const accountIds = accountRows.map((a) => a.id)
  const [touchRows, platformRows] = await Promise.all([
    db.$queryRaw<Array<TouchColumns & { userId: string }>>`
      SELECT DISTINCT "userId", ${TOUCH_SQL} FROM "AnalyticsEvent"
      WHERE "userId" = ANY(${accountIds}::text[]) AND meta->>'first_platform' IS NOT NULL
      LIMIT ${MAX_ROWS}`,
    db.$queryRaw<Array<{ userId: string; platform: AppPlatform; at: Date }>>`
      SELECT "userId", ${PLATFORM_SQL} AS platform, MIN("createdAt") AS at FROM "AnalyticsEvent"
      WHERE "userId" = ANY(${accountIds}::text[]) AND "userAgent" LIKE 'Mozilla/%'
      GROUP BY 1, 2`,
  ])

  const accounts: AccountRow[] = accountRows.map((a) => ({
    id: a.id,
    createdAt: a.createdAt,
    firstImportAt: a.imported,
    returnedAt: a.returned,
    subscribedAt: a.subscribed,
    // Owning a league whose teams are unclaimed says nothing about who runs it.
    role: a.commissioner ? 'commissioner' : a.plays ? 'player' : null,
  }))

  const funnel = buildWeeklyFunnel(
    {
      rows: stepRows.map((r) => ({ step: STEP_OF[r.event]!, sessionId: r.sessionId, userId: r.userId, at: r.at })),
      accounts,
      links,
      touches: [
        ...stepRows.map((r) => ({ sessionId: r.sessionId, userId: r.userId, touch: toTouch(r) })),
        ...touchRows.map((r) => ({ sessionId: null, userId: r.userId, touch: toTouch(r) })),
      ],
      platforms: [
        ...stepRows.map((r) => ({ sessionId: r.sessionId, userId: r.userId, platform: r.platform, at: r.at })),
        ...androidRows.map((r) => ({ sessionId: r.sessionId, userId: null, platform: 'android_app' as const, at: r.at })),
        ...platformRows.map((r) => ({ sessionId: null, userId: r.userId, platform: r.platform, at: r.at })),
      ],
      internalUserIds: new Set(internal),
      weeks: weekKeys,
      weekOf: (at) => bucketKeyFor(at, 'week'),
      recordedSince: Object.fromEntries(since.map((s) => [STEP_OF[s.event]!, s.since])),
      now,
    },
    filter,
  )
  return { ...funnel, weekKeys, truncated: stepRows.length >= MAX_ROWS }
}
