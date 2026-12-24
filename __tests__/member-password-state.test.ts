// @vitest-environment node
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

/*
 * "Does this member have a password?" A Google or Apple sign-up stores a random placeholder hash
 * nobody knows. Reading `!!passwordHash` as "has a password" let those members unlink the only
 * sign-in that works. These pin the one answer (lib/auth/memberPassword.ts), every guard that asks,
 * and every path that stores a password.
 */

const db = vi.hoisted(() => ({
  authAccount: { findMany: vi.fn(), deleteMany: vi.fn() },
  appUser: { findUnique: vi.fn(), update: vi.fn() },
  userProfile: { findUnique: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  passwordResetToken: { findUnique: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: db }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => ({ user: { id: "u1" } })) }))
// The real one asks a public service about the password; a test must not.
vi.mock("@/lib/auth/breachedPassword", () => ({ isPasswordBreached: vi.fn(async () => false), BREACHED_PASSWORD_MESSAGE: "" }))
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }))
vi.mock("@/lib/auth/sessionRevocation", () => ({ revokeAllSessionsForUser: vi.fn(async () => true) }))
vi.mock("@/lib/auth/passwordGuessBudget", () => ({
  spendPasswordGuess: vi.fn(async () => true),
  clearPasswordGuesses: vi.fn(async () => undefined),
}))
vi.mock("bcryptjs", () => ({
  default: {
    compare: vi.fn(async () => true),
    hash: vi.fn(async (_plain: string, rounds: number) => `$2b$${rounds}$abcdefghijklmnopqrstuv`),
  },
}))

import { memberHasPassword, memberPasswordFields } from "@/lib/auth/memberPassword"

const PLACEHOLDER = "$2b$10$abcdefghijklmnopqrstuv"
const REAL = "$2b$12$abcdefghijklmnopqrstuv"

beforeEach(() => {
  vi.clearAllMocks()
  db.authAccount.deleteMany.mockResolvedValue({ count: 1 })
  db.userProfile.updateMany.mockResolvedValue({ count: 1 })
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db))
})

describe("memberHasPassword", () => {
  it("is not fooled by the placeholder a Google or Apple sign-up stores", () => {
    expect(memberHasPassword({ passwordHash: PLACEHOLDER, passwordSetAt: null })).toBe(false)
  })

  it("is true once the member has set one", () => {
    expect(memberHasPassword(memberPasswordFields(REAL))).toBe(true)
  })

  it("still recognises a real password the previous version stored without a date", () => {
    expect(memberHasPassword({ passwordHash: REAL, passwordSetAt: null })).toBe(true)
  })

  it("is false with no hash at all, whatever the date says", () => {
    expect(memberHasPassword({ passwordHash: null, passwordSetAt: new Date() })).toBe(false)
    expect(memberHasPassword(null)).toBe(false)
  })
})

describe("the guards against locking someone out", () => {
  const googleOnly = () => db.authAccount.findMany.mockResolvedValue([{ provider: "google" }])

  it("refuses to unlink the only sign-in of a member whose password is a placeholder", async () => {
    googleOnly()
    db.appUser.findUnique.mockResolvedValue({ passwordHash: PLACEHOLDER, passwordSetAt: null })
    const { DELETE } = await import("@/app/api/user/connected-accounts/[providerId]/route")
    const res = await DELETE(new Request("http://localhost/x"), { params: Promise.resolve({ providerId: "google" }) })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("LOCKOUT_RISK")
    expect(db.authAccount.deleteMany).not.toHaveBeenCalled()
  })

  it("lets a member with a real password unlink it (control)", async () => {
    googleOnly()
    db.appUser.findUnique.mockResolvedValue({ passwordHash: REAL, passwordSetAt: new Date() })
    const { DELETE } = await import("@/app/api/user/connected-accounts/[providerId]/route")
    const res = await DELETE(new Request("http://localhost/x"), { params: Promise.resolve({ providerId: "google" }) })
    expect(res.status).toBe(200)
    expect(db.authAccount.deleteMany).toHaveBeenCalled()
  })

  it("says so up front, in the list Settings draws", async () => {
    googleOnly()
    db.appUser.findUnique.mockResolvedValue({ passwordHash: PLACEHOLDER, passwordSetAt: null })
    const { GET } = await import("@/app/api/user/connected-accounts/route")
    const { providers } = (await (await GET()).json()) as { providers: Array<Record<string, unknown>> }
    expect(providers.find((p) => p.id === "google")).toMatchObject({ disconnectable: false, disconnectBlockedReason: "LOCKOUT_RISK" })
  })

  it("refuses to disconnect Spotify when it is the only sign-in and the password is a placeholder", async () => {
    db.authAccount.findMany.mockResolvedValue([{ provider: "spotify" }])
    db.appUser.findUnique.mockResolvedValue({ passwordHash: PLACEHOLDER, passwordSetAt: null })
    const { POST } = await import("@/app/api/auth/spotify/disconnect/route")
    expect((await POST()).status).toBe(409)
    expect(db.authAccount.deleteMany).not.toHaveBeenCalled()
  })

  it("Settings says the password is not set, and never sends the hash", async () => {
    db.userProfile.findUnique.mockResolvedValue(null)
    db.appUser.findUnique.mockResolvedValue({
      id: "u1", username: "guap", email: "a@example.com", emailVerified: null, displayName: null, avatarUrl: null,
      passwordHash: PLACEHOLDER, passwordSetAt: null, profile: null,
    })
    const { getSettingsProfile } = await import("@/lib/user-settings/SettingsQueryService")
    const profile = await getSettingsProfile("u1")
    expect(profile).toMatchObject({ hasPassword: false })
    expect(JSON.stringify(profile)).not.toContain(PLACEHOLDER)
  })
})

