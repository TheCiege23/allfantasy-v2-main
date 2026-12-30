import 'server-only'

import { prisma } from '@/lib/prisma'

/** An account this young is the sign-up itself, whatever it has imported so far. */
export const NEW_ACCOUNT_MS = 24 * 60 * 60 * 1000

/**
 * Someone who reached the import from the sign-up screen (`/import?from=signup`) but already plays here.
 *
 * Google and Apple sign up and sign in with one button, so a person with an account who taps it on
 * /signup is simply signed in. They have leagues, so they belong on the home, not on "Where do you play?".
 *
 * ⚠ THE ACCOUNT'S AGE COMES FIRST, AND NOT AS A SHORTCUT. "Has a league" becomes true the moment a new
 * person's first import lands, and this page keeps its address while the success screen is up. Without
 * the age test, any re-render of the page would throw them off that screen.
 *
 * Reads only indexed columns, so it leaves out `Roster.managerUserId`. Fails to false: the import has
 * its own "Skip for now", so a database blip costs a returning person one tap.
 */
export async function isReturningAccountWithLeagues(userId: string, now: Date = new Date()): Promise<boolean> {
  try {
    const older = await prisma.appUser.findFirst({
      where: { id: userId, createdAt: { lt: new Date(now.getTime() - NEW_ACCOUNT_MS) } },
      select: { id: true },
    })
    if (!older) return false
    const [owned, claimed, rostered] = await Promise.all([
      prisma.league.findFirst({ where: { userId }, select: { id: true } }),
      prisma.leagueTeam.findFirst({ where: { claimedByUserId: userId }, select: { id: true } }),
      prisma.roster.findFirst({ where: { platformUserId: userId }, select: { id: true } }),
    ])
    return Boolean(owned || claimed || rostered)
  } catch {
    return false
  }
}
