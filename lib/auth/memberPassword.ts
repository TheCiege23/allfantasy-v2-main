/**
 * "Does this member have a password?" — one answer, for every screen and guard that asks.
 *
 * ⚠ A STORED HASH IS NOT AN ANSWER. Signing up with Google or Apple stores a random placeholder
 * (`hashOAuthOnlyPlaceholder` in SocialAccountLinkingService) that nobody has ever known. Reading
 * `!!passwordHash` as "can sign in with a password" told those members they had one, and let them
 * unlink the only sign-in that works.
 *
 * `AppUser.passwordSetAt` is the record: written by every path that stores a password the member chose
 * or was sent, and left empty for the placeholder.
 */

/** bcrypt cost of a real password. The placeholder uses 10, which is what tells old rows apart. */
export const MEMBER_PASSWORD_ROUNDS = 12

const MEMBER_HASH = /^\$2[abxy]\$12\$/

export type PasswordState = { passwordHash?: string | null; passwordSetAt?: Date | string | null }

/** What to write whenever a member's own password is stored. */
export function memberPasswordFields(passwordHash: string, now: Date = new Date()) {
  return { passwordHash, passwordSetAt: now }
}

/**
 * The hash's cost is the fallback, for a password stored by the previous version in the minutes
 * between the migration running and the new version taking over: it wrote no date.
 */
export function memberHasPassword(user: PasswordState | null | undefined): boolean {
  if (!user?.passwordHash) return false
  return Boolean(user.passwordSetAt) || MEMBER_HASH.test(user.passwordHash)
}

/** The columns `memberHasPassword` needs, for a Prisma `select`. */
export const PASSWORD_STATE_SELECT = { passwordHash: true, passwordSetAt: true } as const
