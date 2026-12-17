import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * A SKIPPED RUN IS NOT AN ATTEMPT (2026-12-15).
 *
 * `runAutomationJob` added one to `attemptCount` on every run and a skip never gave it back. A skipped
 * job re-runs under the same idempotency key on the next fire, so a waiver job held for a day (a Guilly
 * chop not landed yet) was skipped every 5 minutes and its count climbed into the hundreds. The first
 * thrown error after that marked the job failed past `maxAttempts`, and every later fire was refused.
 *
 * The store below is the three tables the envelope writes, kept in memory, with the increment and
 * decrement Prisma would apply. Nothing here touches a database.
 */

type JobRow = {
  id: string
  idempotencyKey: string
  status: string
  attemptCount: number
  maxAttempts: number
  startedAt: Date | null
  finishedAt: Date | null
  lastError: string | null
  metadata: unknown
}

const h = vi.hoisted(() => ({
  jobs: new Map<string, Record<string, unknown>>(),
  auditActions: [] as string[],
  failAuditCreate: false,
  failRunUpdate: false,
  failRealtime: false,
  engineSkipReason: "guillotine_chop_pending" as string | null,
  processCalls: 0,
}))

function applyJobData(row: Record<string, unknown>, data: Record<string, unknown>) {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && !(value instanceof Date) && "increment" in (value as object)) {
      row[key] = Number(row[key] ?? 0) + Number((value as { increment: number }).increment)
    } else if (value && typeof value === "object" && !(value instanceof Date) && "decrement" in (value as object)) {
      row[key] = Number(row[key] ?? 0) - Number((value as { decrement: number }).decrement)
    } else {
      row[key] = value
    }
  }
}

vi.mock("@/lib/prisma", () => {
  const byId = (id: string) => Array.from(h.jobs.values()).find((j) => j.id === id)
  return {
    prisma: {
      automationJob: {
        findUnique: vi.fn(async ({ where }: { where: { idempotencyKey: string } }) => {
          const row = h.jobs.get(where.idempotencyKey)
          return row ? { ...row } : null
        }),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = {
            id: `job-${h.jobs.size + 1}`,
            attemptCount: 0,
            startedAt: null,
            finishedAt: null,
            lastError: null,
            ...data,
          }
          h.jobs.set(String(data.idempotencyKey), row)
          return { ...row }
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = byId(where.id)
          if (!row) throw new Error("job not found")
          applyJobData(row, data)
          return { ...row }
        }),
        findUniqueOrThrow: vi.fn(async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
          const row = where.id ? byId(where.id) : h.jobs.get(String(where.idempotencyKey))
          if (!row) throw new Error("job not found")
          return { ...row }
        }),
      },
      automationRun: {
        create: vi.fn(async () => ({ id: "run-1" })),
        update: vi.fn(async () => {
          if (h.failRunUpdate) throw new Error("run row write failed")
          return {}
        }),
      },
      automationAuditLog: {
        create: vi.fn(async ({ data }: { data: { action: string } }) => {
          if (h.failAuditCreate) throw new Error("audit log write failed")
          h.auditActions.push(data.action)
          return {}
        }),
      },
    },
  }
})

// The waiver job's collaborators. The envelope (`runAutomationJob`) and the job itself are real.
vi.mock("@/lib/waiver-wire/process-engine", () => ({
  processWaiverClaimsForLeague: vi.fn(async (_leagueId: string, opts: { onSkip?: (reason: string) => void }) => {
    h.processCalls += 1
    if (h.engineSkipReason) opts.onSkip?.(h.engineSkipReason)
    return []
  }),
}))
vi.mock("@/lib/automation/locks", () => ({
  withAutomationLock: async (_key: string, _opts: unknown, run: () => Promise<unknown>) => ({ ok: true, value: await run() }),
}))
vi.mock("@/lib/automation/realtime", () => ({
  publishRealtimeEvent: vi.fn(async () => {
    if (h.failRealtime) throw new Error("realtime write failed")
    return {}
  }),
}))
vi.mock("@/lib/automation/notifications", () => ({ enqueueLeagueChatNotification: vi.fn(async () => undefined) }))
vi.mock("@/lib/waiver-wire/settings-service", () => ({ getEffectiveLeagueWaiverSettings: vi.fn() }))
vi.mock("@/lib/waiver-wire/waiver-state-service", () => ({ getLeagueWaiverState: vi.fn(), refreshLeagueWaiverNextRunAt: vi.fn() }))

import { runAutomationJob } from "@/lib/automation/engine"
import { RetryableAutomationError } from "@/lib/automation/errors"
import { buildWaiverJobIdempotencyKey, processLeagueWaiversJob } from "@/lib/automation/jobs/waivers/processLeagueWaiversJob"

const KEY = "waivers|league-1|2026-12-01"
const CTX = { jobType: "waivers.processLeague", leagueId: "league-1", idempotencyKey: KEY }

function job(key: string = KEY): JobRow {
  return h.jobs.get(key) as unknown as JobRow
}

const skip = async () => ({ status: "skipped" as const, message: "League skipped: this week's Guilly chop has not landed yet." })

