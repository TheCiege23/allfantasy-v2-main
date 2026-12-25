'use client'

import { useState } from 'react'
import { takeoverItems, takeoverItemLabel } from '@/lib/zombie/importedTakeoverInput'
import type { readImportedTakeover } from '@/lib/zombie/importedTakeover'

type Review = NonNullable<Awaited<ReturnType<typeof readImportedTakeover>>>
const field = 'min-h-11 rounded-lg border border-white/20 bg-slate-950 px-3 py-2'
const button = 'inline-flex min-h-11 items-center rounded-lg bg-lime-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-50'

export function ZombieImportedTakeover({ leagueId, season, review, onComplete }: {
  leagueId: string
  season: number
  review: Review
  onComplete: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState<number | null>(null)

  async function submit(form: FormData) {
    if (busy || complete != null) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/competition-tracker', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'takeover', season, reason: form.get('reason'), lastSettledWeek: Number(form.get('lastSettledWeek')),
          confirmed: form.get('confirmed') === 'on', confirmSchedule: form.get('confirmSchedule') === 'on',
          ...(form.get('confirmCommissioner') === 'on' ? { confirmCommissioner: true } : {}),
          teams: review.teams.map(({ rosterId }) => ({
            rosterId, role: form.get(rosterId + '-role'), ambushes: Number(form.get(rosterId + '-ambushes')),
            revealed: form.get(rosterId + '-revealed') === 'on',
            items: Object.fromEntries(takeoverItems.map(item => [item, Number(form.get(rosterId + '-' + item))])),
          })),
        }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setComplete(result.firstWeek)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The takeover could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  if (complete != null) return <section className="rounded-xl border border-lime-400/25 bg-slate-900 p-4">
    <p role="status" className="mb-3 font-bold text-lime-200">AllFantasy takes over in Week {complete}.</p>
    <button className={button} onClick={onComplete}>Refresh Tracker</button>
  </section>

  return <section className="rounded-xl border border-lime-400/25 bg-slate-900 p-4">
    <h2 className="text-lg font-bold">Move the outbreak to AllFantasy</h2>
    {review.blocker ? <p className="mt-2 text-sm text-amber-200">{review.blocker}</p> :
      <details className="mt-3">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">Review roles, inventory and ambushes</summary>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit(new FormData(event.currentTarget)) }}>
          <p className="text-sm text-slate-300">Enter unused inventory and remaining ambushes from the last settled week. AllFantasy takes over at the next scoring period. Final provider results stay in your league history. A hidden Whisperer remains hidden unless you mark them as revealed.</p>
          <label className="grid gap-1 sm:max-w-xs">Last settled week<input className={field} name="lastSettledWeek" type="number" min="0" max="51" required defaultValue={review.lastSettledWeek ?? undefined} /></label>
          {review.teams.map(team => <fieldset key={team.rosterId} className="rounded-xl border border-white/15 p-3">
            <legend className="px-1 font-bold">{team.name}</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="grid gap-1">Role<select className={field} name={team.rosterId + '-role'} required defaultValue="">
                <option value="" disabled>Choose current role</option>
                <option>Survivor</option><option>Zombie</option><option>Whisperer</option>
              </select></label>
              <label className="grid gap-1">Ambushes remaining<input className={field} name={team.rosterId + '-ambushes'} type="number" min="0" max="30" required defaultValue="0" /></label>
              <label className="flex min-h-11 items-center gap-2"><input name={team.rosterId + '-revealed'} type="checkbox" /> Whisperer already revealed</label>
            </div>
            <details className="mt-2"><summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Unused inventory</summary>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {takeoverItems.map(item => <label className="grid gap-1 text-sm" key={item}>{takeoverItemLabel(item)}
                  <input className={field} name={team.rosterId + '-' + item} type="number" min="0" max="30" required defaultValue="0" />
                </label>)}
              </div>
            </details>
          </fieldset>)}
          <label className="grid gap-1">Verification note<textarea className={field} name="reason" minLength={8} maxLength={500} required /></label>
          <label className="flex min-h-11 items-center gap-2"><input name="confirmSchedule" type="checkbox" /> Use round-robin matchups for any missing regular-season weeks.</label>
          <label className="flex min-h-11 items-center gap-2"><input name="confirmed" type="checkbox" required /> I verified every team and approve the handoff at the next week’s kickoff.</label>
          {review.confirmCommissionerOn ? <label className="flex min-h-11 items-center gap-2"><input name="confirmCommissioner" type="checkbox" required /> I’m the commissioner of this league on {review.confirmCommissionerOn}.</label> : null}
          {error && <p role="alert" className="text-rose-200">{error}</p>}
          <button className={button} disabled={busy}>{busy ? 'Saving…' : 'Confirm Zombie takeover'}</button>
        </form>
      </details>}
  </section>
}