describe("storing a password records that it was set", () => {
  const stored = { passwordHash: REAL, passwordSetAt: expect.any(Date) }

  it("changing it", async () => {
    db.appUser.findUnique.mockResolvedValue({ passwordHash: REAL })
    db.appUser.update.mockResolvedValue({})
    const { POST } = await import("@/app/api/user/password/change/route")
    const res = await POST(
      new Request("http://localhost/api/user/password/change", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: "OldPassw0rd", newPassword: "NewPassw0rd" }),
      }) as never,
    )
    expect(res.status).toBe(200)
    expect(db.appUser.update).toHaveBeenCalledWith(expect.objectContaining({ data: stored }))
  })

  it("resetting it, which is how a Google or Apple member sets their first one", async () => {
    db.passwordResetToken.findUnique.mockResolvedValue({ userId: "u1", expiresAt: new Date(Date.now() + 60_000) })
    db.appUser.update.mockResolvedValue({})
    const { POST } = await import("@/app/api/auth/password/reset/confirm/route")
    const res = await POST(
      new Request("http://localhost/api/auth/password/reset/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "a".repeat(64), newPassword: "NewPassw0rd" }),
      }) as never,
    )
    expect(res.status).toBe(200)
    expect(db.appUser.update).toHaveBeenCalledWith(expect.objectContaining({ data: stored }))
  })

  /*
   * The rest by source, the convention these heavy modules already use (beta-gate-account-creation).
   * Every file that hashes a member's password must store it through memberPasswordFields; a new one
   * that writes a bare `passwordHash` would bring the wrong answer back for its members.
   */
  it("every file that hashes an account password stores it with its date", () => {
    const files = execFileSync("git", ["grep", "-lE", "bcrypt(js)?\\.hash\\(", "--", "app", "lib", "server"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
    const writers = files.filter((f) => /appUser\b/.test(readFileSync(path.join(process.cwd(), f), "utf8")))
    expect(writers.length).toBeGreaterThanOrEqual(6)
    for (const file of writers) {
      const src = readFileSync(path.join(process.cwd(), file), "utf8")
      const hashes = src.match(/bcrypt(?:js)?\.hash\(/g)!.length
      const recorded = (src.match(/memberPasswordFields\(/g) ?? []).length
      if (file === "lib/auth/SocialAccountLinkingService.ts") {
        // The placeholder: cost 10 (what tells it apart), and it clears the date it replaces.
        expect(src).toContain("OAUTH_PLACEHOLDER_BCRYPT_ROUNDS = 10")
        expect(src).toMatch(/userUpdates\.passwordHash = await hashOAuthOnlyPlaceholder\(\)[\s\S]{0,160}userUpdates\.passwordSetAt = null/)
        expect(recorded, file).toBe(0)
      } else {
        expect(recorded, file).toBeGreaterThanOrEqual(hashes)
      }
    }
  })
})
