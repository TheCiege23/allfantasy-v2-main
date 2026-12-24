import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  authAccountFindFirst: vi.fn(),
  authAccountCreate: vi.fn(),
  authAccountUpdate: vi.fn(),
  authAccountDeleteMany: vi.fn(),
  appUserFindUnique: vi.fn(),
  appUserFindFirst: vi.fn(),
  appUserCreate: vi.fn(),
  appUserUpdate: vi.fn(),
  ensureSharedAccountProfile: vi.fn(),
  hasProfanityInUsername: vi.fn(),
  getTierFromXP: vi.fn(),
  getXPRemainingToNextTier: vi.fn(),
  managerXPProfileUpsert: vi.fn(),
  bcryptHash: vi.fn(),
  transaction: vi.fn(),
  betaFindUnique: vi.fn(),
  betaUpdateMany: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    authAccount: {
      findFirst: mocks.authAccountFindFirst,
      create: mocks.authAccountCreate,
      update: mocks.authAccountUpdate,
      deleteMany: mocks.authAccountDeleteMany,
    },
    appUser: {
      findUnique: mocks.appUserFindUnique,
      findFirst: mocks.appUserFindFirst,
      create: mocks.appUserCreate,
      update: mocks.appUserUpdate,
    },
    betaInvite: { findUnique: mocks.betaFindUnique, updateMany: mocks.betaUpdateMany },
    managerXPProfile: { upsert: mocks.managerXPProfileUpsert },
    // P0-1 BETA-GATE: the OAuth create now runs inside a transaction. With INVITE_ONLY
    // unset (default here), the callback only calls tx.appUser.create — the gate is skipped.
    $transaction: mocks.transaction,
  },
}))

vi.mock("@/lib/auth/SharedAccountBootstrapService", () => ({
  ensureSharedAccountProfile: mocks.ensureSharedAccountProfile,
}))

vi.mock("@/lib/signup/UsernameProfanityGuard", () => ({
  hasProfanityInUsername: mocks.hasProfanityInUsername,
}))

vi.mock("@/lib/xp-progression/TierResolver", () => ({
  getTierFromXP: mocks.getTierFromXP,
  getXPRemainingToNextTier: mocks.getXPRemainingToNextTier,
}))

vi.mock("bcryptjs", () => ({
  default: { hash: mocks.bcryptHash },
  hash: mocks.bcryptHash,
}))

const revokeAllSessionsForUser = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth/sessionRevocation", () => ({ revokeAllSessionsForUser }))

import { Prisma } from "@prisma/client"
import { linkSocialAccountToAppUser } from "@/lib/auth/SocialAccountLinkingService"

const EXISTING_USER = {
  id: "app-user-1",
  email: "shared@example.com",
  username: "shareduser",
  displayName: "Shared User",
  avatarUrl: null,
  emailVerified: new Date(),
}

