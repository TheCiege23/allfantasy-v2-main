'use client'

/**
 * Commissioner panel: what the round needs now and what can be put right (BigBrotherCommissionerNow), the league rules,
 * and the engine's own tools and log behind "More tools".
 */

import { useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { BigBrotherCommissionerNow } from './BigBrotherCommissionerNow'
import { BigBrotherRulesEditor } from './BigBrotherRulesEditor'
import type { BigBrotherSpecialtySummary } from './BigBrotherSpecialtyHome'
import { describeBigBrotherAuditEvent } from './bigBrotherCopy'

interface BigBrotherCommissionerPanelProps {
  leagueId: string
  onAction?: () => void
  nominees?: { id: string; name: string }[]
  /** The house as the home screen loaded it; without it only the tools and the rules show. */
  summary?: BigBrotherSpecialtySummary | null
}

const AUTOMATION_ACTIONS = [
  { value: 'auto_nominate', label: 'Run auto-nomination (HOH missed deadline)' },
  { value: 'veto_draw', label: 'Run veto draw' },
  { value: 'veto_decision_timeout', label: 'Veto decision timeout (keep noms, open voting)' },
  { value: 'auto_replacement', label: 'Run auto replacement nominee' },
  { value: 'lock_voting', label: 'Lock voting' },
  { value: 'close_eviction', label: 'Close eviction (tally & announce)' },
] as const

const ADMIN_ACTIONS = [
  { value: 'start_week_one', label: 'Start round 1' },
  { value: 'force_advance_week', label: 'Finish the current step' },
  { value: 'reopen_nominations', label: 'Reopen nominations' },
  { value: 'reopen_veto', label: 'Reopen veto decision' },
  { value: 'extend_vote_window', label: 'Extend vote window' },
  { value: 'resolve_eviction_tie', label: 'Resolve commissioner eviction tie' },
  { value: 'undo_eviction', label: 'Undo the last eviction' },
  { value: 'rerun_vote_tally', label: 'Rerun vote tally (no eviction)' },
  { value: 'force_waiver_release', label: 'Force waiver release (evicted roster)' },
  { value: 'resolve_veto_state', label: 'Resolve veto state (keep noms)' },
  { value: 'replace_inactive_hoh', label: 'Replace inactive HOH (auto-nominate)' },
  { value: 'replace_inactive_veto_decision', label: 'Replace inactive veto decision' },
  { value: 'repair_duplicate_status', label: 'Repair duplicate/invalid phases' },
  { value: 'pause_week', label: 'Pause the game' },
  { value: 'resume_week', label: 'Resume the game' },
] as const

export function BigBrotherCommissionerPanel({ leagueId, onAction, nominees = [], summary = null }: BigBrotherCommissionerPanelProps) {
  const es = useOptionalLanguage().language === 'es'
  const names = summary?.rosterDisplayNames ?? {}
  const evicted = summary?.eligibility?.eliminatedRosterIds ?? []
  const [action, setAction] = useState<string>(AUTOMATION_ACTIONS[0].value)
  const [adminAction, setAdminAction] = useState<string>(ADMIN_ACTIONS[0].value)
  const [adminParams, setAdminParams] = useState<{ minutes?: string; rosterId?: string }>({})
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [audit, setAudit] = useState<{ eventType: string; metadata?: unknown; createdAt: string }[]>([])
  const [auditLoading, setAuditLoading] = useState(false)

  const runAutomation = async () => {
    setRunning(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/automation/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setMessage(`Done: ${(data as { actionTaken?: string }).actionTaken ?? action}`)
        onAction?.()
      } else {
        setMessage(`Error: ${(data as { error?: string }).error ?? res.status}`)
      }
    } catch {
      setMessage('Request failed')
    } finally {
      setRunning(false)
    }
  }

  const runAdminAction = async () => {
    setRunning(true)
    setMessage(null)
    try {
      const params: Record<string, unknown> = {}
      if (adminAction === 'extend_vote_window' && adminParams.minutes) params.minutes = parseInt(adminParams.minutes, 10) || 60
      if (['force_waiver_release','resolve_eviction_tie'].includes(adminAction) && adminParams.rosterId) params.rosterId = adminParams.rosterId.trim()
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: adminAction, params: Object.keys(params).length ? params : undefined }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setMessage((data as { message?: string }).message ?? 'Done')
        onAction?.()
      } else {
        setMessage(`Error: ${(data as { error?: string }).error ?? res.status}`)
      }
    } catch {
      setMessage('Request failed')
    } finally {
      setRunning(false)
    }
  }

  const loadAudit = async () => {
    setAuditLoading(true)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/audit?limit=30`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setAudit((data as { log?: { eventType: string; metadata?: unknown; createdAt: string }[] }).log ?? [])
      }
    } catch {
      setAudit([])
    } finally {
      setAuditLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      {summary ? <BigBrotherCommissionerNow leagueId={leagueId} summary={summary} onAction={onAction} /> : null}

      {/* Rules used to be fixed at creation: this note sent commissioners to a tab that did not exist, then said so. */}
      <BigBrotherRulesEditor leagueId={leagueId} />

      <details className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] p-4" data-testid="bb-more-tools" open={summary ? undefined : true}>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-[var(--text)]">{es ? 'Más herramientas' : 'More tools'}</summary>
        <div className="mt-3 space-y-6">
      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
        <h3 className="text-sm font-medium text-[var(--text)]">Automation</h3>
        <p className="mt-1 text-xs text-[var(--muted)]">Run a single automation step. Use when deadlines have passed or for testing.</p>
        <div className="mt-3">
          <select
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="w-full max-w-full rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-2 text-sm text-[var(--text)] sm:w-auto"
          >
            {AUTOMATION_ACTIONS.map((a: { value: string; label: string }) => (
              <option key={a.value} value={a.value}>{a.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={runAutomation}
            disabled={running}
            className="mt-2 rounded-xl bg-[var(--warn-soft)] px-4 py-2 text-sm text-[var(--warn)] sm:ml-2 sm:mt-0 hover:bg-[var(--warn-soft)] disabled:opacity-50"
          >
            {running ? 'Running…' : 'Run'}
          </button>
        </div>
        {message && <p className="mt-2 text-sm text-[var(--text2)]">{message}</p>}
      </div>

      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
        <h3 className="text-sm font-medium text-[var(--text)]">Admin tools</h3>
        <p className="mt-1 text-xs text-[var(--muted)]">Every correction the game allows. Most of the time you only need the buttons at the top of this page.</p>
        <div className="mt-3">
          <select
            value={adminAction}
            onChange={(e) => setAdminAction(e.target.value)}
            className="w-full max-w-full rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-2 text-sm text-[var(--text)] sm:w-auto"
          >
            {ADMIN_ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>{a.label}</option>
            ))}
          </select>
          {adminAction === 'extend_vote_window' && (
            <input
              type="number"
              min={1}
              max={10080}
              placeholder="Minutes"
              value={adminParams.minutes ?? ''}
              onChange={(e) => setAdminParams((p) => ({ ...p, minutes: e.target.value }))}
              className="ml-2 w-24 rounded-lg border border-[var(--line)] bg-[var(--chip)] px-2 py-2 text-sm text-[var(--text)]"
            />
          )}
          {adminAction === 'resolve_eviction_tie' && <label className="ml-2 text-sm text-[var(--text)]">Evict tied nominee
            <select aria-label="Evict tied nominee" value={adminParams.rosterId ?? ''} onChange={e => setAdminParams(p => ({...p, rosterId: e.target.value}))} className="ml-2 min-h-11 rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-2">
              <option value="">Choose nominee</option>{nominees.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </label>}
          {adminAction === 'force_waiver_release' && (
            <label className="ml-2 text-sm text-[var(--text)]">Evicted team
              <select aria-label="Evicted team" value={adminParams.rosterId ?? ''} onChange={(e) => setAdminParams((p) => ({ ...p, rosterId: e.target.value }))} className="ml-2 min-h-11 rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-2">
                <option value="">Choose a team</option>{evicted.map((id) => <option key={id} value={id}>{names[id] ?? 'A houseguest'}</option>)}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={runAdminAction}
            disabled={running}
            className="ml-2 rounded-xl bg-[var(--bad-soft)] px-4 py-2 text-sm text-[var(--bad)] hover:bg-[var(--bad-soft)] disabled:opacity-50"
          >
            {running ? 'Running…' : 'Run admin'}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
        <h3 className="text-sm font-medium text-[var(--text)]">Audit log</h3>
        <p className="mt-1 text-xs text-[var(--muted)]">Recent Big Brother events (phase transitions, noms, veto, eviction, jury).</p>
        <button
          type="button"
          onClick={loadAudit}
          disabled={auditLoading}
          className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-1.5 text-xs text-[var(--text)] hover:bg-[var(--chip)] disabled:opacity-50"
        >
          {auditLoading ? 'Loading…' : 'Load audit log'}
        </button>
        {audit.length > 0 && (
          <ul className="mt-2 max-h-48 overflow-y-auto text-xs text-[var(--text2)]">
            {audit.map((e, i) => {
              const { title, detail } = describeBigBrotherAuditEvent({ eventType: e.eventType, metadata: e.metadata }, names)
              return <li key={i} className="py-1"><b>{title}</b>{detail ? ` · ${detail}` : ''} · {new Date(e.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</li>
            })}
          </ul>
        )}
      </div>
        </div>
      </details>
    </div>
  )
}
