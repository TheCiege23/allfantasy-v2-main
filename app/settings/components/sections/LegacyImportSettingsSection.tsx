"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, RefreshCw } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import {
  refreshLegacyImportStatus,
  getProviderStatus,
  getLegacyProviderPrimaryAction,
  getLegacyPrimaryActionLabelKey,
  SLEEPER_CONNECT_HREF,
  isImportStatusActive,
  shouldShowRetryImport,
  type LegacyImportStatusResponse,
} from "@/lib/legacy-import-settings"
import { IMPORT_PROVIDER_UI_OPTIONS } from "@/lib/league-import/provider-ui-config"
import { tOr } from "@/lib/i18n/tInterpolate"
import { ImportedLeaguesPanel } from "./ImportedLeaguesPanel"
import { RetryNotice } from "./RetryNotice"
import { importsScreenMessages } from "./moreScreensMessages"

/*
 * Which platforms can be imported is read from the importer's own list, the one the import API refuses
 * on. This tab used to ask /api/user/legacy-import-status, which only ever describes Sleeper and answers
 * `available: false` for the rest — so it said "Coming soon" for five platforms /import was already
 * taking leagues from. That status is still where Sleeper's own history import is read.
 */

/** No past-season reader exists for Fleaflicker (lib/league-import/*HistoricalBackfillService). */
const CURRENT_SEASON_ONLY = new Set<string>(["fleaflicker"])

