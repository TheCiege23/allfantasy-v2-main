import { describe, expect, it, vi } from "vitest"

/*
 * The identity-health audit reads whole tables (uncapped on purpose, so its counts are true
 * counts). Run all at once, 8 sports x 10 providers held every one of those row sets in memory
 * together, and the first /admin load on a cold cache pushed the web service past its 8 GB
 * limit: five SIGKILLs, five site-wide 502s, on 2026-12-04. This pins the fix: no two
 * whole-table reads of sportsPlayer are ever in flight at the same time.
 */

const inFlight = vi.hoisted(() => ({ now: 0, max: 0, total: 0, maxTake: 0 }))

const prismaMock = vi.hoisted(() => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
  const generic = () => ({
    count: vi.fn(async () => 5),
    findMany: vi.fn(async () => {
      await tick()
      return []
    }),
    groupBy: vi.fn(async () => []),
    aggregate: vi.fn(async () => ({ _count: { _all: 0 } })),
  })
  const delegates: Record<string, ReturnType<typeof generic>> = {}
  const sportsPlayer = generic()
  sportsPlayer.findMany = vi.fn(async (args?: { orderBy?: unknown; take?: number }) => {
    inFlight.maxTake = Math.max(inFlight.maxTake, args?.take ?? 0)
    // Only the paged whole-table reads carry `orderBy: { id: "asc" }`; the capped
    // `distinct: ["team"], take: 2000` read is not what this guards.
    const paged = Boolean(args && args.orderBy)
    if (paged) {
      inFlight.now += 1
      inFlight.total += 1
      inFlight.max = Math.max(inFlight.max, inFlight.now)
    }
    await tick()
    if (paged) inFlight.now -= 1
    return []
  })
  delegates.sportsPlayer = sportsPlayer
  return new Proxy(delegates, {
    get(target, prop: string) {
      if (prop === "then") return undefined
      if (prop === "$queryRaw" || prop === "$queryRawUnsafe") return vi.fn(async () => [])
      if (!target[prop]) target[prop] = generic()
      return target[prop]
    },
  })
})

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

describe("getSportsIdentityHealthSnapshot — memory", () => {
  it("never has two whole-table sportsPlayer reads in flight at once", async () => {
    const { getSportsIdentityHealthSnapshot } = await import("@/lib/sports-reporting/SportsIdentityHealthService")
    await getSportsIdentityHealthSnapshot({ fresh: true })

    // Positive control: the reads did happen (7 sports x (10 providers + 1 headshot read)).
    expect(inFlight.total).toBeGreaterThanOrEqual(70)
    expect(inFlight.max).toBe(1)
    // Pages stay small: each one passes through the Prisma engine's native memory, which the
    // process does not hand back (6,491 MB RSS against 226 MB of heap, 2026-12-04).
    expect(inFlight.maxTake).toBeGreaterThan(0)
    expect(inFlight.maxTake).toBeLessThanOrEqual(5_000)
  })
})
