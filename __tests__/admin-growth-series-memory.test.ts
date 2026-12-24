// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * 🛑 THE GROWTH PANEL MUST NOT BUILD AN Intl.DateTimeFormat PER ROW.
 *
 * Each formatter holds about 25 KB outside the JS heap, and none of it is handed back while
 * the bucketing loop runs. At six per activity row, one /admin load on 2026-12-22 took the web
 * server from 0.3 GB to 6.1 GB. Counting constructions, rather than reading process memory,
 * keeps this exact: the count does not depend on the machine or on when a collection runs.
 */

const db = vi.hoisted(() => ({ events: [] as Array<{ createdAt: Date; userId: string | null }>, signups: [] as Array<{ createdAt: Date }> }))

vi.mock("@/lib/prisma", () => {
  const none = { findMany: async () => [] }
  return {
    prisma: {
      appUser: { findMany: async () => db.signups },
      worldCupBracketEntry: none,
      worldCupBracketChallenge: none,
      userSubscription: none,
      bracketPayment: none,
      analyticsEvent: { findMany: async () => db.events },
    },
  }
})

const NOW = new Date("2026-12-22T13:37:00Z")
const HOUR = 3_600_000

/** Deterministic rows over the last 400 days, landing at every hour, so many sit on a day boundary. */
function activityRows(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    createdAt: new Date(NOW.getTime() - ((i * 7919) % (400 * 24)) * HOUR),
    userId: i % 11 === 0 ? null : `user-${(i * i) % 97}`,
  }))
}

const RealDateTimeFormat = Intl.DateTimeFormat
let built = 0
let formatted = 0

beforeEach(() => {
  vi.resetModules()
  built = 0
  formatted = 0
  Intl.DateTimeFormat = new Proxy(RealDateTimeFormat, {
    construct(target, args) {
      built += 1
      const real = new target(...(args as ConstructorParameters<typeof Intl.DateTimeFormat>))
      return { format: (d: Date) => ((formatted += 1), real.format(d)) }
    },
  })
})

afterEach(() => {
  Intl.DateTimeFormat = RealDateTimeFormat
})

const service = () => import("@/lib/admin-dashboard/AdminGrowthSeriesService")

describe("admin growth series: cost per row", () => {
  it("builds the same handful of formatters for 200 rows as for 5,000", async () => {
    const { getAdminGrowthSeries } = await service()

    db.signups = []
    db.events = activityRows(200)
    await getAdminGrowthSeries(NOW)
    // Positive control: the counter does see this module's formatters.
    expect(built).toBeGreaterThan(0)
    expect(built).toBeLessThanOrEqual(2) // the reporting timezone, and UTC for the bucket keys

    db.signups = activityRows(5_000)
    db.events = activityRows(5_000)
    await getAdminGrowthSeries(NOW)
    expect(built).toBeLessThanOrEqual(2)
  })

  it("looks up the timezone about once per activity row, not once per row per chart", async () => {
    const { getAdminGrowthSeries } = await service()
    db.signups = []
    // Heavy repeat visits, which is what production looks like: roughly 40 rows per user-day.
    db.events = Array.from({ length: 5_000 }, (_, i) => ({
      createdAt: new Date(NOW.getTime() - (i % 48) * HOUR),
      userId: `user-${i % 5}`,
    }))
    await getAdminGrowthSeries(NOW)
    expect(formatted).toBeGreaterThanOrEqual(5_000)
    expect(formatted).toBeLessThan(6_000)
  })
})

describe("admin growth series: the numbers do not change", () => {
  it("gives the same active-user columns and totals as counting every raw row", async () => {
    const { bucketizeDistinct, buildBucketKeys, distinctWithin, getAdminGrowthSeries } = await service()
    db.signups = []
    db.events = activityRows(3_000)
    const series = await getAdminGrowthSeries(NOW)

    for (const granularity of ["day", "week", "month"] as const) {
      const keys = buildBucketKeys(granularity, NOW)
      const active = series.byGranularity[granularity].metrics.find((m) => m.key === "activeUsers")!
      const values = active.buckets.map(({ key, value }) => ({ key, value }))
      const expected = bucketizeDistinct(db.events, granularity, keys).map(({ key, value }) => ({ key, value }))

      expect(values, granularity).toEqual(expected)
      expect(active.total, granularity).toBe(distinctWithin(db.events, granularity, keys))
      expect(active.total, granularity).toBeGreaterThan(0)
    }
  })

  it("keeps one row per user per New York day, on both sides of midnight", async () => {
    const { onePerUserDay } = await service()
    const rows = [
      { createdAt: new Date("2026-12-22T04:59:00Z"), userId: "a" }, // 21 Dec, 23:59 ET
      { createdAt: new Date("2026-12-22T05:01:00Z"), userId: "a" }, // 22 Dec, 00:01 ET
      { createdAt: new Date("2026-12-22T20:00:00Z"), userId: "a" }, // 22 Dec again
      { createdAt: new Date("2026-12-22T20:00:00Z"), userId: "b" },
      { createdAt: new Date("2026-12-22T20:00:00Z"), userId: null },
    ]
    expect(onePerUserDay(rows)).toEqual([rows[0], rows[1], rows[3]])
  })
})
