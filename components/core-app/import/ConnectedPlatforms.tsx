'use client'

/**
 * 6e — Connected accounts (the fantasy-platform half of Settings).
 *
 * ⚠ NOT A NEW ROUTE. The handoff puts this at `/settings/connected-accounts`. This
 * repo sits against Vercel's hard 2048-route ceiling — the reason `/core` is one
 * optional catch-all rather than nine sibling pages — so a second settings page for
 * a section that already exists inside `/settings` is exactly the spend that put it
 * there. This renders in place of the platform list already inside
 * ConnectedAccountsSettingsSection, which is the surface the handoff is describing.
 *
 * ⚠ AND NOT A NEW ENDPOINT EITHER. Every status below comes from the existing
 * `GET /api/league/auth`, which already returns `{ platform, hasApiKey,
 * hasOauthToken, hasEspnCookies, updatedAt }` for every row the user has. Sleeper is
 * the exception and is passed in, because it is stored on the profile rather than in
 * `LeagueAuth`.
 *
 * ⚠ LEAGUE COUNTS ARE NOT SHOWN, AND THAT IS DELIBERATE. The capture reads
 * "3 leagues · connected by username". Nothing on this surface knows how many
 * leagues a platform accounts for, and the only honest ways to get it are a new
 * endpoint or a count this component invents. Handoff rule 2 asks for the
 * connection METHOD in plain language — "connected by username", "connected with
 * the AllFantasy extension" — and that part is real, so that part is what renders.
 */

import { PlatformMark } from './PlatformMark'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useConfirm } from '@/app/settings/components/sections/ConfirmDialog'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

import '@/components/core-app/af-core.css'
import '@/components/core-app/af-connected.css'
import {
  IMPORT_PROVIDER_UI_OPTIONS,
  getImportProviderLabel,
} from '@/lib/league-import/provider-ui-config'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { connectYahooHref } from '@/lib/yahoo/connectYahoo'

type AuthRow = {
  platform: string
  hasApiKey?: boolean
  hasOauthToken?: boolean
  hasEspnCookies?: boolean
  updatedAt?: string | null
}

type RowStatus = 'connected' | 'action-needed' | 'not-connected' | 'coming-soon'

/* i18n keys for the status tag. Display only — `RowStatus` is also the `data-status` attribute. */
const STATUS_LABEL_KEY: Record<RowStatus, string> = {
  connected: 'import.platforms.status.connected',
  'action-needed': 'import.platforms.status.actionNeeded',
  'not-connected': 'import.platforms.status.notConnected',
  'coming-soon': 'import.status.comingSoon',
}

type T = (key: string) => string

/** Which credential each platform's connection actually consists of. */
function methodFor(t: T, platform: string, row: AuthRow | undefined, status: RowStatus): string {
  if (status === 'coming-soon') return t('import.platforms.method.notAvailable')
  switch (platform) {
    case 'espn':
      return status === 'connected'
        ? t('import.platforms.method.espnConnected')
        : t('import.platforms.method.espnConnects')
    case 'yahoo':
      /*
       * ⚠ A ROW WITH NO TOKEN IS THE "ACTION NEEDED" CASE, and it is a real state
       * rather than a drawn one: /import's own page note records that a LeagueAuth
       * row with a null oauthToken is a connect that started and never finished.
       * That is precisely what "re-authorize" fixes.
       */
      return status === 'action-needed'
        ? t('import.platforms.method.yahooActionNeeded')
        : status === 'connected'
          ? t('import.platforms.method.yahooConnected')
          : t('import.platforms.method.yahooConnects')
    case 'mfl':
      return status === 'connected'
        ? t('import.platforms.method.mflConnected')
        : t('import.platforms.method.mflConnects')
    case 'sleeper':
      return status === 'connected'
        ? t('import.platforms.method.sleeperConnected')
        : t('import.platforms.method.sleeperConnects')
    default:
      return status === 'connected'
        ? t('import.platforms.method.leagueIdConnected')
        : t('import.platforms.method.leagueIdConnects')
  }
}

