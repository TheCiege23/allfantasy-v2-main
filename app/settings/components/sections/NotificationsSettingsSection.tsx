"use client"

import { readerLocale } from "@/lib/i18n/appLocale"
import { useState, useEffect } from "react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import ChimmyAlertPreferencesPanel from "@/components/chimmy-surfaces/ChimmyAlertPreferencesPanel"
import {
  resolveNotificationPreferences,
  getNotificationPreferencesFingerprint,
  getDeliveryMethodAvailability,
  updateNotificationPreferences,
  sendTestNotification,
  describeTestNotificationResult,
  NOTIFICATION_CATEGORY_IDS,
  IMPORTED_NOTIFICATION_CATEGORY_IDS,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_CATEGORY_LABEL_KEYS,
  OPT_IN_NOTIFICATION_CATEGORY_IDS,
  getDefaultCategoryPreferences,
  type NotificationPreferences,
  type NotificationCategoryId,
} from "@/lib/notification-settings"
import { isPushAndInAppOnly, resolvePushDevices } from "@/lib/notification-settings/NotificationPreferenceResolver"
import { tOr } from "@/lib/i18n/tInterpolate"
import { buildResetNotificationPreferences } from "@/lib/notification-settings/resetNotificationPreferences"
import { NotificationCategoryRenderer } from "@/components/notification-settings/NotificationCategoryRenderer"
import { LeagueNotificationOverridesCard } from "@/components/notification-settings/LeagueNotificationOverridesCard"
import type { SettingsProfile } from "./settings-types"
import { notificationsScreenMessages, testResultSentence } from "./notificationsScreenMessages"
import { useUnsavedGuard } from "../unsavedGuard"
import { EnableWebPushCard } from "@/components/notifications/EnableWebPushCard"
import { IosAppPushCard } from "@/components/notifications/IosAppPushCard"
import { hasSmsConsent } from "@/lib/sms/smsConsent"
import TeamFollowsSettingsCard from "@/components/settings/TeamFollowsSettingsCard"
import {
  LIVE_ALERT_LEVELS,
  LIVE_ALERT_LEVEL_LABEL_KEYS,
  readLiveAlertLevel,
} from "@/lib/notification-settings/liveAlertLevel"
import {
  PLAYER_NEWS_LEVELS,
  PLAYER_NEWS_LEVEL_LABEL_KEYS,
  readPlayerNewsLevel,
} from "@/lib/notification-settings/playerNewsLevel"

const CHIMMY_SHORTCUTS_DISABLED_KEY = "af_chimmy_shortcuts_disabled"

/**
 * Every rendered control must govern an event some code actually fires.
 * `lineup_reminders` was hidden here until a sender existed; since 2026-09-24
 * Chimmy's lineup check (lib/chimmy-alerts/lineupCheck.ts, run from the alert
 * sweep before each week's main slate) sends under it, so its toggle is back.
 * Keep the set: the next category added before its sender goes here.
 *
 * `league_chat` was hidden here for a day (2026-09-25) until `/api/league/chat` — the route the comms
 * drawer posts league chat through — called `queueLeagueChatNotifications` as the shared thread
 * route already did. Both senders are wired now, so its switch governs every league message.
 */
const HIDDEN_CATEGORY_IDS: ReadonlySet<NotificationCategoryId> = new Set<NotificationCategoryId>()
const VISIBLE_CATEGORY_IDS = NOTIFICATION_CATEGORY_IDS.filter((id) => !HIDDEN_CATEGORY_IDS.has(id))
/*
 * The "all email" / "all push" switches cover the alerts a person already gets. An opt-in category
 * (league chat) is not one of those: "all push on" must not quietly subscribe someone to every
 * league chat message on their phone.
 */
const BULK_CATEGORY_IDS = VISIBLE_CATEGORY_IDS.filter((id) => !OPT_IN_NOTIFICATION_CATEGORY_IDS.includes(id))

const BULK_EMAIL_CATEGORY_IDS = BULK_CATEGORY_IDS.filter((id) => !isPushAndInAppOnly(id))

/** The categories in the "By category" list — the imported-league ones have their own row below. */
const NATIVE_CATEGORY_IDS = VISIBLE_CATEGORY_IDS.filter((id) => !id.startsWith("imported_"))

/* A closed card whose summary is a 44px row (2026-11-25, the simplify pass). */
const FOLD_CARD = "group rounded-xl border border-[var(--border)] bg-[var(--panel2)]"
const FOLD_SUMMARY =
  "flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 [&::-webkit-details-marker]:hidden"
const FOLD_BODY = "space-y-3 px-4 pb-4"
const FOLD_CHEVRON = "text-xs text-[var(--muted)] transition-transform group-open:rotate-180"

