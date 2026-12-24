import type {
  LeagueNotificationOverride,
  NotificationCategoryId,
  NotificationPreferences,
} from "@/lib/notification-settings/types"

/**
 * The three edits the per-league override UI can make, as pure functions.
 *
 * They live here rather than inside `LeagueNotificationOverridesCard` so the round-trip
 * test can drive the REAL edit through the REAL server merge. A test that rebuilds these
 * objects by hand would prove only that the test agrees with itself.
 *
 * 🛑 EVERY "NO OPINION" RESULT IS A NEUTRAL OBJECT (`neutralLeagueOverride`), NEVER A DELETED KEY. The save path is
 * `/api/user/profile` → `mergeNotificationPreferences`, which merges one level deep and so
 * computes `leagues = { ...stored, ...incoming }`. A key removed here is restored from
 * `stored` on the way in: the UI shows the override cleared, the request succeeds, and the
 * old value is still there on the next load. `{}` overwrites at the league-id level because
 * the merge stops after one level, and `lib/notifications/leagueOverrides.ts` treats `{}`
 * as inherit by design.
 */

/**
 * "No opinion about this league's NOTIFICATIONS" — which is not the same as an empty entry.
 *
 * 🛑 THE ENTRY IS SHARED. `draftReminderText` is a manager's "text me a reminder for the draft"
 * opt-in, written from the league's Draft tab (app/api/leagues/[leagueId]/draft-reminder-text), and
 * it lives in the same `leagues[id]` object as the mutes. A bare `{}` here replaced the whole
 * entry on save, so choosing "Follow my settings", unmuting the last category, or pressing Reset
 * on this screen silently withdrew a text reminder that this screen never shows. Nothing errored;
 * the text just did not arrive on draft day.
 *
 * So the neutral value keeps what is not this screen's to clear. An explicit `false` is kept too:
 * it is an answer, not an absence.
 */
export function neutralLeagueOverride(
  current: LeagueNotificationOverride | undefined,
): LeagueNotificationOverride {
  return typeof current?.draftReminderText === "boolean"
    ? { draftReminderText: current.draftReminderText }
    : {}
}

/** Stop overriding: fall back to the global answer. */
export function followGlobal(
  prefs: NotificationPreferences,
  leagueId: string,
): NotificationPreferences {
  return {
    ...prefs,
    leagues: { ...(prefs.leagues ?? {}), [leagueId]: neutralLeagueOverride(prefs.leagues?.[leagueId]) },
  }
}

/** Silence one league entirely, leaving the rest of the account alone. */
export function muteLeague(
  prefs: NotificationPreferences,
  leagueId: string,
): NotificationPreferences {
  const current = prefs.leagues?.[leagueId] ?? {}
  return {
    ...prefs,
    leagues: { ...(prefs.leagues ?? {}), [leagueId]: { ...current, enabled: false } },
  }
}

/** Mute or unmute a single category for one league. */
export function toggleCategory(
  prefs: NotificationPreferences,
  leagueId: string,
  category: NotificationCategoryId,
  muted: boolean,
): NotificationPreferences {
  const current = prefs.leagues?.[leagueId] ?? {}
  const set = new Set(current.mutedCategories ?? [])
  if (muted) set.add(category)
  else set.delete(category)
  const mutedCategories = Array.from(set)

  const nextLeagues = { ...(prefs.leagues ?? {}) }
  /*
   * No opinion left on this league. ⚠ Unlike `followGlobal`, this `{}` is TIDINESS, not a
   * guard — measured, not assumed: replacing this whole branch with the plain
   * `{ ...current, mutedCategories }` leaves the suite green, because `{ mutedCategories: [] }`
   * and `{}` are indistinguishable to the resolver and to `customisedLeagueIds`. It is here
   * so the stored JSON does not accumulate empty arrays, and nothing depends on it.
   * `followGlobal`'s `{}` IS load-bearing and has a failing control to prove it.
   */
  nextLeagues[leagueId] =
    mutedCategories.length === 0 && current.enabled !== false
      ? neutralLeagueOverride(current)
      : { ...current, mutedCategories }

  return { ...prefs, leagues: nextLeagues }
}