function statusFor(platform: string, row: AuthRow | undefined, available: boolean): RowStatus {
  if (!available) return 'coming-soon'
  if (!row) return 'not-connected'
  if (platform === 'espn') return row.hasEspnCookies ? 'connected' : 'action-needed'
  if (platform === 'yahoo') return row.hasOauthToken ? 'connected' : 'action-needed'
  if (platform === 'mfl') return row.hasApiKey ? 'connected' : 'action-needed'
  /* Fantrax stores a Secret ID as an apiKey; Fleaflicker needs no credential at all. */
  if (platform === 'fantrax') return row.hasApiKey ? 'connected' : 'not-connected'
  return 'not-connected'
}

/** Import by league id alone — there is no account to connect, so no "connected" state exists. */
const CREDENTIAL_FREE_PLATFORMS = new Set<string>(['fleaflicker'])

/*
 * Back to THIS tab. It used to return to `/settings`, which is the Settings hub — so a finished
 * (or failed) Yahoo connect landed on a page that showed neither the platform row nor the result.
 */
const YAHOO_CONNECT_HREF = connectYahooHref('/settings?tab=connected')

export type ConnectedPlatformsProps = {
  /** From the profile — Sleeper lives there, not in LeagueAuth. */
  sleeperUsername?: string | null
  /** Settings owns the Sleeper disconnect; reuse it rather than duplicating. */
  onDisconnectSleeper?: () => void
  /** True while Settings is disconnecting Sleeper, so the row shows it and a second tap does nothing. */
  sleeperBusy?: boolean
  /** The host already has a heading for this list (Settings › Connected Accounts): draw none here. */
  embedded?: boolean
  /**
   * Change it to make the list read again. The ESPN and MFL forms beside this list save to the same
   * table, and until this existed the row went on saying "Not connected" after a key was saved.
   */
  refreshKey?: number
}

