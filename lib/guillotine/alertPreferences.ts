import 'server-only'

/**
 * Who among these users still takes this category of alert for this league — read BEFORE an alert is built,
 * with the dispatcher's own functions (the global switch, the category switch, the per-league mute), so a
 * manager who turned it off is not even computed for (the daily start reminder scores every roster) and is
 * never recorded as "told".
 *
 * ⚠ THIS IS A PRE-FILTER, NOT THE AUTHORITY. `dispatchNotification` reads the same switches again, plus quiet
 * hours and each channel, so this never has to be complete. That is why it FAILS OPEN: a profile that cannot be
 * read keeps the user, and the dispatcher decides — an unreadable settings row must not silence an alert the
 * manager asked for.
 */
import { isCategoryAllowedForLeague } from '@/lib/notifications/leagueOverrides'
import { resolveNotificationPreferences } from '@/lib/notification-settings/NotificationPreferenceResolver'
import type { NotificationCategoryId, NotificationPreferences } from '@/lib/notification-settings/types'

export type LoadNotificationProfile = (userId: string) => Promise<{ notificationPreferences?: unknown } | null>

async function defaultLoadProfile(userId: string): Promise<{ notificationPreferences?: unknown } | null> {
  const { getSettingsProfile } = await import('@/lib/user-settings')
  return getSettingsProfile(userId) as Promise<{ notificationPreferences?: unknown } | null>
}

/** True when the saved preferences let `category` reach this user about `leagueId`. */
export function preferencesAllow(saved: unknown, category: NotificationCategoryId, leagueId: string | null): boolean {
  const raw = (saved ?? null) as NotificationPreferences | null
  if (raw?.globalEnabled === false) return false
  const prefs = resolveNotificationPreferences(raw)
  if (!prefs.globalEnabled) return false
  if (!prefs.categories?.[category]?.enabled) return false
  return isCategoryAllowedForLeague(prefs, category, leagueId)
}

export async function usersAcceptingCategory(
  userIds: readonly string[],
  category: NotificationCategoryId,
  leagueId: string | null,
  deps: { loadProfile?: LoadNotificationProfile } = {},
): Promise<Set<string>> {
  const load = deps.loadProfile ?? defaultLoadProfile
  const out = new Set<string>()
  for (const userId of new Set(userIds)) {
    try {
      const profile = await load(userId)
      // No profile: the dispatcher would suppress it too (`no_profile`).
      if (!profile) continue
      if (preferencesAllow(profile.notificationPreferences, category, leagueId)) out.add(userId)
    } catch {
      out.add(userId)
    }
  }
  return out
}
