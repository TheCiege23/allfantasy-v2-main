import type { PrismaClient } from "@prisma/client"

import { isInternalAccount } from "@/lib/analytics/realPeople"
import { activationEmailEligible, activationReminderKey } from "./activationReminder"

/**
 * People who signed up and never brought a league in, for one personal email from the admin email screen.
 *
 * Only people the automatic reminders are finished with (activationReminder.ts sends two, then stops), so
 * nobody hears from both in the same week. And once, ever: an email to this audience that went out takes
 * the person off it.
 */

export const NEVER_IMPORTED_AUDIENCE = "never_imported"
const IMPORT_PLATFORMS = ["sleeper", "espn", "yahoo", "fantrax", "mfl", "fleaflicker"]
const CHUNK = 500

export type NeverImportedDb = Pick<
  PrismaClient,
  "appUser" | "league" | "leagueTeam" | "sportsDataCache" | "emailPreference" | "notificationOutbox"
>

export type NeverImportedAudience = {
  recipients: Array<{ userId: string; email: string; username: string | null }>
  excludedOptOuts: number
}

export async function loadNeverImportedAudience(db: NeverImportedDb): Promise<NeverImportedAudience> {
  const fromImportSite = { platform: { in: IMPORT_PLATFORMS, mode: "insensitive" as const } }
  const [users, owners, claims, alreadySent] = await Promise.all([
    db.appUser.findMany({
      where: { email: { contains: "@" }, emailVerified: { not: null } },
      select: { id: true, email: true, username: true },
      orderBy: { createdAt: "desc" },
    }),
    db.league.findMany({ where: fromImportSite, select: { userId: true }, distinct: ["userId"] }),
    db.leagueTeam.findMany({
      where: { claimedByUserId: { not: null }, league: fromImportSite },
      select: { claimedByUserId: true },
      distinct: ["claimedByUserId"],
    }),
    db.notificationOutbox.findMany({
      where: {
        channel: "email",
        eventType: "admin_marketing_broadcast",
        status: "sent",
        metadata: { path: ["audience"], equals: NEVER_IMPORTED_AUDIENCE },
      },
      select: { userId: true },
    }),
  ])

  const skip = new Set<string | null>([
    ...owners.map((row) => row.userId),
    ...claims.map((row) => row.claimedByUserId),
    ...alreadySent.map((row) => row.userId),
  ])
  const candidates = users.flatMap((user) => {
    const email = user.email
    if (skip.has(user.id) || !activationEmailEligible(email) || isInternalAccount(user)) return []
    return [{ userId: user.id, email, username: user.username }]
  })

  const reminded = new Set<string>()
  const optedOut = new Set<string>()
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK)
    const [reminders, preferences] = await Promise.all([
      db.sportsDataCache.findMany({
        where: { cacheKey: { in: chunk.map((c) => activationReminderKey(c.userId, 2)) } },
        select: { cacheKey: true },
      }),
      db.emailPreference.findMany({
        where: {
          // Several writers save preferences, and not all of them lowercase the address.
          email: { in: chunk.map((c) => c.email), mode: "insensitive" },
          OR: [{ productUpdates: false }, { unsubscribedAt: { not: null } }],
        },
        select: { email: true },
      }),
    ])
    for (const row of reminders) reminded.add(row.cacheKey)
    for (const row of preferences) optedOut.add(row.email.trim().toLowerCase())
  }

  const due = candidates.filter((c) => reminded.has(activationReminderKey(c.userId, 2)))
  const recipients = due.filter((c) => !optedOut.has(c.email.trim().toLowerCase()))
  return { recipients, excludedOptOuts: due.length - recipients.length }
}
