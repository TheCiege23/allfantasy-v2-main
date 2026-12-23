"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { signIn } from "next-auth/react"
import { AppWindow, ChevronDown, KeyRound, RefreshCw, Trophy, X } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { DiscordIcon } from "@/app/components/icons/DiscordIcon"
import { discordAvatarUrl } from "@/lib/discord/avatar"
import {
  getConnectedAccounts,
  disconnectConnectedAccount,
  getProviderConnectAction,
  canDisconnectProvider,
  type SignInProviderId,
  type ProviderStatus,
} from "@/lib/connected-accounts"
import { ConnectedIdentityRenderer } from "@/components/connected-accounts/ConnectedIdentityRenderer"
import { SpotifyGlyph } from "@/components/connected-accounts/ProviderGlyph"
import { EspnCookieConnection } from "@/components/settings/EspnCookieConnection"
import { MflApiKeyConnection } from "@/components/settings/MflApiKeyConnection"
import { ConnectedPlatforms } from "@/components/core-app/import/ConnectedPlatforms"
import type { SettingsProfile } from "./settings-types"
import { useConfirm } from "./ConfirmDialog"
import { connectedScreenMessages } from "./settingsScreensMessages"

/** Window-focus refreshes of providers + profile are at most this frequent. */
const FOCUS_REFRESH_MIN_MS = 30_000

type Tone = "success" | "error" | "info"
type Status = { tone: Tone; text: string }

/*
 * What each OAuth round trip reports when it lands back here. The BOT install statuses
 * (`bot-*`) land on this page too, alongside the account ones.
 */
const DISCORD_STATUS: Record<string, { tone: Tone; key: string }> = {
  connected: { tone: "success", key: "settings.connected.discordStatus.connected" },
  "config-error": { tone: "error", key: "settings.connected.discordStatus.configError" },
  error: { tone: "error", key: "settings.connected.discordStatus.error" },
  "session-expired": { tone: "error", key: "settings.connected.discordStatus.expired" },
  "authorization-expired": { tone: "error", key: "settings.connected.discordStatus.expired" },
  cancelled: { tone: "info", key: "settings.connected.discordStatus.cancelled" },
  "provider-error": { tone: "error", key: "settings.connected.discordStatus.providerError" },
  "save-error": { tone: "error", key: "settings.connected.discordStatus.saveError" },
  "account-required": { tone: "error", key: "settings.connected.discordStatus.accountRequired" },
  "bot-linked": { tone: "success", key: "settings.connected.discordStatus.botLinked" },
  "bot-unverified": { tone: "error", key: "settings.connected.discordStatus.botUnverified" },
  "bot-not-ready": { tone: "error", key: "settings.connected.discordStatus.botNotReady" },
  "bot-error": { tone: "error", key: "settings.connected.discordStatus.botError" },
}
const SPOTIFY_STATUS: Record<string, { tone: Tone; key: string }> = {
  connected: { tone: "success", key: "settings.connected.spotifyStatus.connected" },
  error: { tone: "error", key: "settings.connected.spotifyStatus.error" },
  // Not on the Spotify tester allowlist yet — see lib/spotify/connectAccess.
  "not-available": { tone: "info", key: "settings.connected.spotifyStatus.notAvailable" },
}
/** Result parameters this screen reads once and then removes from the address. */
const RESULT_PARAMS = ["discord", "spotify", "yahoo_connected", "yahoo_error", "yahoo_error_desc"]

function signInProviderLabel(id: SignInProviderId, t: (key: string) => string): string {
  return t(`settings.connected.signInProvider.${id}`)
}

function localizedProviderFallback(providerId: SignInProviderId, t: (key: string) => string): string {
  const key = `settings.connected.fallback.${providerId}`
  const msg = t(key)
  return msg !== key ? msg : t("settings.connected.fallbackGeneric")
}

