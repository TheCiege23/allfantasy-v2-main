import 'server-only'

import { prisma } from '@/lib/prisma'
import { getUserAfProStatus } from '@/lib/entitlements/afAccess'
import type { LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'
import { PERSONAL_SKIN_PREFERENCE_KEY, readPersonalSkin } from '@/lib/league/personalSkin'

/**
 * The account's personal skin, in `UserProfile.corePreferences` — the same column and the same
 * atomic one-key write as leaguePreferencesStore.ts, so saving it cannot discard a favorite league
 * or any other key written at the same moment.
 */

/** Never throws: a failed read is "no personal skin". */
export async function getPersonalSkin(userId: string): Promise<LeagueCustomSkin | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ core: unknown }>>`
      SELECT core_preferences AS core FROM user_profiles WHERE "userId" = ${userId}
    `
    return readPersonalSkin(rows[0]?.core ?? null)
  } catch {
    return null
  }
}

/** Save a skin, or clear it with null (back to Standard). */
export async function setPersonalSkin(userId: string, skin: LeagueCustomSkin | null): Promise<void> {
  const key = PERSONAL_SKIN_PREFERENCE_KEY
  if (skin === null) {
    await prisma.$executeRaw`
      UPDATE user_profiles
      SET core_preferences = COALESCE(core_preferences, '{}'::jsonb) - ${key}::text, "updatedAt" = NOW()
      WHERE "userId" = ${userId}
    `
    return
  }
  const json = JSON.stringify(skin)
  await prisma.$executeRaw`
    INSERT INTO user_profiles ("userId", "updatedAt", core_preferences)
    VALUES (${userId}, NOW(), jsonb_build_object(${key}::text, ${json}::jsonb))
    ON CONFLICT ("userId") DO UPDATE SET
      core_preferences = COALESCE(user_profiles.core_preferences, '{}'::jsonb) ||
        jsonb_build_object(${key}::text, ${json}::jsonb),
      "updatedAt" = NOW()
  `
}

/** The same answer for a page that has not read the profile itself (the /core home). One small read. Never throws. */
export async function getViewerPersonalSkin(userId: string): Promise<LeagueCustomSkin | null> {
  const saved = await getPersonalSkin(userId)
  return saved ? resolveViewerPersonalSkin(userId, { [PERSONAL_SKIN_PREFERENCE_KEY]: saved }) : null
}

/**
 * The personal skin a page may show: the saved one, and only while the account still has AF Pro.
 * The plan is checked only when a skin is saved, so an account without one costs no extra query.
 * A lapsed plan keeps the saved choice (it comes back with the plan) and shows nothing meanwhile.
 * Never throws.
 */
export async function resolveViewerPersonalSkin(userId: string, core: unknown): Promise<LeagueCustomSkin | null> {
  const saved = readPersonalSkin(core)
  if (!saved) return null
  try {
    return (await getUserAfProStatus(userId)) ? saved : null
  } catch {
    return null
  }
}
