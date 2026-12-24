"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { RefreshCw, ExternalLink, Search } from "lucide-react"
import { RetryNotice } from "./RetryNotice"
import { useOptionalLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { importsScreenMessages } from "./moreScreensMessages"
import { isImportProviderAvailable } from "@/lib/league-import/provider-ui-config"
import type { ImportProvider } from "@/lib/league-import/types"

/**
 * The real per-league list for the "League Imports" tab.
 *
 * Source: GET /api/league/list (getDashboardLeagueListForUser) — merges native +
 * imported + Sleeper + legacy leagues into one normalized array. Only the two
 * genuinely-backed row actions are offered: Open (link) and Resync
 * (POST /api/leagues/import/resync — imported leagues only). There is no
 * member-level archive/disconnect endpoint, so those reference actions are
 * intentionally omitted. See memory `settings-panels-data-backing`.
 */

const IMPORT_PLATFORMS = new Set(["sleeper", "espn", "yahoo", "mfl", "fleaflicker", "fantrax"])

type LeagueRow = {
  id: string
  name?: string
  platform?: string
  platformLeagueId?: string | null
  season?: string | number | null
  teamCount?: number | null
  leagueSize?: number | null
  scoring?: string | null
  leagueType?: string | null
  syncStatus?: string | null
  lastSyncedAt?: string | null
  userRole?: string | null
  navigationLeagueId?: string | null
  hasUnifiedRecord?: boolean | null
  /** Still only what somebody pasted from Yahoo, so nothing refreshes it until Yahoo is connected. */
  pasted?: object | null
}

function platformLabel(p?: string): string {
  const map: Record<string, string> = {
    sleeper: "Sleeper", espn: "ESPN", yahoo: "Yahoo", mfl: "MFL",
    fleaflicker: "Fleaflicker", fantrax: "Fantrax", allfantasy: "AllFantasy", native: "AllFantasy",
  }
  return map[(p ?? "").toLowerCase()] ?? (p ? p[0]!.toUpperCase() + p.slice(1) : "—")
}

/** `label` is a translation key. */
function syncPill({ syncStatus, pasted }: LeagueRow): { label: string; tone?: "accent" | "danger" | "ok" } {
  if (pasted) return { label: "settings.importedLeagues.pasted" }
  const s = (syncStatus ?? "").toLowerCase()
  if (s === "syncing" || s === "pending" || s === "importing")
    return { label: "settings.importedLeagues.syncing", tone: "accent" }
  if (s === "error" || s === "failed") return { label: "settings.importedLeagues.syncError", tone: "danger" }
  return { label: "settings.importedLeagues.active", tone: "ok" }
}

/** Accounts with hundreds of leagues exist (557 measured); the first screenful, then all on request. */
const FIRST_ROWS = 12

/**
 * What the Resync button shows. The route answers 200 only once the refresh has COMPLETED and
 * advanced the league's freshness — it never queues — so success is "Synced", not the "Queued" this
 * used to say. Every refusal carries a sentence saying why (already refreshing, data preserved but
 * the refresh did not finish, not authorized), which used to collapse into a bare "Failed".
 */
type ResyncState = { kind: "busy" } | { kind: "done" } | { kind: "locked" } | { kind: "error"; message: string }

/** Translation keys for the Resync button's label in each state. */
const RESYNC_LABEL: Record<ResyncState["kind"], string> = {
  busy: "settings.importedLeagues.syncing",
  done: "settings.importedLeagues.synced",
  locked: "settings.importedLeagues.alreadySyncing",
  error: "settings.leagues.retry",
}

type Interpolate = (key: string, vars?: Record<string, string | number | undefined>) => string

function relTime(iso: string | null | undefined, tInterpolate: Interpolate): string {
  if (!iso) return ""
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return ""
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000))
  if (mins < 1) return tInterpolate("settings.importedLeagues.justNow")
  if (mins < 60) return tInterpolate("settings.importedLeagues.minutesAgo", { count: mins })
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return tInterpolate("settings.importedLeagues.hoursAgo", { count: hrs })
  return tInterpolate("settings.importedLeagues.daysAgo", { count: Math.round(hrs / 24) })
}