beforeEach(() => {
  vi.clearAllMocks()
  h.jobs.clear()
  h.auditActions.length = 0
  h.failAuditCreate = false
  h.failRunUpdate = false
  h.failRealtime = false
  h.engineSkipReason = "guillotine_chop_pending"
  h.processCalls = 0
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

describe("runAutomationJob — a skipped run does not count as an attempt", () => {
  it("leaves the job retryable after 300 skips and then one failure", async () => {
    // One day of a held waiver job: the cron fires every 5 minutes and the run is skipped each time.
    for (let i = 0; i < 300; i += 1) {
      const res = await runAutomationJob(CTX, skip)
      expect(res.status).toBe("skipped")
    }
    expect(job().status).toBe("skipped")
    expect(job().attemptCount).toBe(0)

    const failed = await runAutomationJob(CTX, async () => {
      throw new Error("database blip")
    })
    expect(failed.status).toBe("failed")
    expect(job().attemptCount).toBe(1)

    // The next fire must reach the handler: one real failure is one attempt out of three.
    const handler = vi.fn(skip)
    const next = await runAutomationJob(CTX, handler)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(next.message).not.toBe("Max attempts exceeded")
    expect(next.status).toBe("skipped")
  })

  it("keeps a retryable error retryable after a long run of skips", async () => {
    for (let i = 0; i < 300; i += 1) await runAutomationJob(CTX, skip)
    const res = await runAutomationJob(CTX, async () => {
      throw new RetryableAutomationError("Waiver lock unavailable")
    })
    // Before the fix the count stood at 301, so this was "failed" for good instead of "pending".
    expect(res.status).toBe("pending")
    expect(job().status).toBe("pending")
    expect(job().attemptCount).toBe(1)
  })

  it("CONTROL: three real failures still block the job, and the handler is not run again", async () => {
    const boom = async () => {
      throw new Error("handler is broken")
    }
    for (let i = 0; i < 3; i += 1) {
      const res = await runAutomationJob(CTX, boom)
      expect(res.status).toBe("failed")
    }
    expect(job().attemptCount).toBe(3)

    const handler = vi.fn(skip)
    const blocked = await runAutomationJob(CTX, handler)
    expect(handler).not.toHaveBeenCalled()
    expect(blocked).toMatchObject({ status: "failed", message: "Max attempts exceeded", runId: "no-run" })
    expect(h.auditActions).toContain("automation.job.blocked")
  })

  it("CONTROL: skips between failures give nothing back for the failures themselves", async () => {
    const boom = async () => {
      throw new Error("handler is broken")
    }
    await runAutomationJob(CTX, boom)
    await runAutomationJob(CTX, boom)
    for (let i = 0; i < 20; i += 1) await runAutomationJob(CTX, skip)
    expect(job().attemptCount).toBe(2)
    await runAutomationJob(CTX, boom)
    expect(job().attemptCount).toBe(3)

    const handler = vi.fn(skip)
    const blocked = await runAutomationJob(CTX, handler)
    expect(handler).not.toHaveBeenCalled()
    expect(blocked.message).toBe("Max attempts exceeded")
  })

  it("stays a skip when the skip's audit-log write throws", async () => {
    h.failAuditCreate = true
    const res = await runAutomationJob(CTX, skip)
    expect(res.status).toBe("skipped")
    expect(job().status).toBe("skipped")
    expect(job().attemptCount).toBe(0)
    expect(job().lastError).toBeNull()
  })

  it("stays a skip when closing the skipped run row throws", async () => {
    h.failRunUpdate = true
    const res = await runAutomationJob(CTX, skip)
    expect(res.status).toBe("skipped")
    expect(job().status).toBe("skipped")
    expect(job().attemptCount).toBe(0)
  })
})

describe("processLeagueWaiversJob — a skipped waiver run survives its own reporting", () => {
  const scheduledFor = new Date("2026-12-01T10:00:00.000Z")
  const key = buildWaiverJobIdempotencyKey("league-1", scheduledFor)
  const run = () => processLeagueWaiversJob({ leagueId: "league-1", trigger: "cron", scheduledFor })

  it("CONTROL: a skipped run is reported as skipped and gives its attempt back", async () => {
    const res = await run()
    expect(res.ok).toBe(true)
    expect(h.processCalls).toBe(1)
    expect(job(key).status).toBe("skipped")
    expect(job(key).attemptCount).toBe(0)
    expect(h.auditActions).toEqual(expect.arrayContaining(["waivers.skipped", "automation.job.skipped"]))
    expect(res.message).toContain("Guilly")
    expect(res.message).not.toMatch(/guillotine/i)
  })

  it("stays skipped when the realtime notification write throws", async () => {
    h.failRealtime = true
    const res = await run()
    expect(res.ok).toBe(true)
    expect(job(key).status).toBe("skipped")
    expect(job(key).attemptCount).toBe(0)
    expect(job(key).lastError).toBeNull()
  })

  it("stays skipped when the audit-log write throws", async () => {
    h.failAuditCreate = true
    const res = await run()
    expect(res.ok).toBe(true)
    expect(job(key).status).toBe("skipped")
    expect(job(key).attemptCount).toBe(0)
    expect(job(key).lastError).toBeNull()
  })

  it("a day of skips with failing reporting writes never blocks the job", async () => {
    h.failRealtime = true
    h.failAuditCreate = true
    for (let i = 0; i < 288; i += 1) await run()
    expect(h.processCalls).toBe(288)
    expect(job(key).status).toBe("skipped")
    expect(job(key).attemptCount).toBe(0)

    // The chop lands; the run has work to do and the engine is reached.
    h.failRealtime = false
    h.failAuditCreate = false
    h.engineSkipReason = null
    const res = await run()
    expect(h.processCalls).toBe(289)
    expect(res.ok).toBe(true)
    expect(job(key).status).toBe("completed")
  })
})
