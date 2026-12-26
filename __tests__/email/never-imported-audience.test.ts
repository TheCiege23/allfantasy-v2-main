/**
 * Who the "Never brought a league in" email reaches. The rules that matter: nobody who has a league, opted
 * out, or is still due an automatic reminder, no test accounts, and nobody twice.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => {
  const db = {
    appUser: { findMany: vi.fn(), count: vi.fn() },
    league: { findMany: vi.fn() },
    leagueTeam: { findMany: vi.fn() },
    sportsDataCache: { findMany: vi.fn() },
    emailPreference: { findMany: vi.fn(), count: vi.fn() },
    notificationOutbox: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
    resendEmailEvent: { findMany: vi.fn() },
  }
  return { db, sendMarketingEmail: vi.fn() }
})
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }))
vi.mock("@/lib/email/marketing-email", () => ({ sendMarketingEmail: mocks.sendMarketingEmail }))

import { runAdminEmailAction } from "@/lib/admin-dashboard/AdminEmailCenterService"
import { WIN_BACK_DRAFT } from "@/lib/email/winBackDraft"

const user = (id: string, email = `${id}@gmail.com`, username: string | null = id) => ({ id, email, username })
const USERS = [
  user("due"),
  user("owner"),
  user("claimed"),
  user("optedout", "OptedOut@gmail.com"),
  user("waiting"), // has not had the second reminder yet
  user("mailed"), // got this email before
  user("tester", "tester@gmail.com", "e2e_tester"),
  user("ours", "someone@allfantasy.ai"),
  user("sleeperonly", "123@sleeper.allfantasy.ai"),
  user("due2"),
]

function setup() {
  mocks.db.appUser.findMany.mockResolvedValue(USERS)
  mocks.db.appUser.count.mockResolvedValue(0)
  mocks.db.league.findMany.mockResolvedValue([{ userId: "owner" }])
  mocks.db.leagueTeam.findMany.mockResolvedValue([{ claimedByUserId: "claimed" }])
  mocks.db.sportsDataCache.findMany.mockImplementation(async ({ where }: { where: { cacheKey: { in: string[] } } }) =>
    where.cacheKey.in.filter((key) => !key.includes(":waiting:")).map((cacheKey) => ({ cacheKey })))
  mocks.db.emailPreference.findMany.mockResolvedValue([{ email: "optedout@gmail.com" }])
  mocks.db.emailPreference.count.mockResolvedValue(0)
  mocks.db.notificationOutbox.findMany.mockResolvedValue([{ userId: "mailed" }])
  mocks.db.notificationOutbox.count.mockResolvedValue(0)
  mocks.db.notificationOutbox.findFirst.mockResolvedValue(null)
  mocks.db.notificationOutbox.create.mockResolvedValue({})
  mocks.db.resendEmailEvent.findMany.mockResolvedValue([])
  mocks.sendMarketingEmail.mockResolvedValue({ ok: true, id: "email_1" })
}

const run = (mode: "preview" | "test" | "send", confirm?: boolean) =>
  runAdminEmailAction({ mode, audience: "never_imported", subject: WIN_BACK_DRAFT.subject, body: WIN_BACK_DRAFT.body, adminEmail: "admin@allfantasy.ai", confirm })

describe("the never_imported audience", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("RESEND_API_KEY", "test-only")
    vi.stubEnv("RESEND_FROM", "AllFantasy <hello@allfantasy.ai>")
    setup()
  })

  it("previews only the people who are due, and sends nothing", async () => {
    const result = await run("preview")
    expect(result.preview.recipientCount).toBe(2)
    expect(result.preview.sample.map((s) => s.username)).toEqual(["due", "due2"])
    expect(result.preview.excludedOptOuts).toBe(1)
    expect(mocks.sendMarketingEmail).not.toHaveBeenCalled()
  })

  it("asks the database for confirmed emails, import sites and the second reminder", async () => {
    await run("preview")
    expect(mocks.db.appUser.findMany.mock.calls[0]![0].where).toMatchObject({ emailVerified: { not: null } })
    expect(mocks.db.league.findMany.mock.calls[0]![0].where.platform.in).toEqual(["sleeper", "espn", "yahoo", "fantrax", "mfl", "fleaflicker"])
    expect(mocks.db.sportsDataCache.findMany.mock.calls[0]![0].where.cacheKey.in).toContain("activation-reminder:v1:due:2")
    expect(mocks.db.notificationOutbox.findMany.mock.calls[0]![0].where).toMatchObject({
      status: "sent",
      metadata: { path: ["audience"], equals: "never_imported" },
    })
  })

  it("does not send without the confirm box", async () => {
    const result = await run("send")
    expect(result.ok).toBe(false)
    expect(mocks.sendMarketingEmail).not.toHaveBeenCalled()
  })

  it("sends once to each person due and logs it in the shape the once-ever rule reads", async () => {
    const result = await run("send", true)
    expect(result).toMatchObject({ ok: true, sent: 2, failed: 0 })
    expect(mocks.sendMarketingEmail.mock.calls.map((c) => c[0].to)).toEqual(["due@gmail.com", "due2@gmail.com"])
    expect(mocks.db.notificationOutbox.create.mock.calls[0]![0].data).toMatchObject({
      userId: "due",
      channel: "email",
      eventType: "admin_marketing_broadcast",
      status: "sent",
      metadata: { audience: "never_imported" },
    })
  })

  it("asks again when the provider says too many requests, and logs one result", async () => {
    vi.useFakeTimers()
    mocks.sendMarketingEmail.mockResolvedValueOnce({ ok: false, error: "Too many requests. You can only make 2 requests per second." })
    const sending = run("send", true)
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    expect(await sending).toMatchObject({ ok: true, sent: 2, failed: 0 })
    expect(mocks.sendMarketingEmail).toHaveBeenCalledTimes(3)
    expect(mocks.db.notificationOutbox.create).toHaveBeenCalledTimes(2)
  })
})
