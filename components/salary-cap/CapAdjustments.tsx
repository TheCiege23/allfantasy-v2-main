'use client'

import { useState } from 'react'
import { formatCapMoney } from '@/lib/salary-cap/capMoney'
import type { SalaryCapSummary } from './types'

/** Commissioner charges and credits. Every manager sees the list; only the commissioner can add or undo one. */
export function CapAdjustments({ summary, leagueId, onUpdated }: {
  summary: SalaryCapSummary
  leagueId: string
  onUpdated?: () => void
}) {
  const rows = summary.adjustments ?? []
  const teams = summary.leagueTeams ?? []
  const canEdit = !!summary.canEditRules && teams.length > 0
  const season = summary.league?.capYear ?? summary.ledger?.capYear ?? new Date().getFullYear()
  const blank = () => ({ requestId: crypto.randomUUID(), rosterId: '', credit: false, amount: '', capYear: season, reason: '' })
  const [draft, setDraft] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  if (!rows.length && !canEdit) return null

  // A changed form is a new request; an unchanged one retried after a lost reply is the same one.
  const set = (change: Partial<ReturnType<typeof blank>>) => {
    setMessage(null)
    setDraft(prev => ({ ...prev, ...change, requestId: crypto.randomUUID() }))
  }
  const amount = Number(draft.amount)
  const ready = draft.rosterId && Number.isInteger(amount) && amount > 0 && draft.reason.trim().length >= 3

  async function send(method: 'POST' | 'DELETE', body: Record<string, unknown>, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/salary-cap/adjustment`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) return setMessage({ text: result.error ?? 'That change was not saved. Try again.', bad: true })
      if (method === 'POST') setDraft(blank())
      setMessage({ text: done })
      onUpdated?.()
    } catch {
      setMessage({ text: 'Could not confirm the change. Try again; it will not be applied twice.', bad: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-4 p-4 sm:p-6" aria-labelledby="cap-adjustments" data-testid="cap-adjustments">
      <h3 id="cap-adjustments">Commissioner adjustments</h3>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map(row => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--surface2)] px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 basis-52">
                <strong className="break-words text-[var(--text)]">{row.teamName}</strong>
                <span className="block break-words text-[var(--text2)]">{row.reason}</span>
              </span>
              <span className="text-[var(--text)]">
                <span className="tabular-nums">{row.amount > 0 ? `${formatCapMoney(row.amount)} charge` : `${formatCapMoney(-row.amount)} credit`}</span>{' '}
                <span className="tabular-nums">· {row.capYear}</span>
              </span>
              {canEdit && row.capYear >= season ? (
                <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-[var(--line2)] px-4 text-sm font-semibold text-[var(--text)] disabled:opacity-50"
                  aria-label={`Undo ${row.teamName} ${row.capYear} adjustment`}
                  onClick={() => void send('DELETE', { adjustmentId: row.id }, 'Adjustment undone.')}>Undo</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-[var(--text2)]">None this season. Use one to charge or credit a team’s cap. The whole league can see it and your reason.</p>}
      {canEdit ? (
        <form className="cap-filters" onSubmit={event => {
          event.preventDefault()
          if (ready && !busy) void send('POST', { requestId: draft.requestId, rosterId: draft.rosterId, amount: draft.credit ? -amount : amount,
            capYear: draft.capYear, reason: draft.reason.trim() }, 'Adjustment saved.')
        }}>
          <label>Team
            <select value={draft.rosterId} disabled={busy} onChange={e => set({ rosterId: e.target.value })}>
              <option value="">Choose a team</option>
              {teams.map(t => <option key={t.rosterId} value={t.rosterId}>{t.teamName}</option>)}
            </select>
          </label>
          <label>Type
            <select value={draft.credit ? 'credit' : 'charge'} disabled={busy} onChange={e => set({ credit: e.target.value === 'credit' })}>
              <option value="charge">Charge (uses space)</option>
              <option value="credit">Credit (adds space)</option>
            </select>
          </label>
          <label>Amount ($)
            <input type="number" inputMode="numeric" min={1} step={1} value={draft.amount} disabled={busy} onChange={e => set({ amount: e.target.value })} />
          </label>
          <label>Season
            <select value={draft.capYear} disabled={busy} onChange={e => set({ capYear: Number(e.target.value) })}>
              {Array.from({ length: 5 }, (_, i) => <option key={i} value={season + i}>{season + i}</option>)}
            </select>
          </label>
          <label>Reason
            <input type="text" maxLength={200} value={draft.reason} placeholder="Missed lineup, Week 4" disabled={busy} onChange={e => set({ reason: e.target.value })} />
          </label>
          <button className="cap-action" type="submit" disabled={busy || !ready}>{busy ? 'Saving…' : 'Save adjustment'}</button>
        </form>
      ) : null}
      {message ? <p role={message.bad ? 'alert' : 'status'} className={`text-sm ${message.bad ? 'text-[var(--bad)]' : 'text-[var(--good)]'}`}>{message.text}</p> : null}
    </section>
  )
}
