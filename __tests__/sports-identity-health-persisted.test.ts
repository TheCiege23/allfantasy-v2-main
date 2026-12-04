import fs from "node:fs"
import path from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * /admin reads a STORED identity-health audit; the worker cron writes it. Running the audit on the
 * web server left it at 6.5 GB RSS with 226 MB of JS heap and SIGKILLed the site (2026-12-04).
 */

const db = vi.hoisted(() => ({
  row: null as null | { data: unknown },
  findUnique: vi.fn(),
  upsert: vi.fn(),
  sportsPlayerReads: 0,
}))

vi.mock("@/lib/prisma", () => {
  const generic = () => ({
    count: vi.fn(async () => 0),
    findMany: vi.fn(async () => {
      db.sportsPlayerReads += 1
      return []
    }),
    groupBy: vi.fn(async () => []),
    aggregate: vi.fn(async () => ({ _count: { _all: 0 } })),
  })
  const delegates: Record<string, unknown> = {
    sportsDataCache: { findUnique: db.findUnique, upsert: db.upsert },
  }
  return {
    prisma: new Proxy(delegates, {
      get(target, prop: string) {
        if (prop === "then") return undefined
        if (prop === "$queryRaw" || prop === "$queryRawUnsafe") return vi.fn(async () => [])
        if (!target[prop]) target[prop] = generic()
        return target[prop]
      },
    }),
  }
})

describe("stored sports identity-health snapshot", () => {
  beforeEach(() => {
    db.row = null
    db.sportsPlayerReads = 0
    db.findUnique.mockReset().mockImplementation(async () => db.row)
    db.upsert.mockReset().mockImplementation(async (args: { create: { data: unknown } }) => {
      db.row = { data: args.create.data }
    })
  })

  it("reads the stored copy without running the audit", async () => {
    const svc = await import("@/lib/sports-reporting/SportsIdentityHealthService")
    const empty = await svc.readPersistedSportsIdentityHealthSnapshot()
    expect(empty.generatedAt).toBe("")
    expect(empty.rows).toEqual([])
    expect(db.sportsPlayerReads).toBe(0)

    const written = await svc.computeAndPersistSportsIdentityHealthSnapshot()
    expect(db.upsert).toHaveBeenCalledTimes(1)
    expect(db.upsert.mock.calls[0][0].where).toEqual({ cacheKey: svc.PERSISTED_SNAPSHOT_KEY })
    expect(db.sportsPlayerReads).toBeGreaterThan(0) // positive control: the cron path does run it

    const readsBefore = db.sportsPlayerReads
    const read = await svc.readPersistedSportsIdentityHealthSnapshot()
    expect(read.generatedAt).toBe(written.generatedAt)
    expect(read.generatedAt).not.toBe("")
    expect(db.sportsPlayerReads).toBe(readsBefore)
  })

  it("serves an empty snapshot when the stored read fails", async () => {
    db.findUnique.mockRejectedValueOnce(new Error("db down"))
    const svc = await import("@/lib/sports-reporting/SportsIdentityHealthService")
    expect((await svc.readPersistedSportsIdentityHealthSnapshot()).generatedAt).toBe("")
  })

  it("the /admin metrics and admin actions never import the audit runner", () => {
    for (const file of ["lib/admin-dashboard/AdminCommandCenterService.ts", "lib/admin-dashboard/AdminSportsSyncService.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), file), "utf8")
      // Statements only (line starts), so a comment naming the function cannot trip this.
      expect(src).not.toMatch(/^\s*(?:import\b[^;]*\bgetSportsIdentityHealthSnapshot\b|[^/*\n]*\bgetSportsIdentityHealthSnapshot\s*\()/m)
      expect(src).toMatch(/readPersistedSportsIdentityHealthSnapshot/)
    }
  })

  it("the web start script caps glibc malloc arenas for the next process", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts/railway-next-start.cjs"), "utf8")
    expect(src).toMatch(/MALLOC_ARENA_MAX:\s*process\.env\.MALLOC_ARENA_MAX \|\| '2'/)
    expect(src).toMatch(/env:\s*childEnv/)
  })
})
