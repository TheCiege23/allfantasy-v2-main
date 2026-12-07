'use client'

/**
 * 11c — `/league/[leagueId]/commissioner/integrity`.
 *
 * Rebuilt in place against the existing, already-live API. `GET` on this route
 * has always returned `{ settings, openFlags, recentDismissed, stats }` and this
 * page previously used two of those four keys: it dropped `settings` entirely
 * (so the right rail did not exist) and dropped `evidenceJson` from each flag
 * (so a commissioner was asked to rule on an accusation with the evidence
 * withheld). Both are now rendered. No new endpoint, no new route.
 *
 * ⚠ THE DISCLOSURE BANNER HAS NO DISMISS AND MUST NOT GET ONE. Handoff build
 * rule 1. "Chat is never read" is the claim this entire feature's credibility
 * rests on, and a one-time tooltip is not where you put the sentence that stops
 * a league revolt. It is also true: both engines open with an explicit privacy
 * comment and read only trades, lineup snapshots and standings.
 *
 * ⚠ THE PAGE RELOADS AFTER EVERY WRITE. Dismissals and escalations move a flag
 * between the two tabs and change the header counts; re-fetching is cheaper than
 * keeping three derived lists in sync locally, and it means the counts can never
 * disagree with the list under them.
 */

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { useEntitlement } from '@/hooks/useEntitlement'
import IntegrityFlagCard, { type IntegrityFlagRow } from '@/components/commish/IntegrityFlagCard'
import IntegritySettings, { type IntegritySettingsValue } from '@/components/commish/IntegritySettings'
import TradeHistoryReview from '@/components/commish/TradeHistoryReview'
import type { IntegrityCoverage, IntegrityScanStatus } from '@/lib/integrity/coverage'
import type { CollusionValuation } from '@/lib/integrity/collusionValuationCoverage'
import '@/components/core-app/af-core.css'
import '@/components/core-app/af-commish.css'

type IntegrityPayload = {
  canReview?: boolean
  coverage?: IntegrityCoverage
  collusionValuation?: CollusionValuation | null
  settings?: IntegritySettingsValue
  openFlags?: IntegrityFlagRow[]
  recentDismissed?: IntegrityFlagRow[]
  recentEscalated?: IntegrityFlagRow[]
  stats?: {
    totalFlagsAllTime?: number
    openCollusion?: number
    openTanking?: number
    lastCollusionScanAt?: string | null
    lastTankingScanAt?: string | null
  }
  error?: string
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }

function coverageText(kind: 'collusion' | 'tanking', status: IntegrityScanStatus, lastScannedAt: string | null): string {
  if (status === 'unsupported') {
    return kind === 'collusion'
      ? 'Unavailable for this league. Trades are scanned in leagues run on AllFantasy and in leagues imported from Sleeper.'
      : 'Unavailable for this league. Lineups are scanned in leagues run on AllFantasy and in leagues imported from Sleeper.'
  }
  if (status === 'disabled') return 'Monitoring is off.'
  if (status === 'never_scanned') return 'Enabled; no completed scan recorded yet.'
  return `Last scan: ${lastScannedAt ? new Date(lastScannedAt).toLocaleString() : 'time unavailable'}. This does not prove every event was checked.`
}

/**
 * Most severe first, then most recent. Matches the ranking principle 11a uses
 * for the cross-league queue: what a commissioner should look at next is decided
 * by severity, never by insertion order.
 */
function rankFlags(rows: IntegrityFlagRow[]): IntegrityFlagRow[] {
  return [...rows].sort((a, b) => {
    const sa = SEVERITY_RANK[a.severity?.trim().toLowerCase() ?? ''] ?? 2
    const sb = SEVERITY_RANK[b.severity?.trim().toLowerCase() ?? ''] ?? 2
    if (sa !== sb) return sa - sb
    return Date.parse(b.createdAt) - Date.parse(a.createdAt)
  })
}

