/**
 * Notification preference per category: enabled + delivery channels.
 */

export type NotificationCategoryId =
  | "lineup_reminders"
  | "matchup_results"
  | "waiver_processing"
  | "trade_proposals"
  | "trade_accept_reject"
  | "chat_mentions"
  | "league_announcements"
  | "bracket_updates"
  | "ai_alerts"
  | "league_drama"
  | "commissioner_alerts"
  | "system_account"
  | "injury_alerts"
  | "performance_alerts"
  | "lineup_alerts"
  | "draft_alerts"
  | "draft_intel_alerts"
  | "autocoach"
  | "followed_players"
  | "followed_teams"
  | "followed_team_scores"
  | "direct_messages"
  | "league_chat"
  | "career_milestones"
  | "breaking_news"
  | "wrestling"
  | "live_game_alerts"
  | "imported_scoring"
  | "imported_lineup"
  | "imported_trade"
  | "imported_draft"

export interface NotificationChannelPrefs {
  enabled: boolean
  inApp: boolean
  email: boolean
  sms: boolean
  /**
   * Phone / browser push — its own switch since 2026-09-14 (user decision). Before that
   * push simply followed `inApp`, so an alert could not stay in the bell and off the phone.
   *
   * ⚠ OPTIONAL, AND ABSENT MEANS "WHATEVER inApp SAYS". Every stored row predates this
   * field. Reading absence as off would silence every phone on deploy; reading it as on
   * would start buzzing people who had switched in-app off. Read it through
   * `resolveNotificationPreferences` (or `push ?? inApp`), never raw.
   */
  push?: boolean
}

/**
 * Per-league override. Global settings are the default; a league may opt out entirely
 * or mute individual categories.
 *
 * ⚠ AN ABSENT ENTRY MEANS "FOLLOW THE GLOBAL SETTING", NOT "OFF". Every existing row
 * predates this field, so treating absence as a decision would silence every league in
 * the product on deploy. `undefined` and `{}` must both inherit.
 */
export interface LeagueNotificationOverride {
  /** false silences this league entirely. Absent = follow global. */
  enabled?: boolean
  /** Categories muted for THIS league only. Absent = follow global. */
  mutedCategories?: NotificationCategoryId[]
  /**
   * "Text me a reminder for the draft" (Draft tab checkbox): also text this league's day-before and hour-before
   * draft reminder. Absent / false = no text for it (the in-app, push and email reminder are unchanged).
   */
  draftReminderText?: boolean
}

export interface NotificationPreferences {
  globalEnabled?: boolean
  pushDevices?: { mobile?: boolean; desktop?: boolean }
  categories?: Partial<Record<NotificationCategoryId, NotificationChannelPrefs>>
  /**
   * Quiet hours, evaluated in the user's timezone by `lib/notifications/quietHours.ts`.
   * Suppresses email, push and SMS — the in-app row is a log and still gets written.
   */
  quietHours?: {
    startHour: number
    endHour: number
    timezone?: string | null
    allowCritical?: boolean
    enabled?: boolean
  }
  /**
   * Per-league overrides, keyed by League id.
   *
   * ⚠ STORED IN THE EXISTING `UserProfile.notificationPreferences` JSON ON PURPOSE.
   * A dedicated column or join table would be a schema change, and a migration is not
   * pushable work in this repo — it is a separate decision that belongs to the account
   * owner. This shape needs no migration and no backfill, because absence inherits.
   */
  leagues?: Record<string, LeagueNotificationOverride>
  /**
   * How much a person hears during live games — see lib/notification-settings/liveAlertLevel.ts.
   * Absent = 'everything', which is what everyone got before the setting existed.
   */
  liveAlertLevel?: 'everything' | 'my_teams' | 'close_games' | 'off'
  /**
   * How much a person hears about players on their rosters — see lib/notification-settings/playerNewsLevel.ts.
   * Absent = 'starters'.
   */
  playerNewsLevel?: 'starters' | 'roster' | 'off'
}