export function ConnectedAccountsSettingsSection({
  profile,
  onRefetchProfile,
}: {
  profile: SettingsProfile
  onRefetchProfile: () => void
}) {
  const { t, tInterpolate } = useLanguage()
  const m = useMessages(connectedScreenMessages)
  const searchParams = useSearchParams()
  const [providers, setProviders] = useState<ProviderStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [busyProviderId, setBusyProviderId] = useState<SignInProviderId | null>(null)
  const [linkingProvider, setLinkingProvider] = useState<"discord" | null>(null)
  const [disconnecting, setDisconnecting] = useState<"sleeper" | "discord" | "spotify" | null>(null)
  const [askConfirm, confirmDialog] = useConfirm()
  const [status, setStatus] = useState<Status | null>(null)
  const [discordAvatarFailed, setDiscordAvatarFailed] = useState(false)
  /*
   * `onError` alone misses the common case: on a server-rendered page the image can fail BEFORE
   * React attaches the handler, and the event never comes again. So the element is also asked,
   * once it is in the page, whether it already finished with nothing to show.
   */
  const discordAvatarRef = useRef<HTMLImageElement | null>(null)
  useEffect(() => {
    const img = discordAvatarRef.current
    if (img && img.complete && img.naturalWidth === 0) setDiscordAvatarFailed(true)
  }, [profile?.discordUserId, profile?.discordAvatar])
  /** Bumped whenever a fantasy-platform credential may have changed, so the list above the forms re-reads. */
  const [platformsVersion, setPlatformsVersion] = useState(0)
  /*
   * ⚠ BOTH CALLBACKS MUST BE STABLE. EspnConnectPanel calls `onConnectedChange` on EVERY status
   * read, mount included, from a callback that lists it as a dependency — an inline arrow here
   * would re-read, re-render and re-read without end. And it reports the state, not a change, so
   * the list only re-reads when the answer actually differs from the last one.
   */
  const espnConnected = useRef<boolean | null>(null)
  const onEspnConnectedChange = useCallback((connected: boolean) => {
    if (espnConnected.current !== null && espnConnected.current !== connected) setPlatformsVersion((v) => v + 1)
    espnConnected.current = connected
  }, [])
  const onMflChanged = useCallback(() => setPlatformsVersion((v) => v + 1), [])

  const linkedProvidersCount = providers.filter((provider) => provider.linked).length
  const hasPassword = !!profile?.hasPassword

  const loadProviders = async (asRefresh = false) => {
    if (asRefresh) setRefreshing(true)
    else setLoading(true)

    try {
      if (asRefresh) onRefetchProfile()
      const data = await getConnectedAccounts()
      /*
       * A failed read keeps the last good list and says so in the panel. It used to arrive as an
       * empty list, which drew as "this account has nothing to link".
       */
      if (data.ok === false) {
        setLoadFailed(true)
      } else {
        setProviders(data.providers)
        setLoadFailed(false)
      }
    } catch {
      setLoadFailed(true)
    } finally {
      if (asRefresh) setRefreshing(false)
      else setLoading(false)
    }
  }

  useEffect(() => {
    loadProviders()
  }, [])

  /*
   * A connect round trip reports its result in the address (`?discord=connected`, `?yahoo_error=…`).
   * Read it once, show it, and take it back out: left in the address the same banner came back on
   * every refresh and every Back, and tab links carried it to the other Settings tabs.
   */
  useEffect(() => {
    if (!searchParams) return
    const discord = DISCORD_STATUS[searchParams.get("discord") ?? ""]
    const spotify = SPOTIFY_STATUS[searchParams.get("spotify") ?? ""]
    const yahooError = searchParams.get("yahoo_error")
    let next: Status | null = null
    if (discord) next = { tone: discord.tone, text: t(discord.key) }
    else if (spotify) next = { tone: spotify.tone, text: t(spotify.key) }
    else if (searchParams.get("yahoo_connected")) next = { tone: "success", text: m.yahooConnected }
    else if (yahooError === "coming_soon") next = { tone: "info", text: m.yahooUnavailable }
    else if (yahooError) next = { tone: "error", text: m.yahooError }
    if (next) setStatus(next)

    if (typeof window === "undefined" || !RESULT_PARAMS.some((key) => searchParams.has(key))) return
    const url = new URL(window.location.href)
    for (const key of RESULT_PARAMS) url.searchParams.delete(key)
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
  }, [searchParams])

  /*
   * Refresh when the user comes back to the tab (e.g. from an OAuth window), but at most once per
   * 30s and only when the page is actually visible. Unthrottled, every app switch on a phone
   * refetched the whole profile — and each refetch was another chance for a dropped request to
   * blank the page (useSettingsProfile now keeps the last good profile either way).
   */
  const lastFocusRefresh = useRef(0)
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "hidden") return
      const now = Date.now()
      if (now - lastFocusRefresh.current < FOCUS_REFRESH_MIN_MS) return
      lastFocusRefresh.current = now
      setPlatformsVersion((v) => v + 1)
      void loadProviders(true)
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onFocus)
      return () => window.removeEventListener("focus", onFocus)
    }
  }, [])

  const refreshAll = () => {
    setPlatformsVersion((v) => v + 1)
    void loadProviders(true)
  }

  const handleConnect = async (providerId: SignInProviderId, configured: boolean) => {
    const label = signInProviderLabel(providerId, t)
    if (getProviderConnectAction(providerId, configured) === "fallback") {
      setStatus({ tone: "info", text: localizedProviderFallback(providerId, t) })
      return
    }
    /*
     * ⚠ SIGN-IN MATCHES A PROVIDER TO AN ACCOUNT BY EMAIL — it does not know which account pressed
     * Connect (lib/auth/SocialAccountLinkingService never reads the session). So a Google account
     * whose email is not this account's does not link here: it signs the person in to a DIFFERENT
     * AllFantasy account, new or existing. Until linking is bound to the signed-in account, this
     * screen says which email to pick, before the redirect, and does not start a link that cannot work.
     */
    const email = profile?.email?.trim()
    if (!email) {
      setStatus({ tone: "info", text: m.linkNeedsEmail(label) })
      return
    }
    const go = await askConfirm({
      title: m.linkTitle(label),
      body: m.linkBody(label, email),
      confirmLabel: m.linkContinue(label),
      cancelLabel: t("settings.actions.cancel"),
      tone: "default",
    })
    if (!go) return

    setStatus(null)
    setBusyProviderId(providerId)
    /*
     * ⚠ `settings.connected.connectError` did not EXIST until 2026-10-02, and t() returns the KEY for
     * a missing string — so the old `t(...) || fallback` put the raw key on screen and its fallback
     * was dead code. The string now exists in en and es, and names the provider by its label
     * ("Google"), not its id ("google").
     */
    const connectError = () => tInterpolate("settings.connected.connectError", { provider: label })
    // signIn() for OAuth providers does a full-page redirect — the .finally() fires
    // only if the redirect does NOT happen (e.g. the provider is missing on the server).
    void signIn(providerId, { callbackUrl: "/settings?tab=connected" })
      .then((result) => {
        // result is only defined when redirect:false is passed; for OAuth providers NextAuth
        // does a hard redirect so we never reach this branch on success.
        if (result?.error) setStatus({ tone: "error", text: connectError() })
      })
      .catch(() => {
        setStatus({ tone: "error", text: connectError() })
      })
      .finally(() => {
        setBusyProviderId(null)
      })
  }

  /*
   * One path for every disconnect: an in-app confirmation saying what disconnecting does
   * (ConfirmDialog — not window.confirm, which some webviews suppress), a busy state so a second
   * tap cannot fire a second request, and a message on BOTH outcomes. Sleeper used to fail
   * silently, and Discord and Spotify went in a single tap.
   */
  const runDisconnect = async (
    which: "sleeper" | "discord" | "spotify",
    confirm: { title: string; body?: string },
    request: () => Promise<Response>,
    label: string,
  ) => {
    if (disconnecting) return
    if (
      !(await askConfirm({
        ...confirm,
        confirmLabel: tInterpolate("settings.connected.confirmDisconnectLabel", { provider: label }),
        cancelLabel: t("settings.actions.cancel"),
      }))
    )
      return
    setDisconnecting(which)
    setStatus(null)
    try {
      const res = await request()
      // The server refused because this is the account's only way in.
      if (res.status === 409 && which === "spotify") {
        setStatus({ tone: "error", text: m.spotifyOnlySignIn })
        return
      }
      if (!res.ok) throw new Error(String(res.status))
      onRefetchProfile()
      await loadProviders(true)
      setStatus({ tone: "success", text: tInterpolate("settings.connected.disconnectSuccess", { provider: label }) })
    } catch {
      setStatus({ tone: "error", text: tInterpolate("settings.connected.disconnectFailed", { provider: label }) })
    } finally {
      setDisconnecting(null)
    }
  }

  const handleDisconnectSleeper = () =>
    runDisconnect(
      "sleeper",
      {
        title: t("settings.connected.confirmDisconnectSleeper"),
        body: t("settings.connected.disconnectSleeperBody"),
      },
      () =>
        fetch("/api/user/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ disconnectSleeper: true }),
        }),
      "Sleeper",
    )

  const handleDisconnectDiscord = () =>
    runDisconnect(
      "discord",
      {
        title: t("settings.connected.confirmDisconnectDiscord"),
        body: t("settings.connected.confirmDisconnectDiscordBody"),
      },
      () => fetch("/api/auth/discord/disconnect", { method: "POST" }),
      "Discord",
    )

  /*
   * Spotify is ONE connection with two jobs: music, and a way to sign in. Its disconnect removes
   * both, so it is refused — here and on the server — when it is the account's only way in.
   */
  const spotifySignIn = providers.find((provider) => provider.id === "spotify")
  const handleDisconnectSpotify = () => {
    if (spotifySignIn?.linked && !canDisconnectProvider(spotifySignIn, linkedProvidersCount, hasPassword)) {
      setStatus({ tone: "error", text: m.spotifyOnlySignIn })
      return
    }
    return runDisconnect(
      "spotify",
      { title: t("settings.connected.confirmDisconnectSpotify"), body: t("settings.connected.reconnectAnyTime") },
      () => fetch("/api/auth/spotify/disconnect", { method: "POST" }),
      "Spotify",
    )
  }

  const handleLinkDiscord = () => {
    setStatus(null)
    setLinkingProvider("discord")
    // A full navigation: the custom OAuth route redirects to Discord.
    window.location.href = "/api/auth/discord"
  }

  const handleDisconnect = async (provider: ProviderStatus) => {
    const label = signInProviderLabel(provider.id, t)
    if (!canDisconnectProvider(provider, linkedProvidersCount, hasPassword)) {
      setStatus({ tone: "error", text: tInterpolate("settings.connected.disconnectBlocked", { provider: label }) })
      return
    }
    const shouldDisconnect = await askConfirm({
      title: tInterpolate("settings.connected.confirmDisconnectProvider", { provider: provider.name }),
      /*
       * Removing the LAST linked provider leaves the password as the only way in. An account that
       * was created by a social sign-in has a password hash nobody knows, and the guard above
       * cannot tell it from a real one — so the dialog says what the person needs before they go.
       */
      body:
        linkedProvidersCount <= 1
          ? m.lastMethodBody
          : tInterpolate("settings.connected.disconnectProviderBody", { provider: provider.name }),
      confirmLabel: tInterpolate("settings.connected.confirmDisconnectLabel", { provider: provider.name }),
      cancelLabel: t("settings.actions.cancel"),
    })
    if (!shouldDisconnect) return
    setBusyProviderId(provider.id)
    setStatus(null)
    try {
      const result = await disconnectConnectedAccount(provider.id)
      if (!result.ok) {
        setStatus({
          tone: "error",
          text: result.error === "LOCKOUT_RISK" ? t("settings.connected.errorLockout") : t("settings.connected.errorDisconnect"),
        })
        return
      }
      if (result.providers && result.providers.length > 0) setProviders(result.providers)
      else await loadProviders(true)
      setStatus({ tone: "success", text: tInterpolate("settings.connected.disconnectSuccess", { provider: provider.name }) })
    } catch {
      // The row used to stay on "Disconnecting…" for good when the request threw.
      setStatus({ tone: "error", text: t("settings.connected.errorDisconnect") })
    } finally {
      setBusyProviderId(null)
    }
  }

  /*
   * A provider this deployment has no OAuth credentials for cannot be linked — its Connect
   * button only ever printed a "not available" note. Unlinked + unconfigured rows are dropped;
   * a LINKED one stays so it can still be managed. Spotify is not in this list at all: it is one
   * connection, and it lives under Apps with its music half.
   */
  const signInRows = providers.filter((provider) => provider.id !== "spotify" && (provider.configured || provider.linked))

  const discordConnected = Boolean(profile?.discordUserId)
  const spotifyConnected = Boolean(profile?.spotifyConnectedAt) || Boolean(spotifySignIn?.linked)
  const spotifyAllowed = Boolean(profile?.spotifyConnectAllowed)
  const discordSub = discordConnected
    ? [profile?.discordUsername, profile?.discordEmail].filter(Boolean).join(" · ") || t("settings.connected.connectedLabel")
    : t("settings.connected.discordBlurb")

  return (
    <div className="nsx-screen" data-testid="settings-connected-section">
      <div>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>{t("settings.connected.title")}</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>{m.subtitle}</p>
      </div>

      {status ? (
        <div
          /* Announced: connect/disconnect results were silent to a screen reader. */
          role={status.tone === "error" ? "alert" : "status"}
          className="nsx-banner"
          data-tone={status.tone}
          data-testid="settings-connected-status"
        >
          <span>{status.text}</span>
          <button type="button" className="nsx-banner-close" aria-label={m.dismiss} onClick={() => setStatus(null)}>
            <X aria-hidden />
          </button>
        </div>
      ) : null}

      {/*
        Not in the iOS app (lib/platform/iosApp): the login screen hides Google/Facebook/X sign-in
        there because Sign in with Apple is not live (App Store 4.8), and this panel offered the same
        providers as sign-in methods. Discord and fantasy-platform linking below are not sign-in and stay.
      */}
      <section className="nsx-panel nsx-stack" data-hide-in-ios-app data-testid="settings-signin-providers">
        <div className="nsx-panel-head">
          <span className="nsx-row-icon" aria-hidden><KeyRound /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-panel-title">{t("settings.connected.signInProviders")}</p>
            <p className="nsx-panel-desc">{m.signInDesc}</p>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            disabled={refreshing}
            className="ns-btn-ghost nsx-btn-sm"
            data-testid="settings-connected-refresh"
          >
            <RefreshCw aria-hidden className={refreshing ? "nsx-spin" : undefined} />
            {refreshing ? t("settings.connected.refreshing") : t("settings.connected.refreshStatus")}
          </button>
        </div>

        {loadFailed ? (
          <div className="nsx-actions" role="alert" data-testid="settings-signin-load-error">
            <p className="nsx-msg" data-tone="error">{m.signInLoadFailed}</p>
            <button type="button" className="nsx-link" onClick={() => void loadProviders(true)} disabled={refreshing}>
              {m.retry}
            </button>
          </div>
        ) : null}

        {loading ? (
          <p className="nsx-hint" role="status">{t("settings.connected.loading")}</p>
        ) : signInRows.length > 0 ? (
          <ul className="nsx-rows">
            {signInRows.map((provider) => {
              const label = signInProviderLabel(provider.id, t)
              const removable = canDisconnectProvider(provider, linkedProvidersCount, hasPassword)
              const busy = busyProviderId === provider.id
              return (
                <li key={provider.id} className="nsx-row" data-testid={`settings-signin-${provider.id}`}>
                  <ConnectedIdentityRenderer
                    provider={provider}
                    label={label}
                    status={!provider.linked ? m.signInNotLinked : removable ? m.signInLinked(label) : m.signInOnly}
                  />
                  <span className="nsx-row-action">
                    {!provider.linked ? (
                      <button
                        type="button"
                        onClick={() => void handleConnect(provider.id, provider.configured)}
                        disabled={busy}
                        className="ns-btn-ghost"
                      >
                        {busy ? t("settings.connected.connecting") : t("settings.connected.connect")}
                      </button>
                    ) : removable ? (
                      <button
                        type="button"
                        onClick={() => void handleDisconnect(provider)}
                        disabled={busy}
                        className="nsx-btn-danger"
                      >
                        {busy ? t("settings.connected.disconnecting") : t("settings.connected.disconnect")}
                      </button>
                    ) : (
                      <span className="nsx-pill" data-tone="ok">{t("settings.connected.protected")}</span>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : loadFailed ? null : (
          <p className="nsx-hint">{m.signInNone}</p>
        )}
        <p className="nsx-hint">{t("settings.connected.lockoutHint")}</p>
      </section>

      <section className="nsx-panel nsx-stack" data-testid="settings-connected-apps">
        <div className="nsx-panel-head">
          <span className="nsx-row-icon" aria-hidden><AppWindow /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-panel-title">{m.appsTitle}</p>
            <p className="nsx-panel-desc">{m.appsDesc}</p>
          </div>
        </div>
        <ul className="nsx-rows">
          <li className="nsx-row" data-testid="settings-connected-discord">
            <span className="nsx-row-icon" data-round={discordConnected ? "true" : undefined}>
              {discordConnected && profile?.discordUserId && !discordAvatarFailed ? (
                // eslint-disable-next-line @next/next/no-img-element -- a remote avatar, with a mark to fall back to
                <img
                  ref={discordAvatarRef}
                  src={discordAvatarUrl(profile.discordUserId, profile.discordAvatar)}
                  alt=""
                  onError={() => setDiscordAvatarFailed(true)}
                />
              ) : (
                <DiscordIcon size={18} className="text-[#5865F2]" />
              )}
            </span>
            <span className="nsx-row-copy">
              <span className="nsx-row-title">
                {t("settings.connected.discord")}
                {discordConnected ? <span className="nsx-pill" data-tone="ok">{t("settings.connected.connectedLabel")}</span> : null}
              </span>
              <span className="nsx-row-sub" style={{ display: "block" }}>{discordSub}</span>
            </span>
            <span className="nsx-row-action">
              {discordConnected ? (
                <button
                  type="button"
                  data-testid="settings-disconnect-discord"
                  onClick={() => void handleDisconnectDiscord()}
                  disabled={disconnecting === "discord"}
                  className="nsx-btn-danger"
                >
                  {disconnecting === "discord" ? t("settings.connected.disconnecting") : t("settings.connected.disconnect")}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleLinkDiscord}
                  disabled={linkingProvider === "discord"}
                  data-testid="settings-connect-discord"
                  className="ns-btn-ghost"
                >
                  {linkingProvider === "discord" ? t("settings.connected.connecting") : t("settings.connected.connectDiscord")}
                </button>
              )}
            </span>
          </li>

          {/*
            ⚠ CONNECT IS GATED TO SPOTIFY'S OWN ALLOWLIST. The Spotify app is in Development Mode:
            only accounts allowlisted in the Spotify Developer Dashboard can authorize, and everyone
            else lands on Spotify's own 403 page. So the live button shows only when the server says
            this account is on SPOTIFY_CONNECT_ALLOWLIST (or SPOTIFY_CONNECT_OPEN=1 once Extended
            Quota is granted) — see lib/spotify/connectAccess. /api/auth/spotify enforces the same rule.

            Not connected and not a tester, this row is only "Spotify · coming soon": a placeholder,
            not in the iOS app (2.1).
          */}
          <li
            className="nsx-row"
            data-testid="settings-connected-spotify"
            data-hide-in-ios-app={spotifyConnected || spotifyAllowed ? undefined : ""}
          >
            <span className="nsx-row-icon"><SpotifyGlyph /></span>
            <span className="nsx-row-copy">
              <span className="nsx-row-title">
                Spotify
                {spotifyConnected ? <span className="nsx-pill" data-tone="ok">{t("settings.connected.connectedLabel")}</span> : null}
              </span>
              <span className="nsx-row-sub" style={{ display: "block" }}>
                {spotifyConnected
                  ? (profile?.spotifyDisplayName ?? t("settings.connected.spotifyConnectedFallback"))
                  : spotifyAllowed
                    ? `${t("settings.connected.spotifyBlurb")} ${t("settings.connected.spotifyTesterNote")}`
                    : t("settings.connected.spotifyBlurb")}
              </span>
            </span>
            <span className="nsx-row-action">
              {spotifyConnected ? (
                <button
                  type="button"
                  data-testid="settings-disconnect-spotify"
                  onClick={() => void handleDisconnectSpotify()}
                  disabled={disconnecting === "spotify"}
                  className="nsx-btn-danger"
                >
                  {disconnecting === "spotify" ? t("settings.connected.disconnecting") : t("settings.connected.disconnect")}
                </button>
              ) : spotifyAllowed ? (
                /* An OAuth redirect route needs a full navigation; <Link> would client-route to it. */
                // eslint-disable-next-line @next/next/no-html-link-for-pages -- see the line above
                <a href="/api/auth/spotify" data-testid="settings-connect-spotify" className="ns-btn-ghost">
                  {t("settings.connected.connectSpotify")}
                </a>
              ) : (
                <span className="nsx-pill">{m.comingSoon}</span>
              )}
            </span>
          </li>
        </ul>
      </section>

      <section className="nsx-panel nsx-stack" data-testid="settings-connected-platforms">
        <div className="nsx-panel-head">
          <span className="nsx-row-icon" aria-hidden><Trophy /></span>
          <div className="nsx-panel-copy">
            <p className="nsx-panel-title">{t("settings.connected.fantasyPlatformsTitle")}</p>
            <p className="nsx-panel-desc">{t("settings.connected.fantasyPlatformsBody")}</p>
          </div>
        </div>
        {/*
          ── 6e: Connected accounts ──────────────────────────────────────────
          `ConnectedPlatforms` reads the real state of every platform from GET /api/league/auth and
          iterates IMPORT_PROVIDER_UI_OPTIONS — the authority for which providers exist — so a
          provider added or switched off there shows up here without a second edit.

          ⚠ `.af-core` IS LOAD BEARING — Settings is on the older --panel/--border token set and
          everything inside this div is authored against the core one, so without the wrapper
          every var() resolves to nothing.
        */}
        <div className="af-core">
          <ConnectedPlatforms
            embedded
            refreshKey={platformsVersion}
            sleeperUsername={profile?.sleeperUsername ?? null}
            onDisconnectSleeper={() => void handleDisconnectSleeper()}
            sleeperBusy={disconnecting === "sleeper"}
          />
        </div>
        {/*
          The two credential forms. The rows above report status and route; these are where an ESPN
          cookie or an MFL key is actually entered. Folded, because most people never need either
          and open they were the longest thing on the page — and each tells the list to re-read
          when it saves, so the row above no longer goes on saying "Not connected".
        */}
        <div>
          <details className="nsx-fold" data-testid="settings-connected-espn">
            <summary>
              <span className="nsx-fold-copy">
                {m.espnFoldTitle}
                <span className="nsx-fold-sub">{m.espnFoldSub}</span>
              </span>
              <ChevronDown className="nsx-fold-caret" aria-hidden />
            </summary>
            <div className="nsx-fold-body">
              <EspnCookieConnection onConnectedChange={onEspnConnectedChange} />
            </div>
          </details>
          <details className="nsx-fold" data-testid="settings-connected-mfl">
            <summary>
              <span className="nsx-fold-copy">
                {m.mflFoldTitle}
                <span className="nsx-fold-sub">{m.mflFoldSub}</span>
              </span>
              <ChevronDown className="nsx-fold-caret" aria-hidden />
            </summary>
            <div className="nsx-fold-body">
              <MflApiKeyConnection onChanged={onMflChanged} />
            </div>
          </details>
        </div>
        <div className="nsx-actions">
          <Link href="/import" className="ns-btn-ghost">{t("settings.connected.importHub")}</Link>
          <Link href="/legacy-import" className="ns-btn-ghost">{t("settings.connected.legacyImportLink")}</Link>
        </div>
      </section>
      {confirmDialog}
    </div>
  )
}