export default function CommissionerIntegrityPage() {
  const params = useParams<{ leagueId: string }>() ?? ({} as { leagueId: string })
  const leagueId = params.leagueId
  const router = useRouter()
  const { hasAccess, loading: entLoading, upgradePath } = useEntitlement('commissioner_integrity_monitoring')
  const ok = hasAccess('commissioner_integrity_monitoring')

  const [tab, setTab] = useState<'open' | 'reviewed' | 'trades'>('open')
  const [payload, setPayload] = useState<IntegrityPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!ok) return
    setLoading(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/integrity`, { cache: 'no-store' })
      const json = (await res.json().catch(() => ({}))) as IntegrityPayload
      if (!res.ok) throw new Error(json.error ?? 'Failed to load')
      setPayload(json)
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Load failed')
    } finally {
      setLoading(false)
    }
  }, [leagueId, ok])

  useEffect(() => {
    void load()
  }, [load])

  /*
   * An alert links to `?flag=<id>`. Once the flags load, open the tab that holds it, scroll it into
   * view and highlight it, so the commissioner lands on the flag they were told about rather than a
   * list. Read from `location` rather than `useSearchParams` so the page needs no Suspense boundary.
   * Runs once per arrival: a later reload after acting on a flag must not yank the scroll back.
   */
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [coverageOpen, setCoverageOpen] = useState(false)
  useEffect(() => {
    if (!settingsOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen])

  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [linkHandled, setLinkHandled] = useState(false)
  useEffect(() => {
    if (linkHandled || !payload) return
    setLinkHandled(true)
    const wanted = new URLSearchParams(window.location.search).get('flag')
    if (!wanted) return
    const inOpen = payload.openFlags?.some((f) => f.id === wanted)
    const inReviewed = [...(payload.recentDismissed ?? []), ...(payload.recentEscalated ?? [])].some((f) => f.id === wanted)
    if (!inOpen && !inReviewed) {
      toast.message('That flag is no longer in this list. It may have been reviewed already.')
      return
    }
    setTab(inOpen ? 'open' : 'reviewed')
    setHighlightId(wanted)
    requestAnimationFrame(() => {
      document.getElementById(`integrity-flag-${wanted}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }, [payload, linkHandled])

  const patchFlag = async (flag: IntegrityFlagRow, status: 'dismissed' | 'escalated') => {
    setBusy(true)
    try {
      const res = await fetch(
        `/api/leagues/${encodeURIComponent(leagueId)}/integrity/flags/${encodeURIComponent(flag.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      )
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(json.error ?? 'Update failed')
      toast.success(status === 'dismissed' ? 'Dismissed — written to the audit log.' : 'Escalated.')
      await load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  const setSeverity = async (flag: IntegrityFlagRow, severity: 'low' | 'medium' | 'high') => {
    setBusy(true)
    try {
      const res = await fetch(
        `/api/leagues/${encodeURIComponent(leagueId)}/integrity/flags/${encodeURIComponent(flag.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ severity }),
        },
      )
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) throw new Error(json.error ?? 'Update failed')
      toast.success(`Rated ${severity}.`)
      await load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  const saveSettings = async (next: Record<string, unknown>) => {
    setSaving(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/integrity`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      })
      const json = (await res.json().catch(() => ({}))) as { settings?: IntegritySettingsValue; error?: string }
      if (!res.ok) throw new Error(json.error ?? 'Save failed')
      if (json.settings) setPayload((p) => (p ? { ...p, settings: json.settings } : p))
      toast.success('Integrity settings saved.')
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const openFlags = useMemo(() => rankFlags(payload?.openFlags ?? []), [payload])
  const reviewed = useMemo(
    () => rankFlags([...(payload?.recentDismissed ?? []), ...(payload?.recentEscalated ?? [])]),
    [payload],
  )
  const list = tab === 'open' ? openFlags : tab === 'reviewed' ? reviewed : []

  const openCollusion = payload?.stats?.openCollusion ?? 0
  const openTanking = payload?.stats?.openTanking ?? 0

  if (entLoading) {
    return (
      <div className="af-core af-cm-shell">
        <div className="af-cm-content">
          <p className="af-cm-sub">Loading…</p>
        </div>
      </div>
    )
  }

  if (!ok) {
    return (
      <div className="af-core af-cm-shell">
        <div className="af-cm-content" style={{ maxWidth: 520 }}>
          <h1 className="af-cm-title">Integrity</h1>
          <p className="af-cm-sub" style={{ marginTop: 8 }}>
            Requires AF Commissioner — integrity monitoring entitlement.
          </p>
          <Link href={upgradePath} className="af-cm-foot-link" style={{ display: 'inline-block', marginTop: 14 }}>
            Upgrade →
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="af-core af-cm-shell af-cm-integrity">
      <div className="af-cm-content">
        <header className="af-cm-head">
          <div className="af-cm-head-titles">
            <h1 className="af-cm-title">Integrity</h1>
            <span className="af-cm-sub">League integrity monitor</span>
          </div>
          <div className="af-cm-head-actions">
            {/*
              The aggregate chip is the one place `--bad` is allowed on this page:
              the per-flag cards stay neutral at medium severity, but "there are
              three unresolved integrity questions in your league" is a single
              fact and it should be impossible to walk past.
            */}
            {openCollusion + openTanking > 0 ? (
              <span className="af-cm-headchip af-num" data-tone="bad">
                {openCollusion} open trade or transaction flags &middot; {openTanking} open tanking
              </span>
            ) : (
              <span className="af-cm-headchip af-num">
                <span className="af-cm-headchip-dot" aria-hidden />
                No open flags on file
              </span>
            )}
            {/*
              Below 1100px the settings rail would otherwise fall to the foot of the page, under
              every flag. This opens it as a sheet instead; on desktop the rail sits beside the list
              and this button is hidden.
            */}
            <button
              type="button"
              className="af-cm-settings-btn"
              aria-expanded={settingsOpen}
              aria-controls="integrity-settings"
              onClick={() => setSettingsOpen(true)}
            >
              <span aria-hidden>⚙</span> Settings
            </button>
            <Link href={`/league/${leagueId}`} className="af-cm-sub">
              ← Back to league
            </Link>
          </div>
        </header>

        <div className="af-cm-body">
          <main>
            {/* Permanent. See the header note. */}
            <div className="af-cm-disclosure">
              <span className="af-cm-disclosure-mark" aria-hidden>
                ◆
              </span>
              <span>
                Signals use trade and lineup data. Transaction scans also look for repeat transfers and waiver handoffs where transaction history is available. Chat is never read.
              </span>
              <button
                type="button"
                className="af-cm-help"
                style={{ marginLeft: 'auto' }}
                title="Detection reads trades, weekly lineup snapshots and standings only. Neither engine has access to league chat or direct messages."
                aria-label="How integrity detection works"
              >
                ?
              </button>
            </div>

            {/*
              On a phone the coverage detail folds to one tappable line so the first screen shows
              flags. The disclosure banner above does NOT fold — it is permanent by rule.
            */}
            {payload?.coverage && (
              <div className="af-cm-disclosure af-cm-coverage" data-testid="integrity-coverage" style={{ display: 'block' }}>
                <button
                  type="button"
                  className="af-cm-coverage-toggle"
                  aria-expanded={coverageOpen}
                  onClick={() => setCoverageOpen((o) => !o)}
                >
                  <strong>Detection coverage</strong>
                  <span aria-hidden>{coverageOpen ? '▴' : '▾'}</span>
                </button>
                <div className="af-cm-coverage-body" data-open={coverageOpen ? 'true' : 'false'}>
                  <p>Collusion: {coverageText('collusion', payload.coverage.collusion.status, payload.coverage.collusion.lastScannedAt)}</p>
                  {payload.collusionValuation?.status === 'unavailable' && (
                    <p>Latest trade valuation unavailable. {payload.collusionValuation.reason}</p>
                  )}
                  <p>Tanking: {coverageText('tanking', payload.coverage.tanking.status, payload.coverage.tanking.lastScannedAt)}</p>
                  {payload.canReview === false && <p>Co-commissioners can view flags and settings. The league owner reviews flags and changes settings.</p>}
                </div>
              </div>
            )}

            <div className="af-cm-flagcard-tags af-cm-tabs" style={{ marginBottom: 14 }}>
              <button
                type="button"
                className="af-cm-seg-btn"
                aria-pressed={tab === 'open'}
                onClick={() => setTab('open')}
              >
                Open flags ({openFlags.length})
              </button>
              <button
                type="button"
                className="af-cm-seg-btn"
                aria-pressed={tab === 'reviewed'}
                onClick={() => setTab('reviewed')}
              >
                Reviewed ({reviewed.length})
              </button>
              <button
                type="button"
                className="af-cm-seg-btn"
                aria-pressed={tab === 'trades'}
                onClick={() => setTab('trades')}
              >
                Trade history
              </button>
            </div>

            {tab === 'trades' ? (
              <TradeHistoryReview leagueId={leagueId} canPost={payload?.canReview !== false} />
            ) : loading ? (
              <p className="af-cm-sub">Loading flags…</p>
            ) : list.length === 0 ? (
              <p className="af-cm-empty">
                {tab === 'open'
                  ? 'No open flags on file. Check detection coverage above before treating this as a clean scan.'
                  : 'No recently reviewed flags.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {list.map((f) => (
                  <IntegrityFlagCard
                    key={f.id}
                    flag={f}
                    leagueId={payload?.canReview !== false ? leagueId : undefined}
                    highlighted={f.id === highlightId}
                    busy={busy}
                    onEscalate={tab === 'open' && payload?.canReview !== false ? (flag) => void patchFlag(flag, 'escalated') : undefined}
                    onDismiss={tab === 'open' && payload?.canReview !== false ? (flag) => void patchFlag(flag, 'dismissed') : undefined}
                    onSetSeverity={
                      tab === 'open' && payload?.canReview !== false
                        ? (flag, severity) => void setSeverity(flag, severity)
                        : undefined
                    }
                    /*
                     * Messaging is the league chat's job, not a second composer
                     * built here. Routing to it keeps one send path — the same
                     * reason 11a's "Send @everyone" is an entry point into the
                     * broadcast flow rather than a reimplementation of it.
                     *
                     * Deep-links straight to the chat tab. `/app/league/*` is now
                     * only a redirect shim to `/league/*`, so pointing there cost
                     * an extra hop and landed on the league home rather than the
                     * conversation the commissioner was told to start.
                     */
                    onMessage={
                      tab === 'open'
                        ? () => router.push(`/league/${encodeURIComponent(leagueId)}?view=league_chat`)
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
          </main>

          {settingsOpen ? (
            <div className="af-cm-sheet-backdrop" aria-hidden onClick={() => setSettingsOpen(false)} />
          ) : null}
          <aside
            id="integrity-settings"
            className="af-cm-rail"
            data-open={settingsOpen ? 'true' : 'false'}
            aria-label="Integrity settings"
          >
            <div className="af-cm-sheet-head">
              <span className="af-cm-sheet-title">Integrity settings</span>
              <button type="button" className="af-cm-sheet-close" onClick={() => setSettingsOpen(false)}>
                Done
              </button>
            </div>
            {payload?.settings ? (
              <IntegritySettings value={payload.settings} saving={saving} readOnly={payload.canReview === false} onSave={saveSettings} leagueId={leagueId} />
            ) : loading ? (
              <p className="af-cm-sub">Loading settings…</p>
            ) : (
              <p className="af-cm-empty">Settings unavailable.</p>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