export const NOTIFICATION_CATEGORY_IDS: NotificationCategoryId[] = [
  "lineup_reminders",
  "matchup_results",
  "waiver_processing",
  "trade_proposals",
  "trade_accept_reject",
  "chat_mentions",
  "league_announcements",
  "bracket_updates",
  "ai_alerts",
  "league_drama",
  "commissioner_alerts",
  "system_account",
  "injury_alerts",
  "performance_alerts",
  "lineup_alerts",
  "draft_alerts",
  "draft_intel_alerts",
  "autocoach",
  "followed_players",
  "followed_teams",
  "followed_team_scores",
  "direct_messages",
  "league_chat",
  "career_milestones",
  "breaking_news",
  "wrestling",
  "live_game_alerts",
  "imported_scoring",
  "imported_lineup",
  "imported_trade",
  "imported_draft",
]

/** Imported activity has independent controls; it must not enable native AF alerts. */
export const IMPORTED_NOTIFICATION_CATEGORY_IDS = [
  "imported_scoring", "imported_lineup", "imported_trade", "imported_draft",
] as const satisfies readonly NotificationCategoryId[]

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategoryId, string> = {
  // Chimmy's two weekly messages: the waiver check on Tuesday (lib/chimmy-alerts/waiverCheck.ts) and
  // the lineup check before the main slate (lib/chimmy-alerts/lineupCheck.ts). One toggle for both —
  // each can also be muted on its own from the Chimmy alert controls (Waivers / Lineup classes).
  lineup_reminders: "Chimmy's weekly lineup & waiver checks",
  matchup_results: "Game scores, halftime, close games & finals",
  waiver_processing: "Waiver processing",
  trade_proposals: "Trade proposals",
  // Counters route here too — a toggle that governs an outcome it does not name
  // is invisible in exactly the way this category's missing notifications were.
  trade_accept_reject: "Trade accept / reject / counter",
  chat_mentions: "Chat mentions",
  league_announcements: "League announcements & @all",
  bracket_updates: "Bracket updates",
  ai_alerts: "Chimmy alerts",
  league_drama: "League drama / storylines",
  commissioner_alerts: "Commissioner alerts",
  system_account: "System & account alerts",
  injury_alerts: "Team injury updates",
  performance_alerts: "Scoring plays & big plays",
  lineup_alerts: "Starting lineup alerts",
  draft_alerts: "Draft alerts (on the clock, timer, trade offers)",
  draft_intel_alerts: "Draft intelligence (Chimmy queue, Chimmy DMs, recap)",
  autocoach: "Chimmy AutoCoach lineup swaps",
  // Players followed from the ☆ on any player card (2026-09-14) — injuries and big news about
  // them, including players on none of your rosters. Its own switch so a follow can stay in the
  // bell and off the phone, or be silenced without touching roster injury alerts.
  followed_players: "Players you follow — injuries & news",
  // Teams followed from the "follow your teams" prompt or Settings (2026-10-03): news and injuries
  // for that team and its players, not the whole league. Its own switch, so team chatter can stay in
  // the bell and off the phone without touching roster or player-follow alerts.
  followed_teams: "Teams you follow — news & injuries",
  // Halftime and final scores for followed teams (phase 2, 2026-10-03; NFL + college football). Its
  // own switch, so someone can keep the news and mute the scores, or the other way round.
  followed_team_scores: "Teams you follow — scores",
  // A DM or huddle message from someone (2026-09-25). Sent by the server when the message is saved
  // (lib/chat-notifications/chatMessageNotifier.ts); at most one alert per conversation per 10 minutes
  // while it is unread, and at most one email per conversation an hour.
  direct_messages: "Direct messages & huddles",
  // Every message in league chat. OPT-IN: off on every channel until the user turns it on — see
  // OPT_IN_NOTIFICATION_CATEGORY_IDS below.
  league_chat: "League chat messages",
  // Live-career plan, phase 4 (lib/core-app/careerMilestoneNotify.ts): a title won, a new award
  // tier, a career-wins mark — each at most once ever, and only for a season that just finished,
  // never for history an import backfilled.
  career_milestones: "Career milestones — titles, awards & records",
  // Real-world breaking news (2026-10-15, lib/news/breakingNewsAlerts.ts): trades, signings, firings,
  // suspensions and season-ending injuries, from trusted outlets only, for the sports you play or the
  // teams you follow. Capped per person per day at the sender.
  breaking_news: "Sports news — injuries, trades & headlines",
  // WWE and AEW news (2026-12-21, lib/wrestling/wrestlingNewsAlerts.ts). OPT-IN: nobody plays a
  // wrestling league, so nothing about a person's leagues says they want it. Spoiler-free on the
  // phone: a headline that reads like a result goes to the bell only, never a push.
  wrestling: "Wrestling news & results (WWE & AEW)",
  // Live game moments (2026-10-15, lib/live/gameMomentAlerts.ts): close finishes, overtime, and the
  // big playoff checkpoints (halftime, 7th inning, end of a period, final) for the sports you play.
  // Teams you follow get every moment under "Teams you follow — scores" instead.
  live_game_alerts: "Live game moments — close games, OT & playoff updates",
  imported_scoring: "Imported league scoring",
  imported_lineup: "Imported league lineup changes",
  imported_trade: "Imported league completed trades",
  imported_draft: "Imported league draft activity",
}

