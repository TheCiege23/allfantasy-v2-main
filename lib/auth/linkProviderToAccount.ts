import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { activeAccountRestriction } from "@/lib/moderation/accountSuspension"
import { isSessionRevoked } from "@/lib/auth/sessionRevocation"
import { consumeSharedRateLimit } from "@/lib/security/sharedRateLimit"
import {
  linkResultUrl,
  linkTicketCookieName,
  readLinkTicket,
  type LinkResult,
  type LinkableProvider,
} from "@/lib/auth/accountLinkTicket"

/**
 * Adds a Google or Apple account to the AllFantasy account that is signed in (Settings › Connected
 * Accounts). The SIGN-IN path is lib/auth/SocialAccountLinkingService; the two answer different questions.
 * That one finds an account for an identity, by email if it must. This one is told the account, so the
 * provider's email decides nothing here, and nothing here signs anybody in.
 */

export type ProviderIdentity = {
  provider: LinkableProvider
  /** The provider's own id for the account (`sub`). The only thing that identifies it. */
  providerAccountId: string
  email?: string | null
  /** True only when the provider itself says so. */
  emailVerified?: boolean
}

/** The account's own address, or null: a Sleeper-only account carries a made-up one nobody can verify. */
function ownAddress(email: string | null): string | null {
  const address = email?.trim().toLowerCase()
  return address && !address.endsWith("@sleeper.allfantasy.ai") ? address : null
}

export async function linkProviderToAccount(userId: string, identity: ProviderIdentity): Promise<LinkResult> {
  const { provider } = identity
  const providerAccountId = identity.providerAccountId.trim()
  if (!providerAccountId) return "failed"

  const user = await prisma.appUser.findUnique({
    where: { id: userId },
    select: { id: true, email: true, emailVerified: true },
  })
  if (!user || (await activeAccountRestriction(userId))) return "failed"

  const ownerOf = () =>
    prisma.authAccount.findFirst({ where: { provider, providerAccountId }, select: { userId: true } })
  const owner = await ownerOf()
  // ⚠ Never moved. Whoever holds it may sign in with nothing else, and taking it would lock them out.
  if (owner) return owner.userId === userId ? "already" : "taken"

  const other = await prisma.authAccount.findFirst({ where: { userId, provider }, select: { id: true } })
  if (other) return "has_other"

  const own = ownAddress(user.email)
  const vouchedFor = identity.emailVerified === true && own !== null && identity.email?.trim().toLowerCase() === own
  // ⚠ An address nobody has proven may be someone else's: no new way in is added until it is.
  if (own && !user.emailVerified && !vouchedFor) return "unverified"

  try {
    await prisma.authAccount.create({ data: { userId, type: "oauth", provider, providerAccountId } })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error
    // Someone else's sign-in, or a second tap, took it a moment ago.
    return (await ownerOf())?.userId === userId ? "already" : "taken"
  }

  /*
   * The account keeps its own email. When the provider vouches for that very address it is now proven, as
   * it is on sign-in. Best-effort: the link is already made.
   */
  if (vouchedFor && !user.emailVerified) {
    await prisma.appUser
      .update({ where: { id: userId }, data: { emailVerified: new Date() } })
      .catch((error) => console.error("[account-link] could not mark the email verified:", error))
  }
  return "linked"
}

/** Spends a ticket. The answer is always where to send the browser: never a sign-in. */
export async function finishLink(ticketValue: string, identity: ProviderIdentity): Promise<string> {
  const { provider } = identity
  try {
    const ticket = await readLinkTicket(ticketValue, provider)
    if (!ticket) return linkResultUrl(provider, "expired")
    // One use, on every instance.
    if (!(await consumeSharedRateLimit(`account-link-ticket:${ticket.id}`, 1, 60 * 60)).success) {
      return linkResultUrl(provider, "expired")
    }
    // Apple's return trip carries no session cookie, so ask whether the session that pressed Connect still lives.
    if (await isSessionRevoked({ sid: ticket.sid, id: ticket.userId, iat: ticket.sessionIat })) {
      return linkResultUrl(provider, "expired")
    }
    return linkResultUrl(provider, await linkProviderToAccount(ticket.userId, identity))
  } catch (error) {
    console.error(`[account-link] ${provider} could not be linked:`, error)
    return linkResultUrl(provider, "failed")
  }
}

/**
 * For NextAuth's signIn callback (lib/auth.ts): null when this is an ordinary sign-in, otherwise the page
 * to go to. Returning that string makes NextAuth redirect without issuing a session.
 */
export async function finishLinkIfAsked(identity: ProviderIdentity): Promise<string | null> {
  let value: string | undefined
  try {
    const { cookies } = await import("next/headers")
    value = (await cookies()).get(linkTicketCookieName())?.value
  } catch {
    return null // Outside a request there is no browser and no ticket.
  }
  return value ? finishLink(value, identity) : null
}
