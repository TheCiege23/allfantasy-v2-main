import 'server-only'

import { prisma } from '@/lib/prisma'
import { resolveLanguage, type LanguageCode } from '@/lib/i18n/constants'

/**
 * The language each person reads AllFantasy in (`UserProfile.preferredLanguage`), for an alert written
 * on the server. Someone missing from the map — no profile, no choice, or a failed read — gets English:
 * an alert in the wrong language beats no alert. Never throws.
 */
export async function readerLanguages(userIds: readonly string[]): Promise<Map<string, LanguageCode>> {
  if (userIds.length === 0) return new Map()
  try {
    const profiles = await prisma.userProfile.findMany({
      where: { userId: { in: [...userIds] } },
      select: { userId: true, preferredLanguage: true },
    })
    return new Map(profiles.map((p) => [p.userId, resolveLanguage(p.preferredLanguage?.toLowerCase().split('-')[0])]))
  } catch {
    return new Map()
  }
}