/** `onCounts`: how many leagues each platform has, for the rows above this list. Pass a stable function. */
export function ImportedLeaguesPanel({ onCounts }: { onCounts?: (byPlatform: Record<string, number>) => void } = {}) {
  // Optional: this panel is rendered on its own in tests, outside any LanguageProviderClient.
  const { t, tInterpolate } = useOptionalLanguage()
  const m = useMessages(importsScreenMessages)
  const [expanded, setExpanded] = useState(false)
  const [leagues, setLeagues] = useState<LeagueRow[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState("")
  const [platform, setPlatform] = useState("all")
  const [resyncing, setResyncing] = useState<Record<string, ResyncState>>({})

  // Set true on mount (not only at init) so a StrictMode remount does not leave it false.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /* A loader the "Try again" button can call — this was a one-shot effect whose only recovery was a reload. */
  const loadLeagues = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    // `?summary=1` drops only `settings` and `rosters` (≈94% of a 5.28 MB response for 557 leagues,
    // measured in the route) — neither is read here.
    const data = await fetch("/api/league/list?summary=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    if (!mounted.current) return
    if (data && Array.isArray(data.leagues)) setLeagues(data.leagues as LeagueRow[])
    else {
      // Not "No leagues imported yet" — the list did not load; that is a different message.
      setLeagues([])
      setFailed(true)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void loadLeagues()
  }, [loadLeagues])

  useEffect(() => {
    if (!onCounts || !leagues) return
    const counts: Record<string, number> = {}
    for (const l of leagues) {
      const key = (l.platform ?? "").toLowerCase()
      if (key) counts[key] = (counts[key] ?? 0) + 1
    }
    onCounts(counts)
  }, [leagues, onCounts])

  const platforms = useMemo(() => {
    const set = new Set<string>()
    ;(leagues ?? []).forEach((l) => l.platform && set.add(l.platform.toLowerCase()))
    return Array.from(set)
  }, [leagues])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (leagues ?? []).filter((l) => {
      if (platform !== "all" && (l.platform ?? "").toLowerCase() !== platform) return false
      if (q && !(l.name ?? "").toLowerCase().includes(q)) return false
      return true
    })
  }, [leagues, query, platform])

  async function resync(l: LeagueRow) {
    if (!l.platformLeagueId || !l.platform) return
    const set = (state: ResyncState | null) =>
      setResyncing((r) => {
        const next = { ...r }
        if (state) next[l.id] = state
        else delete next[l.id]
        return next
      })
    set({ kind: "busy" })
    let outcome: ResyncState
    try {
      const res = await fetch("/api/leagues/import/resync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: l.platform, sourceId: l.platformLeagueId }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: unknown }
      if (res.ok && data.ok !== false) {
        outcome = { kind: "done" }
        // The refresh finished, so the row is current now — not whatever the list said on load.
        setLeagues((prev) =>
          (prev ?? []).map((row) =>
            row.id === l.id ? { ...row, syncStatus: "active", lastSyncedAt: new Date().toISOString() } : row,
          ),
        )
      } else if (res.status === 409) {
        outcome = { kind: "locked" }
      } else {
        outcome = {
          kind: "error",
          message:
            typeof data.error === "string" && data.error ? data.error : t("settings.importedLeagues.syncFailed"),
        }
      }
    } catch {
      outcome = { kind: "error", message: t("settings.networkFailure") }
    }
    set(outcome)
    // A success or "already syncing" settles back to the plain button; an error stays until retried.
    if (outcome.kind !== "error") window.setTimeout(() => set(null), 4000)
  }

  // Only leagues with a live native backing are resyncable. Historical career-board
  // snapshots (from /api/league/list) carry a platformLeagueId but no navigation/unified
  // record — resyncing those would re-import and materialize a native league from what the
  // user sees as read-only history, so they're excluded.
  //
  // ⚠ AND ONLY ON A PROVIDER THAT IS CURRENTLY AVAILABLE. The resync route refuses anything
  // `isImportProviderAvailable` rejects ("Import from yahoo is not available."), so a Yahoo league
  // showed a Resync button that failed every time. Same predicate as the route, so they cannot drift.
  const canResync = (l: LeagueRow) =>
    Boolean(l.platformLeagueId) &&
    IMPORT_PLATFORMS.has((l.platform ?? "").toLowerCase()) &&
    isImportProviderAvailable((l.platform ?? "").toLowerCase() as ImportProvider) &&
    (Boolean(l.navigationLeagueId) || l.hasUnifiedRecord === true)

  const shown = expanded || filtered.length <= FIRST_ROWS ? filtered : filtered.slice(0, FIRST_ROWS)
  const total = (leagues ?? []).length

  return (
    <section className="nsx-panel nsx-stack" aria-labelledby="imported-leagues-title">
      <div className="nsx-panel-head">
        <div className="nsx-panel-copy">
          <h3 id="imported-leagues-title" className="nsx-panel-title">{m.yourLeagues}</h3>
        </div>
        {total > 0 ? <span className="nsx-count">{total}</span> : null}
      </div>

      {/* One or two leagues need no search box. */}
      {total > 3 || platforms.length > 1 ? (
        <div className="nsx-actions" style={{ flexWrap: "nowrap" }}>
          <div className="nsx-field-wrap" style={{ flex: 1, minWidth: 0 }}>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: "var(--muted)" }}
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("settings.importedLeagues.searchPlaceholder")}
              aria-label={t("settings.leagues.search")}
              type="search"
              className="nsx-field"
              style={{ paddingLeft: 36 }}
            />
          </div>
          {platforms.length > 1 ? (
            <select
              aria-label={t("settings.importedLeagues.filterPlatform")}
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="nsx-field"
              data-fit="true"
              style={{ maxWidth: "46%" }}
            >
              <option value="all">{t("settings.importedLeagues.allPlatforms")}</option>
              {platforms.map((p) => (
                <option key={p} value={p}>{platformLabel(p)}</option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <p className="nsx-msg" role="status">{t("settings.importedLeagues.loading")}</p>
      ) : failed ? (
        <RetryNotice
          message={t("settings.importedLeagues.loadFailed")}
          onRetry={() => void loadLeagues()}
          testId="imported-leagues-retry"
        />
      ) : filtered.length === 0 ? (
        <p className="nsx-msg">
          {total === 0 ? t("settings.importedLeagues.emptyNone") : t("settings.importedLeagues.emptyFiltered")}
        </p>
      ) : (
        <>
          <ul className="nsx-rows">
            {shown.map((l) => {
              // A sync status only means something for an IMPORTED league. A native AllFantasy league has
              // nothing to sync, and the pill's "Active" default read as an import that was fine.
              const imported = IMPORT_PLATFORMS.has((l.platform ?? "").toLowerCase())
              const pill = imported ? syncPill(l) : null
              const managers = l.teamCount ?? l.leagueSize
              const meta = [
                platformLabel(l.platform),
                managers ? tInterpolate("settings.importedLeagues.managers", { count: managers }) : null,
                l.leagueType || l.scoring,
                l.season,
              ]
                .filter(Boolean)
                .join(" · ")
              const openHref = l.navigationLeagueId ? `/league/${l.navigationLeagueId}` : "/dashboard"
              const rs = resyncing[l.id]
              return (
                <li key={l.id} className="nsx-row" data-inline={l.pasted || canResync(l) ? undefined : "true"}>
                  <span className="nsx-row-icon" aria-hidden="true">{(l.name ?? "?").slice(0, 2).toUpperCase()}</span>
                  <div className="nsx-row-copy">
                    <p className="nsx-row-title">
                      <span>{l.name ?? t("settings.importedLeagues.untitled")}</span>
                      {pill ? <span className="nsx-pill" data-tone={pill.tone}>{t(pill.label)}</span> : null}
                    </p>
                    <p className="nsx-row-sub">
                      {meta}
                      {l.lastSyncedAt ? (
                        <>
                          {" · "}
                          <span>{relTime(l.lastSyncedAt, tInterpolate)}</span>
                        </>
                      ) : null}
                    </p>
                    {rs?.kind === "error" ? (
                      <p className="nsx-msg" data-tone="error" role="alert" data-testid={`resync-error-${l.id}`}>
                        {rs.message}
                      </p>
                    ) : null}
                  </div>
                  {/*
                    12px between Open and Resync on touch: a thumb that lands just left of Resync hits
                    Open, which navigates away from Settings.
                  */}
                  <div className="nsx-row-action [@media(pointer:coarse)]:!gap-3">
                    <Link href={openHref} className="ns-btn-ghost nsx-btn-sm">
                      <ExternalLink aria-hidden="true" /> {t("settings.importedLeagues.open")}
                    </Link>
                    {l.pasted ? (
                      <Link
                        href={`/core/sync?league=${encodeURIComponent(l.navigationLeagueId || l.id)}`}
                        className="ns-btn-ghost nsx-btn-sm"
                      >
                        {t("settings.importedLeagues.connect")}
                      </Link>
                    ) : canResync(l) ? (
                      <button
                        type="button"
                        onClick={() => void resync(l)}
                        disabled={rs?.kind === "busy"}
                        aria-live="polite"
                        className="ns-btn-ghost nsx-btn-sm"
                      >
                        <RefreshCw className={rs?.kind === "busy" ? "animate-spin" : undefined} aria-hidden="true" />
                        {rs ? t(RESYNC_LABEL[rs.kind]) : t("settings.importedLeagues.resync")}
                      </button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
          {shown.length < filtered.length ? (
            <button type="button" className="ns-btn-ghost" onClick={() => setExpanded(true)} data-testid="imported-leagues-show-all">
              {m.showAll(filtered.length)}
            </button>
          ) : null}
        </>
      )}
    </section>
  )
}