export function LegacyImportSettingsSection() {
  const { t, tInterpolate, language } = useLanguage()
  const m = useMessages(importsScreenMessages)
  const [legacyStatus, setLegacyStatus] = useState<LegacyImportStatusResponse | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const [leagueCounts, setLeagueCounts] = useState<Record<string, number>>({})

  const loadLegacyStatus = useCallback(async () => {
    setBusy(true)
    setFailed(false)
    try {
      setLegacyStatus(await refreshLegacyImportStatus())
      setLastUpdatedAt(new Date())
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }, [])

  // Coming back from the import page in another tab should show what happened there.
  useEffect(() => {
    void loadLegacyStatus()
    const onFocus = () => void loadLegacyStatus()
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [loadLegacyStatus])

  const sleeper = legacyStatus ? getProviderStatus(legacyStatus, "sleeper") : null
  const importing = isImportStatusActive(sleeper?.importStatus ?? null)
  useEffect(() => {
    if (!importing) return
    const timer = window.setInterval(() => void loadLegacyStatus(), 15_000)
    return () => window.clearInterval(timer)
  }, [importing, loadLegacyStatus])

  const sleeperFailed = shouldShowRetryImport(sleeper)
  const sleeperPill = !sleeper?.linked
    ? null
    : importing
      ? { tone: "accent", label: m.working }
      : sleeperFailed
        ? { tone: "danger", label: m.failed }
        : sleeper.importStatus === "completed"
          ? { tone: "ok", label: m.done }
          : { tone: "ok", label: m.connected }
  const sleeperAction = sleeper ? getLegacyProviderPrimaryAction({ providerId: "sleeper", status: sleeper }) : null
  const sleeperActionLabel = (label: string) =>
    label === "Connect first"
      ? m.connect
      : label === "Re-import / refresh"
        ? m.again
        : tOr(t, getLegacyPrimaryActionLabelKey(label), label)

  const platforms = [...IMPORT_PROVIDER_UI_OPTIONS].sort((a, b) => Number(b.available) - Number(a.available))

  return (
    <div className="nsx-screen">
      <header>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>{t("settings.nav.legacy")}</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>{t("settings.hub.desc.legacy")}</p>
      </header>

      <section className="nsx-panel nsx-stack" aria-labelledby="imports-from">
        <div className="nsx-panel-head">
          <div className="nsx-panel-copy">
            <h3 id="imports-from" className="nsx-panel-title">{m.from}</h3>
            <p className="nsx-panel-desc">{m.fromDesc}</p>
          </div>
        </div>

        {failed ? (
          <RetryNotice message={m.statusUnknown} onRetry={() => void loadLegacyStatus()} testId="legacy-status-retry" />
        ) : null}

        <ul className="nsx-rows">
          {platforms.map(({ provider, label, available }) => {
            const isSleeper = provider === "sleeper"
            const count = leagueCounts[provider] ?? 0
            return (
              <li
                key={provider}
                className="nsx-row"
                data-inline={isSleeper && sleeper?.linked ? undefined : "true"}
                data-testid={`import-platform-${provider}`}
                /* A "Coming soon" row is a placeholder, and placeholders are not shown in the iOS app (2.1). */
                data-hide-in-ios-app={available ? undefined : ""}
              >
                <span className="nsx-row-icon" aria-hidden="true">{label[0]}</span>
                <div className="nsx-row-copy">
                  <p className="nsx-row-title">
                    {label}
                    {!available ? (
                      <span className="nsx-pill">{t("settings.legacy.comingSoon")}</span>
                    ) : isSleeper && sleeperPill ? (
                      <span className="nsx-pill" data-tone={sleeperPill.tone}>{sleeperPill.label}</span>
                    ) : null}
                  </p>
                  <p className="nsx-row-sub">
                    {[
                      isSleeper && legacyStatus?.sleeperUsername ? m.connectedAs(legacyStatus.sleeperUsername) : null,
                      count > 0 ? m.imported(count) : CURRENT_SEASON_ONLY.has(provider) ? m.currentOnly : m.withPast,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {isSleeper && sleeperFailed ? (
                    <p className="nsx-msg" data-tone="error" role="alert">
                      {sleeper?.error ? `${m.failedDesc} ${sleeper.error}` : m.failedDesc}
                    </p>
                  ) : null}
                </div>
                {available ? (
                  <div className="nsx-row-action">
                    {isSleeper ? (
                      <>
                        {sleeper?.linked ? (
                          <Link href={SLEEPER_CONNECT_HREF} className="ns-btn-ghost nsx-btn-sm">
                            {t("settings.legacy.reconnect")}
                          </Link>
                        ) : null}
                        {sleeperAction ? (
                          <Link
                            href={sleeperAction.href}
                            className={`${sleeper?.linked && !sleeperFailed ? "ns-btn-ghost" : "ns-btn-primary"} nsx-btn-sm`}
                          >
                            {sleeperActionLabel(sleeperAction.label)}
                          </Link>
                        ) : null}
                      </>
                    ) : (
                      <Link href={`/import?provider=${provider}`} className="ns-btn-ghost nsx-btn-sm">
                        {count > 0 ? m.importMore : m.importAction}
                        <span className="sr-only"> · {label}</span>
                      </Link>
                    )}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>

        {importing ? <p className="nsx-hint" role="status">{t("settings.legacy.activeImportNote")}</p> : null}

        <div className="nsx-actions">
          <button type="button" onClick={() => void loadLegacyStatus()} disabled={busy} className="ns-btn-ghost nsx-btn-sm">
            <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />
            {busy ? t("settings.legacy.refreshing") : t("settings.legacy.refreshStatus")}
          </button>
          {lastUpdatedAt ? (
            <p className="nsx-hint" data-testid="legacy-last-updated">
              {tInterpolate("settings.legacy.lastUpdated", {
                /* When THIS screen last checked, so the device's own clock. formatInTimezone showed US
                   Eastern: it was given no zone, and it knows only North American ones. */
                time: new Intl.DateTimeFormat(language === "es" ? "es-MX" : "en-US", {
                  dateStyle: "short",
                  timeStyle: "short",
                }).format(lastUpdatedAt),
              })}
            </p>
          ) : null}
        </div>
      </section>

      <ImportedLeaguesPanel onCounts={setLeagueCounts} />

      <Link href="/af-legacy" className="nsx-link">
        {m.openLegacy} <ArrowRight aria-hidden="true" />
      </Link>
    </div>
  )
}
