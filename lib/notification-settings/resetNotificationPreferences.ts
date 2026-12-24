import { getDefaultNotificationPreferences } from "./NotificationPreferenceResolver"
import type { NotificationPreferences } from "./types"
import { DEFAULT_LIVE_ALERT_LEVEL } from "./liveAlertLevel"
import { DEFAULT_PLAYER_NEWS_LEVEL } from "./playerNewsLevel"
import { neutralLeagueOverride } from "./leagueOverrideEdits"

/**
 * The payload Settings › Notifications sends for "Reset to defaults".
 *
 * ⚠ THE DEFAULTS ALONE DO NOT RESET. `getDefaultNotificationPreferences()` carries only
 * `globalEnabled` + `categories`, and the server merge keeps every stored key the payload omits
 * (`mergeNotificationPreferences`) — so quiet hours and per-league mutes looked cleared, survived the
 * save, and came back on refetch, still in force. A reset has to SEND neutral values:
 *
 *  - quiet hours explicitly off, with the stock 22→7 window;
 *  - a neutral entry for every league that has an override (`{}`, or just its draft-text opt-in — see
 *    `neutralLeagueOverride`). `leagues: {}` on its own is not enough: the merge is
 *    one level deep, so `{ ...stored, ...{} }` keeps every stored league. `{}` per league is the same
 *    neutral value `LeagueNotificationOverridesCard` writes for "Follow my settings".
 *
 * `current` is the draft on screen, which `resolveNotificationPreferences` builds with `leagues`
 * passed through — so every stored league id is in it.
 */
export function buildResetNotificationPreferences(current: NotificationPreferences): NotificationPreferences {
  return {
    ...getDefaultNotificationPreferences(),
    quietHours: { enabled: false, startHour: 22, endHour: 7, allowCritical: true },
    // Sent explicitly for the same reason as quiet hours: an omitted key survives the server merge.
    liveAlertLevel: DEFAULT_LIVE_ALERT_LEVEL,
    playerNewsLevel: DEFAULT_PLAYER_NEWS_LEVEL,
    // Neutral, not empty: a league's draft-text opt-in shares the entry and is not this screen's to clear.
    leagues: Object.fromEntries(
      Object.entries(current.leagues ?? {}).map(([leagueId, override]) => [leagueId, neutralLeagueOverride(override)]),
    ),
  }
}