export function ConnectedPlatforms({
  sleeperUsername,
  onDisconnectSleeper,
  sleeperBusy = false,
  embedded = false,
  refreshKey = 0,
}: ConnectedPlatformsProps) {
  const { t, tInterpolate } = useOptionalLanguage()
  const [rows, setRows] = useState<AuthRow[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'good' | 'error'; text: string } | null>(null)
  /*
   * Not window.confirm: some embedded webviews (the iOS app among them) suppress it and return
   * false, so Disconnect silently did nothing there. Same dialog the Sleeper/Discord rows use.
   */
  const [askConfirm, confirmDialog] = useConfirm()

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/league/auth', { cache: 'no-store' })
      if (!res.ok) {
        setRows([])
        return
      }
      const data = (await res.json().catch(() => null)) as { auths?: AuthRow[] } | null
      setRows(Array.isArray(data?.auths) ? data!.auths! : [])
    } catch {
      setRows([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const disconnect = async (platform: string, label: string) => {
    /*
     * Handoff rule 3: the confirmation must say what disconnecting costs. The card
     * below promises it; this is the step that has to keep that promise.
     */
    /*
     * ⚠ WHAT IT COSTS IS THE SAVED CREDENTIAL, NOT THE LEAGUES. `DELETE /api/league/auth` runs
     * `leagueAuth.deleteMany` and nothing else; imported leagues stay. This copy used to say it
     * removed "our read-only copy of that platform's leagues" — a promise the server never kept,
     * on the one screen a user reads before deciding.
     */
    const ok = await askConfirm({
      title: tInterpolate('import.platforms.confirmTitle', { label }),
      body: tInterpolate('import.platforms.confirmBody', { label }),
      confirmLabel: t('import.platforms.disconnect'),
    })
    if (!ok) return
    setBusy(platform)
    setMessage(null)
    try {
      const res = await fetch('/api/league/auth', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform }),
      })
      if (!res.ok) {
        setMessage({ tone: 'error', text: tInterpolate('import.platforms.disconnectFailed', { label }) })
        return
      }
      setMessage({ tone: 'good', text: tInterpolate('import.platforms.disconnected', { label }) })
      await load()
    } catch {
      setMessage({ tone: 'error', text: t('import.platforms.networkError') })
    } finally {
      setBusy(null)
    }
  }

  const byPlatform = new Map((rows ?? []).map((r) => [r.platform, r]))

  /*
   * ── 6e: the completion bar ──────────────────────────────────────────────────
   * "3 of 6 live platforms connected · 50%".
   *
   * ⚠ "LIVE PLATFORMS" IS THE DENOMINATOR, AND IT IS READ FROM CONFIG. The handoff
   * hardcodes 6 because all six are live today; the moment one is switched off in
   * provider-ui-config, a fixed 6 would report someone as 5-of-6 connected for a
   * platform they are not allowed to connect. Counting `available` keeps the
   * fraction meaningful without a second edit here.
   *
   * Sleeper is counted from the profile rather than from LeagueAuth, because that
   * is where its link lives — the same asymmetry the rows below already handle.
   */
  /*
   * ⚠ A PLATFORM WITH NOTHING TO CONNECT IS NOT IN THE DENOMINATOR. Fleaflicker imports by league
   * id with no credential, so `statusFor` can never call it connected — counting it capped the bar
   * at 4 of 5 (80%) for a user who had connected everything there is to connect.
   */
  const livePlatforms = IMPORT_PROVIDER_UI_OPTIONS.filter(
    (o) => o.available && !CREDENTIAL_FREE_PLATFORMS.has(o.provider),
  )
  const connectedCount = livePlatforms.filter((o) => {
    if (o.provider === 'sleeper') return Boolean(sleeperUsername)
    return statusFor(o.provider, byPlatform.get(o.provider), true) === 'connected'
  }).length
  const livePlatformCount = livePlatforms.length
  const connectedPct =
    livePlatformCount > 0 ? Math.round((connectedCount / livePlatformCount) * 100) : 0

  return (
    <div className="af-ca">
      {embedded ? null : (
        <div className="af-ca-head">
          <span className="af-label">{t('import.settingsWord')}</span>
          <h3 className="af-ca-title">{t('import.platforms.title')}</h3>
        </div>
      )}

      {rows === null ? (
        <p className="af-ca-note" role="status">
          {t('import.platforms.checking')}
        </p>
      ) : (
        <>
        <div className="af-ca-progress">
          <p className="af-ca-progress-head">
            <span className="af-label">
              {tInterpolate(
                livePlatformCount === 1 ? 'import.platforms.progressOne' : 'import.platforms.progress',
                { connected: connectedCount, total: livePlatformCount },
              )}
            </span>
            <span className="af-ca-progress-pct af-num">{connectedPct}%</span>
          </p>
          <div
            className="af-ca-progress-track"
            role="progressbar"
            aria-valuenow={connectedCount}
            aria-valuemin={0}
            aria-valuemax={livePlatformCount}
            aria-label={t('import.platforms.progressAria')}
          >
            <div className="af-ca-progress-fill" style={{ width: `${connectedPct}%` }} />
          </div>
        </div>
        <ul className="af-ca-rows">
          {/* Sleeper is not a LeagueAuth row — it lives on the profile. */}
          <PlatformRow
            platform="sleeper"
            label="Sleeper"
            handle={sleeperUsername ?? null}
            status={sleeperUsername ? 'connected' : 'not-connected'}
            method={methodFor(t, 'sleeper', undefined, sleeperUsername ? 'connected' : 'not-connected')}
            busy={sleeperBusy}
            onDisconnect={sleeperUsername && onDisconnectSleeper ? onDisconnectSleeper : undefined}
          />

          {IMPORT_PROVIDER_UI_OPTIONS.filter((o) => o.provider !== 'sleeper').map((opt) => {
            const row = byPlatform.get(opt.provider)
            const status = statusFor(opt.provider, row, opt.available)
            return (
              <PlatformRow
                key={opt.provider}
                platform={opt.provider}
                label={getImportProviderLabel(opt.provider)}
                handle={null}
                status={status}
                method={methodFor(t, opt.provider, row, status)}
                since={row?.updatedAt ?? null}
                busy={busy === opt.provider}
                reauthorizeHref={opt.provider === 'yahoo' ? YAHOO_CONNECT_HREF : undefined}
                /*
                 * A stored row can always be removed, even on a platform now marked unavailable:
                 * Yahoo tokens saved in its 2026-09-13 window had no way out of Settings, because
                 * `coming-soon` offered no Disconnect.
                 */
                onDisconnect={
                  status === 'connected' || status === 'action-needed' || (row && status === 'coming-soon')
                    ? () => void disconnect(opt.provider, getImportProviderLabel(opt.provider))
                    : undefined
                }
              />
            )
          })}
        </ul>
        </>
      )}

      {message ? (
        <p
          className={`af-ca-msg af-ca-msg--${message.tone}`}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}

      <div className="af-ca-data">
        <p className="af-ca-data-head">
          <span className="af-label">{t('import.platforms.yourData')}</span>
          <DataHint />
        </p>
        <p className="af-ca-data-body">{t('import.platforms.dataBody')}</p>
        <div className="af-ca-data-actions">
          {/*
            Handoff rule 5: "Add a platform" re-enters the connect flow rather than
            opening a second, settings-only form. That flow is /import.
          */}
          <Link href="/import" className="af-btn af-ca-add">
            {t('import.platforms.addPlatform')}
          </Link>
          {/*
            ⚠ NO "DISCONNECT A PLATFORM" BUTTON. The capture pairs "Add a platform"
            with one, but a global disconnect button cannot know WHICH platform is
            meant — it would have to open a second picker for a job every row above
            already does in one press, on the row that names the platform. The
            destructive action stays where the thing it destroys is named.
          */}
        </div>
      </div>
      {confirmDialog}
    </div>
  )
}