export function NotificationsSettingsSection({
  profile,
  onRefetch,
}: {
  profile: SettingsProfile
  onRefetch: () => void
}) {
  const { t, tInterpolate } = useLanguage()
  const m = useMessages(notificationsScreenMessages)
  /* Display labels only — ids stay the stored/sent values. English is the fallback. */
  const categoryLabels = Object.fromEntries(
    NOTIFICATION_CATEGORY_IDS.map((id) => [
      id,
      tOr(t, NOTIFICATION_CATEGORY_LABEL_KEYS[id], NOTIFICATION_CATEGORY_LABELS[id]),
    ]),
  ) as Record<NotificationCategoryId, string>
  const resolved = resolveNotificationPreferences(profile?.notificationPreferences as NotificationPreferences | null)
  const [prefs, setPrefs] = useState<NotificationPreferences>(resolved)
  const [expandedCategory, setExpandedCategory] = useState<NotificationCategoryId | null>("matchup_results")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  // Every switch here is a draft until Save: another tab, the hub, Home or a reload asks first.
  useUnsavedGuard(dirty)
  const [savedFlash, setSavedFlash] = useState(false)
  const [resumingEmail, setResumingEmail] = useState(false)
  const [resumeEmailError, setResumeEmailError] = useState<string | null>(null)
  /*
   * An Unsubscribe click (from any notification email) withholds alert emails at the dispatcher, so
   * the email switches below would otherwise read ON while nothing arrives. Say so, with the way back.
   */
  const emailSub = profile?.emailSubscription
  const unsubscribedAt = emailSub && emailSub !== "unknown" ? emailSub.unsubscribedAt : null
  const resumeEmails = async () => {
    if (resumingEmail) return
    setResumingEmail(true)
    setResumeEmailError(null)
    try {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailResubscribe: true }),
      })
      if (!res.ok) throw new Error(String(res.status))
      onRefetch()
    } catch {
      setResumeEmailError(t("settings.notifications.resumeEmailError"))
    } finally {
      setResumingEmail(false)
    }
  }
  const [remoteUpdatePending, setRemoteUpdatePending] = useState(false)
  const [testCategory, setTestCategory] = useState<NotificationCategoryId>("matchup_results")
  const [testing, setTesting] = useState(false)
  const [testResultMessage, setTestResultMessage] = useState<string | null>(null)
  const [testResultTone, setTestResultTone] = useState<"success" | "info" | "error" | null>(null)
  const [chimmyShortcutsEnabled, setChimmyShortcutsEnabled] = useState(true)
  const [lastLoadedFingerprint, setLastLoadedFingerprint] = useState(
    getNotificationPreferencesFingerprint(profile?.notificationPreferences as NotificationPreferences | null)
  )

  useEffect(() => {
    try {
      const disabled = window.localStorage.getItem(CHIMMY_SHORTCUTS_DISABLED_KEY) === "1"
      setChimmyShortcutsEnabled(!disabled)
    } catch {
      setChimmyShortcutsEnabled(true)
    }
  }, [])

  /*
   * SMS is offered only where it can actually be sent: a verified phone AND a live opt-in for it
   * (lib/sms/smsConsent). A verified phone with no opt-in would show switches that send nothing.
   */
  const smsConsented = hasSmsConsent(profile?.notificationPreferences, profile?.phone)
  const deliveryAvailability = getDeliveryMethodAvailability({
    hasEmail: !!profile?.email,
    phoneVerified: !!profile?.phoneVerifiedAt,
    smsConsented,
  })

  useEffect(() => {
    const nextPrefs = resolveNotificationPreferences(profile?.notificationPreferences as NotificationPreferences | null)
    const nextFingerprint = getNotificationPreferencesFingerprint(
      profile?.notificationPreferences as NotificationPreferences | null
    )
    if (dirty) {
      if (nextFingerprint !== lastLoadedFingerprint) {
        setRemoteUpdatePending(true)
      }
      return
    }
    setPrefs(nextPrefs)
    setLastLoadedFingerprint(nextFingerprint)
    setRemoteUpdatePending(false)
  }, [profile?.notificationPreferences, dirty, lastLoadedFingerprint])

  /*
   * An opt-in category starts with every channel off, so its main switch alone used to turn on a
   * category that delivered nowhere. Switching one on with no channel picked turns on the bell and
   * the phone; email and text stay off. A category with a channel already picked keeps it.
   */
  const enablePatch = (categoryId: NotificationCategoryId, enabled: boolean) => {
    if (!enabled || !OPT_IN_NOTIFICATION_CATEGORY_IDS.includes(categoryId)) return { enabled }
    const current = prefs.categories?.[categoryId] ?? getDefaultCategoryPreferences(categoryId)
    const anyChannel = current.inApp || current.push || current.email || current.sms
    return anyChannel ? { enabled } : { enabled, inApp: true, push: true }
  }

  const updateCategory = (categoryId: NotificationCategoryId, patch: Partial<NonNullable<NotificationPreferences["categories"]>[NotificationCategoryId]>) => {
    setDirty(true)
    setSaveError(null)
    setTestResultMessage(null)
    setTestResultTone(null)
    setPrefs((prev) => ({
      ...prev,
      categories: {
        ...prev.categories,
        [categoryId]: { ...(prev.categories?.[categoryId] ?? getDefaultCategoryPreferences(categoryId)), ...patch },
      },
    }))
  }

  const setAllEmailChannels = (email: boolean) => {
    setDirty(true)
    setSaveError(null)
    setTestResultMessage(null)
    setTestResultTone(null)
    setPrefs((prev) => {
      const categories = { ...prev.categories }
      for (const id of BULK_EMAIL_CATEGORY_IDS) {
        categories[id] = { ...(categories[id] ?? getDefaultCategoryPreferences(id)), email }
      }
      return { ...prev, categories }
    })
  }

  /*
   * "All push" writes the push switch. Until 2026-09-14 push had no switch of its own and
   * followed in-app, so this toggled `inApp` — which emptied the bell as a side effect.
   */
  const setAllPushChannels = (push: boolean) => {
    setDirty(true)
    setSaveError(null)
    setTestResultMessage(null)
    setTestResultTone(null)
    setPrefs((prev) => {
      const categories = { ...prev.categories }
      for (const id of BULK_CATEGORY_IDS) {
        categories[id] = { ...(categories[id] ?? getDefaultCategoryPreferences(id)), push }
      }
      return { ...prev, categories }
    })
  }

  /*
   * How many categories each shortcut covers, and how many are on. The switches used to be the
   * whole answer — on only when EVERY category matched — so the usual mix (most on, a few off)
   * read as "off" beside a list that said 25 of 27 were on.
   */
  const emailOnCount = BULK_EMAIL_CATEGORY_IDS.filter((id) => prefs.categories?.[id]?.email === true).length
  const pushOnCount = BULK_CATEGORY_IDS.filter((id) => {
    const c = prefs.categories?.[id]
    return (c?.push ?? c?.inApp) === true
  }).length
  const allEmailOn = emailOnCount === BULK_EMAIL_CATEGORY_IDS.length
  const allPushOn = pushOnCount === BULK_CATEGORY_IDS.length

  // The "saved" confirmation clears itself, and the moment anything changes again.
  useEffect(() => {
    if (!savedFlash) return
    if (dirty) {
      setSavedFlash(false)
      return
    }
    const id = window.setTimeout(() => setSavedFlash(false), 4000)
    return () => window.clearTimeout(id)
  }, [savedFlash, dirty])

  const handleSave = async () => {
    // A zero-width quiet-hours window is "off" server-side; refuse to save one that looks on.
    if (prefs.quietHours?.enabled && (prefs.quietHours.startHour ?? 22) === (prefs.quietHours.endHour ?? 7)) {
      setSaveError(t("settings.notifications.quietHoursSameHourError"))
      return
    }
    setSaving(true)
    setSaveError(null)
    setSavedFlash(false)
    const result = await updateNotificationPreferences(prefs).catch(() => ({ ok: false, error: t("settings.notifications.saveFailed") }))
    setSaving(false)
    if (result.ok) {
      setSavedFlash(true)
      setDirty(false)
      setRemoteUpdatePending(false)
      setLastLoadedFingerprint(getNotificationPreferencesFingerprint(prefs))
      onRefetch()
    } else setSaveError(result.error ?? t("settings.notifications.saveFailed"))
  }

  const handleReset = () => {
    // Not bare defaults — the server merge would keep quiet hours and league mutes. See the helper.
    setPrefs(buildResetNotificationPreferences(prefs))
    setDirty(true)
    setSaveError(null)
    setRemoteUpdatePending(false)
    setTestResultMessage(null)
    setTestResultTone(null)
  }

  const handleReloadSaved = () => {
    const saved = resolveNotificationPreferences(profile?.notificationPreferences as NotificationPreferences | null)
    setPrefs(saved)
    setDirty(false)
    setRemoteUpdatePending(false)
    setSaveError(null)
    setTestResultMessage(null)
    setTestResultTone(null)
  }

  const handleSendTestNotification = async () => {
    /*
     * The route decides from the SAVED settings; this asks for the channels the draft shows. With
     * unsaved edits the two disagree and the answer made no sense ("email is off" beside a switch
     * that is on), so the button waits for a save — see `testSaveFirst` beside it.
     */
    if (dirty) return
    const selectedCategoryPrefs = prefs.categories?.[testCategory] ?? {
      enabled: true,
      inApp: true,
      email: true,
      sms: false,
    }

    setTesting(true)
    setTestResultMessage(null)
    setTestResultTone(null)
    const result = await sendTestNotification({
      category: testCategory,
      channels: {
        inApp: selectedCategoryPrefs.inApp,
        email: selectedCategoryPrefs.email,
        sms: selectedCategoryPrefs.sms,
      },
    })
    setTesting(false)

    if (!result.ok && result.rateLimited) {
      setTestResultTone("error")
      setTestResultMessage(m.testRateLimited)
      return
    }
    if (!result.ok && (result.blockedReasons?.length ?? 0) === 0) {
      // `result.error` is a transport code ("SEND_TEST_FAILED", "PROFILE_NOT_FOUND"): not for the screen.
      setTestResultTone("error")
      setTestResultMessage(m.testFailed)
      return
    }

    /*
     * 🛑 A PARTIAL SEND USED TO READ AS A CLEAN SUCCESS. `ok` is true when ANY channel went, and
     * this branch rendered only the channels that did — so email + SMS with an unverified phone
     * said "Test sent via email." and never mentioned SMS. The route had already reported it in
     * `blockedReasons`; nothing on the success path read them. See `describeTestNotificationResult`,
     * which owns the wording and is tested directly — this component has no render harness.
     */
    const outcome = describeTestNotificationResult({
      sent: result.sent,
      blockedReasons: result.blockedReasons,
    })
    setTestResultTone(outcome.tone)
    /*
     * In the reader's words. `outcome.message` prints the route's machine values ("Test sent via
     * inApp. Not sent on: sms_unavailable."), and that is what used to go on screen.
     */
    setTestResultMessage(testResultSentence(m, outcome))
  }

  const handleChimmyShortcutToggle = (enabled: boolean) => {
    setChimmyShortcutsEnabled(enabled)
    try {
      if (enabled) {
        window.localStorage.removeItem(CHIMMY_SHORTCUTS_DISABLED_KEY)
      } else {
        window.localStorage.setItem(CHIMMY_SHORTCUTS_DISABLED_KEY, "1")
      }
      // Same-tab localStorage writes do not emit a "storage" event.
      window.dispatchEvent(new Event("af:chimmy-shortcuts-changed"))
    } catch {
      // Ignore storage failures; shell defaults to enabled behavior.
    }
  }

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[var(--text)]">
          {t("settings.notifications.title")}
        </h2>
        {/*
          No intro sentence (2026-11-25, the simplify pass): it listed the alert kinds the cards
          below already name, one by one.
        */}
      </div>

      <div
        className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
        data-testid="notifications-global-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-[var(--text)]">
            {t("settings.notifications.globalLabel")}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-[var(--muted)]">
              {prefs.globalEnabled !== false ? t("settings.notifications.on") : t("settings.notifications.off")}
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.globalEnabled !== false}
              onChange={(e) => {
                setDirty(true)
                setSaveError(null)
                setTestResultMessage(null)
                setTestResultTone(null)
                setPrefs((p) => ({ ...p, globalEnabled: e.target.checked }))
              }}
              className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
              data-testid="notifications-global-toggle"
            />
          </label>
        </div>
        <p className="text-xs text-[var(--muted)]">{t("settings.notifications.globalHint")}</p>
      </div>
      {/* Off at the top, every switch below still looks live. Say what "off" means for them. */}
      {prefs.globalEnabled === false ? (
        <p className="nsx-banner" data-tone="info" role="status" data-testid="notifications-paused">
          <span>{m.paused}</span>
        </p>
      ) : null}

      <section className="nsx-group" aria-labelledby="notifications-group-what" data-testid="notifications-group-what">
        <h3 id="notifications-group-what" className="nsx-eyebrow">{m.groupWhat}</h3>
        {/*
          LIVE GAME ALERT LEVEL (owner's call, 2026-10-22). One choice that sets how much a person
          hears during games, with each level's meaning spelled out under its name. The senders read
          the same table (lib/notification-settings/liveAlertLevel.ts), so what this card says is what
          the app does.
        */}
        <div
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
          data-testid="notifications-live-level-card"
        >
          <div>
            <p className="text-sm font-medium text-[var(--text)]">{t("settings.notifications.liveLevel.title")}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{t("settings.notifications.liveLevel.hint")}</p>
          </div>
          <div role="radiogroup" aria-label={t("settings.notifications.liveLevel.title")} className="space-y-2">
            {LIVE_ALERT_LEVELS.map((level) => {
              const selected = readLiveAlertLevel(prefs) === level
              return (
                <label
                  key={level}
                  className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
                    selected ? "border-[var(--accent-cyan)] bg-[var(--panel)]" : "border-[var(--border)]"
                  }`}
                  data-testid={`notifications-live-level-${level}`}
                >
                  <input
                    type="radio"
                    name="live-alert-level"
                    value={level}
                    checked={selected}
                    onChange={() => {
                      setDirty(true)
                      setSaveError(null)
                      setPrefs((p) => ({ ...p, liveAlertLevel: level }))
                    }}
                    className="mt-1 h-4 w-4 accent-[var(--accent-cyan)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--text)]">
                      {t(LIVE_ALERT_LEVEL_LABEL_KEYS[level].name)}
                    </span>
                    {/* Only the chosen level spells itself out; the others are one line each. */}
                    {selected ? (
                      <span className="mt-0.5 block text-xs text-[var(--muted)]" data-testid="notifications-level-definition">
                        {t(LIVE_ALERT_LEVEL_LABEL_KEYS[level].definition)}
                      </span>
                    ) : null}
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        {/*
          PLAYER NEWS LEVEL (owner's call, 2026-10-22, after 59 player-news emails in one day). Same
          pattern as the live level above: each choice's meaning is on screen, and every player-news
          sender routes through lib/notification-settings/playerNewsLevel.ts.
        */}
        <div
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
          data-testid="notifications-player-news-card"
        >
          <div>
            <p className="text-sm font-medium text-[var(--text)]">{t("settings.notifications.playerNews.title")}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{t("settings.notifications.playerNews.hint")}</p>
          </div>
          <div role="radiogroup" aria-label={t("settings.notifications.playerNews.title")} className="space-y-2">
            {PLAYER_NEWS_LEVELS.filter((level) => level !== 'starters').map((level) => {
              const selected = level === 'roster' ? readPlayerNewsLevel(prefs) !== 'off' : readPlayerNewsLevel(prefs) === 'off'
              return (
                <label
                  key={level}
                  className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
                    selected ? "border-[var(--accent-cyan)] bg-[var(--panel)]" : "border-[var(--border)]"
                  }`}
                  data-testid={`notifications-player-news-${level}`}
                >
                  <input
                    type="radio"
                    name="player-news-level"
                    value={level}
                    checked={selected}
                    onChange={() => {
                      setDirty(true)
                      setSaveError(null)
                      setPrefs((p) => ({ ...p, playerNewsLevel: level }))
                    }}
                    className="mt-1 h-4 w-4 accent-[var(--accent-cyan)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[var(--text)]">
                      {t(PLAYER_NEWS_LEVEL_LABEL_KEYS[level].name)}
                    </span>
                    {selected ? (
                      <span className="mt-0.5 block text-xs text-[var(--muted)]" data-testid="notifications-level-definition">
                        {t(PLAYER_NEWS_LEVEL_LABEL_KEYS[level].definition)}
                      </span>
                    ) : null}
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        <div className="space-y-2">
          {/* Teams you follow — the permanent home for the one-time My Team prompt's choices. Its alerts
              use the "Teams you follow" category in the list right below. */}
          <TeamFollowsSettingsCard />
        </div>
      </section>

      <section className="nsx-group" aria-labelledby="notifications-group-where" data-testid="notifications-group-where">
        <h3 id="notifications-group-where" className="nsx-eyebrow">{m.groupWhenWhere}</h3>
        {/*
          QUIET HOURS (spec item 16). Sits directly under the global switch because the
          user asked that people be TOLD the option exists — buried three sections down it
          may as well not.

          ⚠ THE COPY STATES WHAT IT DOES *NOT* SILENCE, DELIBERATELY. Quiet hours suppress
          push and SMS only; the in-app row is still written, because it is a log and
          because the unread badge counts stored rows. A user who believed this silenced
          everything would read a quiet night as the app having failed.

          Evaluated server-side in the user's timezone by lib/notifications/quietHours.ts.
          The zone comes from the account profile rather than a field here: a separate
          timezone control is how the previous implementation ended up storing one nobody
          read.
        */}
        <div
          className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
          data-testid="notifications-quiet-hours-card"
        >
          <label className="flex flex-wrap items-center justify-between gap-2">
            <span className="nsx-card-title text-sm font-medium text-[var(--text)]">{t("settings.notifications.quietHours")}</span>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.quietHours?.enabled === true}
              onChange={(e) => {
                setDirty(true)
                setSaveError(null)
                setPrefs((p) => ({
                  ...p,
                  quietHours: {
                    startHour: p.quietHours?.startHour ?? 22,
                    endHour: p.quietHours?.endHour ?? 7,
                    allowCritical: p.quietHours?.allowCritical ?? false,
                    ...p.quietHours,
                    enabled: e.target.checked,
                  },
                }))
              }}
              className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
              data-testid="quiet-hours-toggle"
            />
          </label>
          <p className="text-xs text-[var(--muted)]">
            {t("settings.notifications.quietHoursHint")}
          </p>
          {prefs.quietHours?.enabled ? (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {(["startHour", "endHour"] as const).map((field) => (
                <label key={field} className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  {field === "startHour"
                    ? t("settings.notifications.quietHoursFrom")
                    : t("settings.notifications.quietHoursUntil")}
                  <select
                    value={prefs.quietHours?.[field] ?? (field === "startHour" ? 22 : 7)}
                    onChange={(e) => {
                      setDirty(true)
                      setPrefs((p) => ({
                        ...p,
                        quietHours: {
                          startHour: p.quietHours?.startHour ?? 22,
                          endHour: p.quietHours?.endHour ?? 7,
                          ...p.quietHours,
                          enabled: true,
                          [field]: Number(e.target.value),
                        },
                      }))
                    }}
                    className="rounded-md border border-[var(--border)] bg-[var(--panel)] px-2 py-1 text-xs text-[var(--text)]"
                    data-testid={`quiet-hours-${field}`}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, "0")}:00
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={prefs.quietHours?.allowCritical === true}
                  onChange={(e) => {
                    setDirty(true)
                    setPrefs((p) => ({
                      ...p,
                      quietHours: {
                        startHour: p.quietHours?.startHour ?? 22,
                        endHour: p.quietHours?.endHour ?? 7,
                        ...p.quietHours,
                        enabled: true,
                        allowCritical: e.target.checked,
                      },
                    }))
                  }}
                  className="h-3.5 w-3.5 rounded accent-[var(--accent-cyan)]"
                />
                {t("settings.notifications.quietHoursAllowUrgent")}
              </label>
            </div>
          ) : null}
          {prefs.quietHours?.enabled ? (
            <>
              {/*
                ⚠ SAME HOUR = OFF. quietHours.ts treats a zero-width window as disabled (the other
                reading, "always on", would silence everything), so From == Until saved cleanly and
                then never ran. Say so here, and handleSave refuses it.
              */}
              {(prefs.quietHours.startHour ?? 22) === (prefs.quietHours.endHour ?? 7) ? (
                <p role="alert" className="text-xs text-[#fb7185]" data-testid="quiet-hours-same-hour">
                  {t("settings.notifications.quietHoursSameHour")}
                </p>
              ) : null}
              {/* The window runs in the profile timezone; with none set the server falls back to its own clock. */}
              <p className="text-xs text-[var(--muted)]" data-testid="quiet-hours-zone">
                {profile?.timezone
                  ? tInterpolate("settings.notifications.quietHoursZone", { zone: profile.timezone.replace(/_/g, " ") })
                  : t("settings.notifications.quietHoursNoZone")}
              </p>
            </>
          ) : null}
        </div>

        {/*
          Per-DEVICE browser push, distinct from the category toggles below.
          Those are account preferences; this is a subscription held by this
          browser, and it is what the injured-starter sweep actually delivers
          through. Without it that sweep has nobody to notify.
        */}
        <div
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
          data-testid="notifications-webpush-card"
        >
          <div>
            <p className="text-sm font-medium text-[var(--text)]">{m.pushTitle}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{m.pushDevicesHint}</p>
          </div>
          {/*
            The account's two device-class switches. They were English-only strings with no hint, in a
            card titled "Browser push" — though the first one governs the iPhone app too.
          */}
          {(["mobile", "desktop"] as const).map((device) => (
            <label key={device} className="flex min-h-[44px] flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-[var(--text)]">{device === "mobile" ? m.pushMobile : m.pushDesktop}</span>
              <input
                type="checkbox"
                role="switch"
                checked={resolvePushDevices(prefs)[device]}
                onChange={(event) => {
                  const enabled = event.target.checked
                  setDirty(true)
                  setSaveError(null)
                  setPrefs((current) => ({ ...current, pushDevices: { ...resolvePushDevices(current), [device]: enabled } }))
                }}
                className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
                data-testid={`notifications-push-device-${device}`}
              />
            </label>
          ))}
          <EnableWebPushCard />
          <IosAppPushCard />
          <p className="text-xs text-[var(--muted)]">{t("settings.notifications.pushHint")}</p>
        </div>

        {/*
          The two shortcuts over "By category". Each says how many categories it is on for: a switch
          alone is on only when EVERY category matches, so the usual mix read as "off". (The second was
          also labelled "Push / in-app", and has written only the push switch since 2026-09-14.)
        */}
        <div
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--panel2)] p-4"
          data-testid="notifications-all-categories-card"
        >
          <div>
            <p className="text-sm font-medium text-[var(--text)]">{m.allTitle}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{m.allDesc}</p>
          </div>
          <label className="flex min-h-[44px] flex-wrap items-center justify-between gap-3 text-sm">
            <span className="min-w-0">
              <span className="block text-[var(--text)]">{m.allEmail}</span>
              <span className="block text-xs text-[var(--muted)]" data-testid="notifications-all-email-state">
                {m.allCount(emailOnCount, BULK_EMAIL_CATEGORY_IDS.length)}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={allEmailOn}
              onChange={(e) => setAllEmailChannels(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
              data-testid="notifications-all-email"
            />
          </label>
          <label className="flex min-h-[44px] flex-wrap items-center justify-between gap-3 text-sm">
            <span className="min-w-0">
              <span className="block text-[var(--text)]">{m.allPush}</span>
              <span className="block text-xs text-[var(--muted)]" data-testid="notifications-all-push-state">
                {m.allCount(pushOnCount, BULK_CATEGORY_IDS.length)}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={allPushOn}
              onChange={(e) => setAllPushChannels(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
              data-testid="notifications-all-push"
            />
          </label>
          {unsubscribedAt ? (
            <div
              role="status"
              className="space-y-2 rounded-lg border p-3 text-xs"
              style={{ borderColor: "color-mix(in srgb, #fbbf24 45%, var(--border))", color: "var(--text)" }}
              data-testid="settings-email-unsubscribed"
            >
              <p>
                {tInterpolate("settings.notifications.emailUnsubscribed", {
                  date: new Date(unsubscribedAt).toLocaleDateString(readerLocale()),
                })}
              </p>
              <button
                type="button"
                onClick={() => void resumeEmails()}
                disabled={resumingEmail}
                aria-busy={resumingEmail}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}
                data-testid="settings-email-resume"
              >
                {resumingEmail ? t("settings.actions.saving") : t("settings.notifications.resumeEmail")}
              </button>
              {resumeEmailError ? (
                <p role="alert" style={{ color: "var(--accent-red-strong)" }}>
                  {resumeEmailError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {/*
          PER-LEAGUE OVERRIDES (spec item 15). Sits under quiet hours because it is the same
          kind of control — a narrowing of the global answer — and because the ask was
          explicitly "global by default, but let users pick by league".

          ⚠ Placed HERE rather than in league settings, which is what the request suggested.
          The league Settings tab is commissioner-only on the NFL redraft path
          (LeagueShell.tsx pushes it `if (isCommissioner)` and then filters it out of the tab
          row because it is modal-driven), so a personal preference parked there would be
          unreachable for most of a league. See the card's own header for the full reasoning.
        */}
        <LeagueNotificationOverridesCard
          prefs={prefs}
          categoryIds={VISIBLE_CATEGORY_IDS}
          categoryLabels={categoryLabels}
          onChange={(next) => {
            setDirty(true)
            setSaveError(null)
            setPrefs(next)
          }}
        />
      </section>

      <section className="nsx-group" aria-labelledby="notifications-group-fine" data-testid="notifications-group-fine">
        <h3 id="notifications-group-fine" className="nsx-eyebrow">{m.groupFine}</h3>
        {/*
          The ~27 per-category switches are a closed row (2026-11-25, the simplify pass): about 1,500px
          open on a phone, under the level choices above that already set what most people want. The
          summary says how many are on, so nothing is hidden about the state.
        */}
        <details className={FOLD_CARD} data-testid="notifications-categories">
          <summary className={FOLD_SUMMARY}>
            <span className="nsx-card-title text-sm font-medium text-[var(--text)]">{t("settings.notifications.byCategory")}</span>
            <span className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <span data-testid="notifications-categories-count">
                {tInterpolate("settings.notifications.categoriesOnCount", {
                  on: NATIVE_CATEGORY_IDS.filter((id) => (prefs.categories?.[id] ?? getDefaultCategoryPreferences(id)).enabled).length,
                  total: NATIVE_CATEGORY_IDS.length,
                })}
              </span>
              <span aria-hidden="true" className={FOLD_CHEVRON}>▾</span>
            </span>
          </summary>
          <div className={FOLD_BODY}>
          {profile?.phoneVerifiedAt && !smsConsented ? (
            <p className="text-xs text-[var(--muted2)]" data-testid="sms-needs-consent">
              {t("settings.notifications.smsNeedsConsent")}
            </p>
          ) : null}
          {/* No phone yet: point at the one consent flow (Security), which also turns the time-
             sensitive alerts on for text the moment the user agrees. */}
          {!profile?.phoneVerifiedAt ? (
            <p className="text-xs text-[var(--muted2)]" data-testid="sms-add-phone">
              {t("settings.notifications.smsAddPhone")}{" "}
              <a href="/settings?tab=security" className="underline">
                {t("settings.notifications.smsAddPhoneLink")}
              </a>
            </p>
          ) : null}
          <ul className="space-y-2">
            {NATIVE_CATEGORY_IDS.map((categoryId) => (
              <li key={categoryId}>
                <NotificationCategoryRenderer
                  categoryId={categoryId}
                  prefs={prefs.categories?.[categoryId] ?? getDefaultCategoryPreferences(categoryId)}
                  deliveryAvailability={deliveryAvailability}
                  expanded={expandedCategory === categoryId}
                  onToggleExpand={() => setExpandedCategory((c) => (c === categoryId ? null : categoryId))}
                  onToggleEnabled={(enabled) => updateCategory(categoryId, enablePatch(categoryId, enabled))}
                  onToggleChannel={(channel, value) => updateCategory(categoryId, { [channel]: value })}
                />
              </li>
            ))}
          </ul>
          </div>
        </details>

        <section aria-labelledby="imported-league-alerts-title" data-testid="imported-league-alerts">
          <details className={FOLD_CARD}>
          <summary className={FOLD_SUMMARY}>
            <h3 id="imported-league-alerts-title" className="nsx-card-title text-sm font-medium text-[var(--text)]">{t("settings.notifications.importedTitle")}</h3>
            <span className="flex items-center gap-2 text-xs text-[var(--muted)]">
              {tInterpolate("settings.notifications.categoriesOnCount", {
                on: IMPORTED_NOTIFICATION_CATEGORY_IDS.filter((id) => prefs.categories?.[id]?.enabled === true).length,
                total: IMPORTED_NOTIFICATION_CATEGORY_IDS.length,
              })}
              <span aria-hidden="true" className={FOLD_CHEVRON}>▾</span>
            </span>
          </summary>
          <div className={FOLD_BODY}>
          <p className="text-xs text-[var(--muted)]">
            {t("settings.notifications.importedHint")}
          </p>
          <ul className="space-y-2">
            {IMPORTED_NOTIFICATION_CATEGORY_IDS.map((categoryId) => (
              <li key={categoryId}>
                <NotificationCategoryRenderer
                  categoryId={categoryId}
                  prefs={prefs.categories?.[categoryId] ?? { enabled: false, inApp: true, push: true, email: false, sms: false }}
                  deliveryAvailability={deliveryAvailability}
                  expanded={expandedCategory === categoryId}
                  onToggleExpand={() => setExpandedCategory((c) => c === categoryId ? null : categoryId)}
                  onToggleEnabled={(enabled) => updateCategory(categoryId, { enabled })}
                  onToggleChannel={(channel, value) => updateCategory(categoryId, { [channel]: value })}
                />
              </li>
            ))}
          </ul>
          </div>
          </details>
        </section>
      </section>

      {remoteUpdatePending && (
        <div className="rounded-xl border border-[var(--accent-cyan)] bg-[color-mix(in_srgb,var(--accent-cyan)_12%,transparent)] px-3 py-2 text-sm text-[var(--text)]">
          {t("settings.notifications.remotePending")}
          <button
            type="button"
            onClick={handleReloadSaved}
            className="ml-2 rounded-lg border border-[var(--border)] px-2 py-1 text-xs font-medium text-[var(--text)]"
          >
            {t("settings.notifications.reloadSaved")}
          </button>
        </div>
      )}

      <section className="nsx-group" aria-labelledby="notifications-group-tools" data-testid="notifications-group-tools">
        <h3 id="notifications-group-tools" className="nsx-eyebrow">{m.groupTools}</h3>
        <details className={FOLD_CARD} data-testid="notifications-test-fold">
          <summary className={FOLD_SUMMARY}>
            <span className="nsx-card-title text-sm font-medium text-[var(--text)]">{t("settings.notifications.testTitle")}</span>
            <span aria-hidden="true" className={FOLD_CHEVRON}>▾</span>
          </summary>
          <div className={FOLD_BODY}>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("settings.notifications.testCategoryAria")}
              value={testCategory}
              onChange={(e) => setTestCategory(e.target.value as NotificationCategoryId)}
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2 text-sm text-[var(--text)] sm:w-auto"
            >
              {VISIBLE_CATEGORY_IDS.map((id) => (
                <option key={id} value={id}>{categoryLabels[id]}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleSendTestNotification}
              disabled={testing || dirty}
              className="min-h-[44px] rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium text-[var(--text)] disabled:opacity-50"
              data-testid="notifications-send-test"
            >
              {testing ? t("settings.notifications.sendingTest") : t("settings.notifications.sendTest")}
            </button>
          </div>
          {/* Says what it does NOT test (push), and why it is waiting when there are unsaved edits. */}
          <p className="text-xs text-[var(--muted)]">{m.testDesc}</p>
          {dirty ? (
            <p className="text-xs text-[var(--text)]" role="status" data-testid="notifications-test-save-first">
              {m.testSaveFirst}
            </p>
          ) : null}
          {testResultMessage && (
            <p
              role="status"
              data-testid="notifications-test-result"
              className={[
                "text-xs",
                testResultTone === "success"
                  ? "text-emerald-600"
                  : testResultTone === "error"
                    ? "text-[var(--accent-red-strong)]"
                    : "text-[var(--muted2)]",
              ].join(" ")}
            >
              {testResultMessage}
            </p>
          )}
          </div>
        </details>

        <details className={FOLD_CARD} data-testid="notifications-chimmy-fold">
          <summary className={FOLD_SUMMARY}>
            <span className="nsx-card-title text-sm font-medium text-[var(--text)]">{t("settings.notifications.chimmyTitle")}</span>
            <span aria-hidden="true" className={FOLD_CHEVRON}>▾</span>
          </summary>
          <div className={FOLD_BODY}>
            <p className="text-xs text-[var(--muted)]">
              {t("settings.notifications.chimmyHint")}
            </p>
          <ChimmyAlertPreferencesPanel />
          <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-2">
            <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-[var(--text)]">{t("settings.notifications.chimmyShortcuts")}</span>
              <input
                type="checkbox"
                role="switch"
                checked={chimmyShortcutsEnabled}
                onChange={(e) => handleChimmyShortcutToggle(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--accent-cyan)]"
                data-testid="chimmy-shortcuts-toggle"
              />
            </label>
            <p className="mt-1 text-xs text-[var(--muted)]">
              {t("settings.notifications.shortcutsLabel")}{" "}
              <kbd className="rounded border border-[var(--border)] px-1 py-0.5">/</kbd>{" "}
              {t("settings.notifications.shortcutsAnd")}{" "}
              <kbd className="rounded border border-[var(--border)] px-1 py-0.5">Ctrl/Cmd+Shift+K</kbd>
            </p>
          </div>
          </div>
        </details>
      </section>

      {/*
        The save bar. Every switch above is a DRAFT until this saves, and on a phone this tab is
        about four screens tall — so while anything is unsaved the bar sticks to the bottom of the
        screen and says so (nocturne-settings.css `.ns-savebar`), and a save says it worked.
        Before 2026-10-02 the only signal was this button changing colour, at the foot of the page.
      */}
      <div className="ns-savebar" data-pinned={dirty || savedFlash ? "true" : undefined} data-testid="notifications-savebar">
        <p
          className="ns-savebar-msg"
          role="status"
          aria-live="polite"
          data-tone={saveError ? "error" : savedFlash && !dirty ? "saved" : undefined}
        >
          {saveError ??
            (dirty
              ? t("settings.notifications.unsavedChanges")
              : savedFlash
                ? t("settings.notifications.savedFlash")
                : "")}
        </p>
        {dirty ? (
          <button
            type="button"
            onClick={handleReloadSaved}
            disabled={saving}
            className="ns-btn-ghost"
            data-testid="notifications-discard-button"
          >
            {t("settings.notifications.discard")}
          </button>
        ) : null}
        <button
          type="button"
          disabled={saving || !dirty}
          onClick={handleSave}
          data-testid="notifications-save-button"
          className={dirty ? "ns-btn-primary" : "ns-btn-ghost"}
        >
          {saving ? t("settings.actions.saving") : t("settings.notifications.save")}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleReset}
          data-testid="notifications-reset-button"
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--text)]"
        >
          {t("settings.notifications.resetDefaults")}
        </button>
        <a
          href="/alerts/settings"
          data-testid="notifications-sports-alerts-link"
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--text)]"
        >
          {t("settings.notifications.sportsAlertsPage")}
        </a>
        {/* No "Back to profile" (2026-11-25): "All settings" at the top already goes back. */}
      </div>
    </fieldset>
  )
}