/**
 * i18n keys for `NOTIFICATION_CATEGORY_LABELS`, one per id. Display only — render with
 * `tOr(t, NOTIFICATION_CATEGORY_LABEL_KEYS[id], NOTIFICATION_CATEGORY_LABELS[id])`. The English
 * labels above stay the fallback and are what non-React code (and tests) read.
 */
export const NOTIFICATION_CATEGORY_LABEL_KEYS = Object.fromEntries(
  Object.keys(NOTIFICATION_CATEGORY_LABELS).map((id) => [id, `settings.notifications.category.${id}`]),
) as Record<NotificationCategoryId, string>

/**
 * Categories that start OFF on every channel. Everything else defaults on (in-app, push, email;
 * SMS is always opt-in). League chat is the chattiest thing in the product — defaulting it on
 * would buzz twelve phones for every "lol" — so a person has to ask for it.
 *
 * ⚠ BULK SWITCHES SKIP THESE. "All push on" means "the alerts I get, on my phone", not "and also
 * subscribe me to every league chat message" — see NotificationsSettingsSection.
 */
export const OPT_IN_NOTIFICATION_CATEGORY_IDS: readonly NotificationCategoryId[] = ["league_chat", "wrestling"]

/**
 * Categories whose EMAIL channel starts off (in-app and push stay on). A live game moment is stale
 * by the time an inbox is read — "close game, 2:00 left" an hour later is noise, and a busy NBA
 * night is a dozen of them. The person can still switch email on.
 *
 * 🛑 EMAIL IS THE CHANNEL THAT REACHES PEOPLE (2026-11-15). Measured 2026-10-25: 2–3 of ~45 notified
 * users could take a push, so an alert with email off reaches the bell and nothing else. Two came OFF
 * this list because they are rare, personal and acted on:
 *   - `lineup_alerts` — "your starter is out", sent only when a starter of YOURS is ruled out;
 *   - `trade_proposals` — a leaguemate's offer waiting on you.
 * `lineup_reminders` stays here: it also carries the daily NBA/NHL waiver tip and the best-ball depth
 * check, which would be an email a day. Its weekly lineup check — once a week, only when there is a
 * fix to make — emails by default on its own (lib/notifications/channelPolicy.ts `emailsByDefaultForEvent`).
 * A row the user saved with an explicit `email` value keeps it; this only changes the DEFAULT.
 */
export const EMAIL_DEFAULT_OFF_CATEGORY_IDS: readonly NotificationCategoryId[] = [
  "live_game_alerts", "followed_team_scores", "followed_players", "followed_teams",
  "breaking_news", "wrestling", "performance_alerts", "lineup_reminders",
  "ai_alerts", "autocoach", "league_drama", "waiver_processing",
]

/**
 * Categories whose SMS channel defaults ON once the user has agreed to texts (owner's call,
 * 2026-10-03: "texts on by default after consent"). Without a live consent record SMS stays off
 * everywhere — texting without agreement is the line the A2P campaign and the TCPA draw.
 *
 * Deliberately the TIME-SENSITIVE alerts only: a text is a phone buzz and a Twilio charge, and the
 * chatty categories (mentions, DMs, league chat, drama, AI tips, milestones) are what make people
 * reply STOP. The daily cap (smsDailyCap, 15/user) is a backstop, not the design.
 *
 * A row the user saved with an explicit `sms` value keeps it; this only changes the DEFAULT.
 */
export const SMS_DEFAULT_ON_AFTER_CONSENT_CATEGORY_IDS: readonly NotificationCategoryId[] = [
  "lineup_alerts",
  "injury_alerts",
  "followed_players",
  "trade_proposals",
  "trade_accept_reject",
  "waiver_processing",
  "draft_alerts",
  "commissioner_alerts",
  "matchup_results",
  "system_account",
]