function PlatformRow({
  platform,
  label,
  handle,
  status,
  method,
  since,
  busy,
  reauthorizeHref,
  onDisconnect,
}: {
  platform: string
  label: string
  handle: string | null
  status: RowStatus
  method: string
  since?: string | null
  busy: boolean
  reauthorizeHref?: string
  onDisconnect?: () => void
}) {
  const { t, tInterpolate } = useOptionalLanguage()
  return (
    <li
      className="af-ca-row"
      data-status={status}
      /* A "Coming soon" platform row is a placeholder — not in the iOS app (App Store 2.1). */
      data-hide-in-ios-app={status === 'coming-soon' ? '' : undefined}
    >
      <PlatformMark provider={platform} className="af-ca-mark" />
      <span className="af-ca-body">
        <span className="af-ca-name">
          {label}
          {handle ? <span className="af-ca-handle"> · {handle}</span> : null}
        </span>
        <span className="af-ca-method">
          {method}
          {since && status === 'connected'
            ? ` · ${tInterpolate('import.platforms.since', { date: new Date(since).toLocaleDateString(getAppIntlLocale()) })}`
            : ''}
        </span>
      </span>
      <span className="af-ca-tag af-num">{t(STATUS_LABEL_KEY[status])}</span>
      <span className="af-ca-actions">
        {/*
          Handoff rule 1: ACTION NEEDED is the only status that earns a CTA button,
          so the one row that wants attention is the only one competing for it.
        */}
        {status === 'action-needed' && reauthorizeHref ? (
          <a className="af-btn af-ca-fix" href={reauthorizeHref}>
            {t('import.platforms.reauthorize')}
          </a>
        ) : status === 'action-needed' ? (
          <Link className="af-btn af-ca-fix" href={`/import?provider=${platform}`}>
            {t('import.platforms.finishConnecting')}
          </Link>
        ) : null}
        {onDisconnect ? (
          <button
            type="button"
            className="af-btn af-btn--ghost af-ca-disconnect"
            onClick={onDisconnect}
            disabled={busy}
          >
            {busy ? t('import.platforms.disconnecting') : t('import.platforms.disconnect')}
          </button>
        ) : status === 'coming-soon' ? null : (
          <Link className="af-btn af-btn--ghost af-ca-manage" href={`/import?provider=${platform}`}>
            {t('import.platforms.connect')}
          </Link>
        )}
      </span>
    </li>
  )
}

function DataHint() {
  const { t } = useOptionalLanguage()
  const [open, setOpen] = useState(false)
  return (
    <span className="af-ca-hint">
      <button
        type="button"
        className="af-ca-hint-btn"
        aria-label={t('import.platforms.hintAria')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        ?
      </button>
      <span className="af-ca-hint-bubble" role="tooltip" hidden={!open}>
        {t('import.platforms.hintBody')}
      </span>
    </span>
  )
}

export default ConnectedPlatforms
