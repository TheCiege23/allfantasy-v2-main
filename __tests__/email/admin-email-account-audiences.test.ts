/**
 * Who a broadcast to people with an account reaches. The first one to "all" went to test accounts and to
 * emails nobody had confirmed, and about one in five copies bounced.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const mocks = vi.hoisted(() => ({ users: vi.fn(), preferences: vi.fn(), none: vi.fn(), send: vi.fn(), log: vi.fn() }))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    appUser: { findMany: mocks.users, count: async () => 0 },
    league: { findMany: mocks.none },
    leagueTeam: { findMany: mocks.none },
    sportsDataCache: { findMany: mocks.none },
    emailPreference: { findMany: mocks.preferences, count: async () => 0 },
    notificationOutbox: { findMany: mocks.none, findFirst: async () => null, count: async () => 0, create: mocks.log },
    resendEmailEvent: { findMany: mocks.none },
  },
}))
vi.mock("@/lib/email/marketing-email", () => ({ sendMarketingEmail: mocks.send }))

import {
  getEmailCenterStatus,
  previewEmailAudience,
  runAdminEmailAction,
  type AdminEmailAudience,
} from "@/lib/admin-dashboard/AdminEmailCenterService"

const confirmed = new Date("2026-12-01T00:00:00Z")
const user = (id: string, email: string, over: Record<string, unknown> = {}) => ({
  id,
  email,
  username: id,
  emailVerified: confirmed,
  ...over,
})
const REAL = [user("ana", "ana@mail.dev"), user("ben", "Ben@Mail.dev")]
const LEFT_OUT = [
  user("cal", "cal@mail.dev", { emailVerified: null }),
  user("afqa_runner", "runner@mail.dev"),
  user("reserved", "someone@example.com"),
  user("ours", "crew@allfantasy.ai"),
  user("placeholder", "123@sleeper.allfantasy.ai"),
]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.none.mockResolvedValue([])
  mocks.users.mockResolvedValue([...REAL, ...LEFT_OUT])
  mocks.preferences.mockResolvedValue([])
  mocks.send.mockResolvedValue({ ok: true, id: "sent-1" })
  process.env.RESEND_API_KEY = "test-key"
  process.env.RESEND_FROM = "updates@allfantasy.ai"
})

describe("audiences of people with an account", () => {
  it.each(["all", "free", "pro", "paying", "win_back", "world_cup_users"] satisfies AdminEmailAudience[])(
    "%s leaves out test, company and unconfirmed accounts, and says how many",
    async (audience) => {
      const { recipients, preview } = await previewEmailAudience(audience)
      expect(recipients.map((r) => r.userId)).toEqual(["ana", "ben"])
      expect(preview).toMatchObject({ recipientCount: 2, excludedAccounts: LEFT_OUT.length, excludedOptOuts: 0 })
    },
  )

  it("leaves out an opt-out or a bounce saved with capitals", async () => {
    mocks.preferences.mockResolvedValue([{ email: "BEN@mail.dev" }])
    const { recipients, preview } = await previewEmailAudience("all")
    expect(recipients.map((r) => r.userId)).toEqual(["ana"])
    expect(preview.excludedOptOuts).toBe(1)
    // The database compares exactly unless it is told not to.
    expect(mocks.preferences.mock.calls[0]?.[0].where.email).toMatchObject({ mode: "insensitive" })
  })

  it("sends to the same people the preview counted", async () => {
    const result = await runAdminEmailAction({
      mode: "send",
      audience: "all",
      subject: "Product update",
      body: "Here is what changed this week.",
      confirm: true,
    })
    expect(result).toMatchObject({ ok: true, sent: 2 })
    expect(mocks.send.mock.calls.map(([message]) => message.to)).toEqual(["ana@mail.dev", "Ben@Mail.dev"])
  })

  it("shows the same number on the segments panel", async () => {
    const { segments } = await getEmailCenterStatus()
    expect(segments.find((s) => s.id === "win_back")?.count).toBe(2)
  })
})
