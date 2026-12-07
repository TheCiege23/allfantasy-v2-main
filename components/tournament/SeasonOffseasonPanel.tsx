'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { SeasonOffseasonView } from '@/lib/tournament/seasonRenewalRecords'

export function SeasonOffseasonPanel({ tournamentId, initial, isOwner }: {
  tournamentId: string
  initial: SeasonOffseasonView
  isOwner: boolean
}) {
  const [view, setView] = useState(initial)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const hub = '/tournament-hub/' + encodeURIComponent(tournamentId)
  const nextYear = view.champion.season + 1
  const renewal = Boolean(view.archiveId)

  async function confirm() {
    if (!confirmed || busy || !isOwner || view.successorId) return
    setError('')
    setBusy(true)
    try {
      const action = view.archiveId
        ? { action: 'prepare_next_season', archiveId: view.archiveId, confirmed: true }
        : { action: 'enter_offseason', decisionId: view.decisionId, reportId: view.reportId, confirmed: true }
      const response = await fetch('/api/tournament/' + encodeURIComponent(tournamentId) + '/season-offseason', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'The change could not be saved.')
      setView(result)
      setConfirmed(false)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="mx-auto max-w-6xl space-y-4 px-4 py-6 text-white" aria-labelledby="tournament-offseason-heading">
    <h2 className="text-2xl font-semibold" id="tournament-offseason-heading">Tournament offseason</h2>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="space-y-2 rounded-xl border border-amber-300/30 bg-slate-950 p-4">
        <p className="text-sm font-semibold text-amber-200">{view.champion.season} Tournament Champion</p>
        <p className="break-words text-xl font-semibold">{view.champion.name}</p>
        <Link className="inline-flex min-h-11 items-center text-cyan-200 underline" href={hub + '?reportId=' + encodeURIComponent(view.reportId) + '#standings-report-archive'}>View final standings</Link>
      </div>
      <div className="space-y-3 rounded-xl border border-white/15 bg-slate-950 p-4">
        {view.successorId ? <>
          <h3 className="font-semibold">{nextYear} setup created</h3>
          <p className="text-sm text-slate-300">Review the new calendar and invite returning managers when registration opens.</p>
          <Link className="inline-flex min-h-11 items-center text-cyan-200 underline" href={'/tournament-hub/' + encodeURIComponent(view.successorId)}>Open {nextYear} setup</Link>
        </> : <>
          <h3 className="font-semibold">{renewal ? 'Review next season' : 'Review season close'}</h3>
          <p className="text-sm text-slate-300">{renewal
            ? 'Start a private draft plan with the same format and rules. Set new scoring and draft dates before publishing. Managers join by invitation.'
            : 'Record the winner and final standings in the season archive.'}</p>
          {isOwner && <>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
              {renewal ? 'I’ve reviewed what carries forward.' : 'I’ve reviewed the winner and final standings.'}
            </label>
            <button type="button" disabled={busy || !confirmed} onClick={() => void confirm()} className="min-h-11 rounded-lg bg-cyan-200 px-4 font-semibold text-slate-950 disabled:opacity-40">
              {busy ? 'Saving…' : renewal ? 'Create ' + nextYear + ' setup' : 'Enter offseason'}
            </button>
          </>}
        </>}
        {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
      </div>
    </div>
  </section>
}
