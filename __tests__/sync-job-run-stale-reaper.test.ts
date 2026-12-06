import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const prismaMock = vi.hoisted(() => ({
  syncJobRun: {
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
}))

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

import { withSyncJobRun } from "@/lib/production-health/syncJobRunTelemetry"

const NOW = Date.parse("2026-08-20T07:00:00.000Z")
const firstJob = { jobName: "cron-decision-os-activity-ingest" }
const secondJob = { jobName: "cron-notification-outbox-relay" }

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
  vi.stubGlobal("__allFantasyAbandonedRunSweep", undefined)
  prismaMock.syncJobRun.create.mockResolvedValue({ id: "run-1" })
  prismaMock.syncJobRun.update.mockResolvedValue({})
  prismaMock.syncJobRun.updateMany.mockResolvedValue({ count: 0 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("shared stale-run sweep", () => {
  it("closes old running rows across jobs once and records both current runs normally", async () => {
    await withSyncJobRun(firstJob, async () => ({ ok: true }))
    await withSyncJobRun(secondJob, async () => ({ ok: true }))

    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledOnce()
    const args = prismaMock.syncJobRun.updateMany.mock.calls[0][0]
    expect(args.where).toEqual({
      status: "running",
      startedAt: { lt: new Date(NOW - 30 * 60_000) },
    })
    expect(args.data.status).toBe("failed")
    expect(args.data.errorMessage).toContain("abandoned")
    expect(args.data).not.toHaveProperty("durationMs")
    expect(prismaMock.syncJobRun.create).toHaveBeenCalledTimes(2)
    expect(prismaMock.syncJobRun.update).toHaveBeenCalledTimes(2)
    expect(prismaMock.syncJobRun.update.mock.calls[1][0].data.status).toBe("success")
  })

  it("waits five minutes before the next successful sweep", async () => {
    await withSyncJobRun(firstJob, async () => null)
    vi.setSystemTime(NOW + 5 * 60_000 - 1)
    await withSyncJobRun(secondJob, async () => null)
    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledOnce()

    vi.setSystemTime(NOW + 5 * 60_000)
    await withSyncJobRun(firstJob, async () => null)
    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledTimes(2)
  })

  it("lets jobs proceed during a sweep without starting a second sweep", async () => {
    let finishSweep!: (result: { count: number }) => void
    prismaMock.syncJobRun.updateMany.mockImplementationOnce(
      () => new Promise<{ count: number }>((resolve) => { finishSweep = resolve }),
    )

    const first = withSyncJobRun(firstJob, async () => "first")
    vi.setSystemTime(NOW + 6 * 60_000)
    await expect(withSyncJobRun(secondJob, async () => "second")).resolves.toBe("second")
    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledOnce()
    finishSweep({ count: 0 })
    await expect(first).resolves.toBe("first")
  })

  it("keeps jobs running during a database failure and retries the sweep after one minute", async () => {
    prismaMock.syncJobRun.updateMany.mockRejectedValueOnce(new Error("database unavailable"))
    await expect(withSyncJobRun(firstJob, async () => true)).resolves.toBe(true)
    vi.setSystemTime(NOW + 59_999)
    await withSyncJobRun(secondJob, async () => true)
    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledOnce()

    vi.setSystemTime(NOW + 60_000)
    await expect(withSyncJobRun(firstJob, async () => true)).resolves.toBe(true)
    expect(prismaMock.syncJobRun.updateMany).toHaveBeenCalledTimes(2)
  })
})