describe("linkSocialAccountToAppUser — duplicate-account protections", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.hasProfanityInUsername.mockReturnValue(false)
    mocks.getTierFromXP.mockReturnValue("bronze")
    mocks.getXPRemainingToNextTier.mockReturnValue(100)
    mocks.managerXPProfileUpsert.mockResolvedValue({})
    mocks.ensureSharedAccountProfile.mockResolvedValue({})
    mocks.bcryptHash.mockResolvedValue("hashed-placeholder")
    mocks.appUserUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...EXISTING_USER, ...data }))
    mocks.authAccountUpdate.mockResolvedValue({})
    mocks.authAccountDeleteMany.mockResolvedValue({ count: 0 })
    // Run the create transaction by invoking the callback with a tx client backed by the
    // same appUser/betaInvite mocks, so behavior is identical to a bare create when the
    // gate is off (INVITE_ONLY unset).
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        appUser: { create: mocks.appUserCreate },
        betaInvite: { findUnique: mocks.betaFindUnique, updateMany: mocks.betaUpdateMany },
      }),
    )
  })

  // PRE-ACCOUNT TAKEOVER: an attacker registers the victim's address first and sets a
  // password. The victim's verified Google sign-in must not land in an account whose
  // attacker-set password still works.
  it("a verified sign-in into an UNVERIFIED account replaces its password and revokes prior sessions", async () => {
    revokeAllSessionsForUser.mockResolvedValue(undefined)
    mocks.authAccountFindFirst.mockResolvedValue(null)
    mocks.appUserFindFirst.mockResolvedValue({ ...EXISTING_USER, emailVerified: null })
    mocks.authAccountCreate.mockResolvedValue({})

    const before = Math.floor(Date.now() / 1000)
    const result = await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-victim",
      email: "shared@example.com",
      emailVerified: true,
    })

    expect(result.id).toBe(EXISTING_USER.id)
    expect(mocks.appUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passwordHash: "hashed-placeholder", emailVerified: expect.any(Date) }),
      }),
    )
    expect(revokeAllSessionsForUser).toHaveBeenCalledTimes(1)
    const [revokedUser, cutoff] = revokeAllSessionsForUser.mock.calls[0]
    expect(revokedUser).toBe(EXISTING_USER.id)
    // Strictly before the current second, so the session this sign-in mints (iat = now)
    // is not revoked on arrival — `iat <= cutoff` would catch a cutoff of "now".
    expect(cutoff).toBeLessThan(Math.floor(Date.now() / 1000))
    expect(cutoff).toBeGreaterThanOrEqual(before - 2)
    // Provider identities planted before the proof are dropped too, and BEFORE the
    // new link is written — otherwise the attacker's own Google login still opens it.
    expect(mocks.authAccountDeleteMany).toHaveBeenCalledWith({ where: { userId: EXISTING_USER.id } })
    expect(mocks.authAccountDeleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.authAccountCreate.mock.invocationCallOrder[0],
    )
  })

  it("does not drop linked provider identities on an already-VERIFIED account", async () => {
    mocks.authAccountFindFirst.mockResolvedValue(null)
    mocks.appUserFindFirst.mockResolvedValue(EXISTING_USER)
    mocks.authAccountCreate.mockResolvedValue({})

    await linkSocialAccountToAppUser({
      provider: "discord",
      providerAccountId: "discord-owner",
      email: "shared@example.com",
      emailVerified: true,
    })

    expect(mocks.authAccountDeleteMany).not.toHaveBeenCalled()
  })

  // The account has no address, and cannot take the provider's (another row holds it).
  // It stays without one — and nothing is marked verified.
  it("does not take a provider email that belongs to another account, nor mark anything verified", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "auth-acct-1", userId: EXISTING_USER.id })
    mocks.appUserFindUnique.mockResolvedValue({
      ...EXISTING_USER,
      email: null,
      emailVerified: null,
    })
    mocks.appUserFindFirst.mockResolvedValue({ id: "user-b-holds-provider-email" })

    await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-acct-1",
      email: "shared@example.com",
      emailVerified: true,
    })

    for (const call of mocks.appUserUpdate.mock.calls) {
      expect(call[0].data).not.toHaveProperty("emailVerified")
      expect(call[0].data).not.toHaveProperty("email")
    }
  })

  // An account can be linked to a Google whose email is not its own (Settings › Connected Accounts), and a
  // member can change their email here. Signing in used to put the provider's back every time.
  it("keeps the account's own email when a linked provider signs in with a different one", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "auth-acct-1", userId: EXISTING_USER.id })
    mocks.appUserFindUnique.mockResolvedValue({ ...EXISTING_USER, email: "mine@example.com", emailVerified: null })
    mocks.appUserFindFirst.mockResolvedValue(null)

    const result = await linkSocialAccountToAppUser({
      provider: "apple",
      providerAccountId: "apple-acct-1",
      email: "relay-123@privaterelay.appleid.com",
      emailVerified: true,
    })

    expect(result).toEqual(expect.objectContaining({ id: EXISTING_USER.id, email: "mine@example.com" }))
    for (const call of mocks.appUserUpdate.mock.calls) {
      expect(call[0].data).not.toHaveProperty("email")
      expect(call[0].data).not.toHaveProperty("emailVerified")
    }
  })

  it("gives an account without an email the provider's proven one, marked verified", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "auth-acct-1", userId: EXISTING_USER.id })
    mocks.appUserFindUnique.mockResolvedValue({ ...EXISTING_USER, email: null, emailVerified: null })
    mocks.appUserFindFirst.mockResolvedValue(null)

    await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-acct-1",
      email: "shared@example.com",
      emailVerified: true,
    })

    expect(mocks.appUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "shared@example.com", emailVerified: expect.any(Date) }),
      }),
    )
  })

  it("leaves an already-VERIFIED account's password and sessions alone", async () => {
    mocks.authAccountFindFirst.mockResolvedValue(null)
    mocks.appUserFindFirst.mockResolvedValue(EXISTING_USER)
    mocks.authAccountCreate.mockResolvedValue({})

    await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-owner",
      email: "shared@example.com",
      emailVerified: true,
    })

    for (const call of mocks.appUserUpdate.mock.calls) {
      expect(call[0].data).not.toHaveProperty("passwordHash")
    }
    expect(revokeAllSessionsForUser).not.toHaveBeenCalled()
  })

  it("does not neutralize an account reached through its OWN linked provider account", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "auth-acct-1", userId: EXISTING_USER.id })
    mocks.appUserFindUnique.mockResolvedValue({ ...EXISTING_USER, emailVerified: null })
    mocks.appUserFindFirst.mockResolvedValue(null)

    await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-acct-1",
      email: "shared@example.com",
      emailVerified: true,
    })

    for (const call of mocks.appUserUpdate.mock.calls) {
      expect(call[0].data).not.toHaveProperty("passwordHash")
    }
    expect(revokeAllSessionsForUser).not.toHaveBeenCalled()
  })

  it("Google then Discord with the same email resolves to the same AppUser", async () => {
    // Neither provider has an AuthAccount row yet; both fall back to the email lookup.
    mocks.authAccountFindFirst.mockResolvedValue(null)
    mocks.appUserFindFirst.mockResolvedValue(EXISTING_USER)
    mocks.authAccountCreate.mockResolvedValue({})

    const googleResult = await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-acct-1",
      email: "shared@example.com",
      // Both providers assert a VERIFIED email — that is what lets the email-match resolve
      // to the existing account instead of falling through to the create branch. Without
      // this the test never exercised the behavior its name describes (it deref'd undefined
      // in the create path). Repaired narrowly per the P0-1 audit.
      emailVerified: true,
    })
    const discordResult = await linkSocialAccountToAppUser({
      provider: "discord",
      providerAccountId: "discord-acct-1",
      email: "shared@example.com",
      emailVerified: true,
    })

    expect(googleResult.id).toBe(EXISTING_USER.id)
    expect(discordResult.id).toBe(EXISTING_USER.id)
    expect(mocks.appUserCreate).not.toHaveBeenCalled()
  })

  it("the same providerAccountId is found via AuthAccount lookup and never creates a second AppUser, even if the caller passes a different email", async () => {
    mocks.authAccountFindFirst.mockResolvedValue({ id: "auth-acct-1", userId: EXISTING_USER.id })
    mocks.appUserFindUnique.mockResolvedValue(EXISTING_USER)
    // A conflicting-email-owner check runs before any email update is applied.
    mocks.appUserFindFirst.mockResolvedValue({ id: "some-other-user" })

    const result = await linkSocialAccountToAppUser({
      provider: "google",
      providerAccountId: "google-acct-1",
      email: "attacker-supplied-different@example.com",
    })

    expect(result.id).toBe(EXISTING_USER.id)
    expect(mocks.appUserCreate).not.toHaveBeenCalled()
    // Email update must be skipped when it would collide with a different existing user.
    expect(mocks.appUserUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: "attacker-supplied-different@example.com" }) }))
  })

  it("a provider with no email and no existing linked account cannot create an unlinked AppUser", async () => {
    mocks.authAccountFindFirst.mockResolvedValue(null)

    await expect(
      linkSocialAccountToAppUser({
        provider: "google",
        providerAccountId: "google-acct-new",
        email: null,
      })
    ).rejects.toThrow("SOCIAL_PROVIDER_EMAIL_MISSING")

    expect(mocks.appUserCreate).not.toHaveBeenCalled()
    expect(mocks.authAccountCreate).not.toHaveBeenCalled()
  })

  it("recovers from a concurrent-create race on AuthAccount(provider, providerAccountId) instead of erroring", async () => {
    mocks.authAccountFindFirst
      .mockResolvedValueOnce(null) // initial lookup: no account yet
      .mockResolvedValueOnce({ id: "auth-acct-concurrent" }) // recovery lookup after the unique-constraint catch
    mocks.appUserFindFirst.mockResolvedValue(EXISTING_USER)
    const uniqueConstraintError = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "5.22.0",
    })
    mocks.authAccountCreate.mockRejectedValue(uniqueConstraintError)

    const result = await linkSocialAccountToAppUser({
      provider: "spotify",
      providerAccountId: "spotify-acct-race",
      email: "shared@example.com",
      // Verified email → resolves to the existing account (the test's intent); the race is
      // then on the AuthAccount link, not on AppUser creation.
      emailVerified: true,
    })

    expect(result.id).toBe(EXISTING_USER.id)
    expect(mocks.authAccountFindFirst).toHaveBeenCalledTimes(2)
  })
})
