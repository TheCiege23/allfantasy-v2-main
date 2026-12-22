'use client'

import { useState } from 'react'
import type { InventoryView } from '@/lib/live-draft-engine/commissionerInventory'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'

const button = 'rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-3 py-2 text-sm font-medium text-cyan-100 disabled:opacity-50'
const field = 'w-20 rounded-lg border border-white/20 bg-slate-950 px-2 py-2 text-white'

export function DraftInventorySettings({ leagueId, onSaved }: { leagueId: string; onSaved?: () => void }) {
  const [view, setView] = useState<InventoryView>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [removeUnavailable, setRemoveUnavailable] = useState(false)
  async function load(save: boolean) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/draft/inventory', {
        method: save ? 'PUT' : 'GET', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: save && view ? JSON.stringify({
          sessionId: view.sessionId, version: view.version, copies: view.copies,
          selections: view.options.filter(o => o.selected).map(o => ({ key: o.key, amount: o.amount })),
        }) : undefined,
      })
      const result = await response.json()
      if (!response.ok) { setMessage(result.error || 'Reload inventory and try again.'); return }
      setView(result)
      setRemoveUnavailable(false)
      if (save) { setMessage('Inventory saved.'); onSaved?.() }
    } catch { setMessage('Could not reach the draft. Reload inventory to check the saved settings.') }
    finally { setBusy(false) }
  }
  return (
    <details className="rounded-xl border border-white/15 bg-slate-900/60 p-3 text-sm text-slate-200"
      onToggle={e => { if (e.currentTarget.open && !view && !busy) void load(false) }}>
      <summary className="cursor-pointer font-semibold text-white">Player copies and dispersal assets</summary>
      {view && <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); void load(true) }}>
        <label className="flex items-center justify-between gap-2">Copies per player
          <input type="number" required min={1} max={view.teams} step={1} className={field}
            value={view.copies || ''} onChange={e => { setMessage(''); setView({ ...view, copies: Number(e.target.value) }) }} />
        </label>
        <p className="text-xs text-slate-300">Each team can draft a player once. Settings lock when the draft starts.</p>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-medium text-white">Dispersal assets</legend>
          <p className="text-xs text-slate-300">{!view.canDisperse ? 'This format does not support asset transfers.' :
            view.options.length ? 'Selecting assets enables dispersal. Teams can draft another team’s future pick or FAAB. Transfers settle when the draft is ready.' :
            'No eligible future picks or FAAB balances are available for these teams.'}</p>
          {view.unavailable > 0 && <label className="block text-amber-200">
            <input type="checkbox" required checked={removeUnavailable} onChange={e => setRemoveUnavailable(e.target.checked)} /> Remove {view.unavailable} unavailable assets on save
          </label>}
          <div className="max-h-56 overflow-y-auto">
            {view.options.map((o, i) => {
              function change(patch: Partial<typeof o>) {
                setMessage('')
                setView(current => current && ({ ...current, options: current.options.map((v, j) => i === j ? { ...v, ...patch } : v) }))
              }
              return <div key={o.key} className="flex items-center justify-between gap-2 border-b border-white/10 py-2">
                <label className="flex items-center gap-2"><input type="checkbox" checked={o.selected}
                  onChange={e => change({ selected: e.target.checked, amount: o.amount ?? o.max })} />
                  {o.label}{o.max != null && ' (up to ' + o.max + ')'}
                </label>
                {o.selected && o.max != null && <input className={field} type="number" required min={1} step={1} max={o.max}
                  aria-label={o.label + ' amount'} value={o.amount || ''} onChange={e => change({ amount: Number(e.target.value) })} />}
              </div>
            })}
          </div>
        </fieldset>
        <button disabled={busy} className={button} type="submit">Save inventory</button>
      </form>}
      <button type="button" disabled={busy} className="mt-2 text-xs text-cyan-200 underline" onClick={() => void load(false)}>
        {busy ? 'Updating…' : 'Reload inventory'}
      </button>
      <p role="status" className="text-sm">{message}</p>
    </details>
  )
}

export function DispersalChoices({ session, leagueId, refresh, canDraft, offline }: {
  session: DraftSessionSnapshot; leagueId: string; refresh: () => Promise<boolean>; canDraft: boolean; offline: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const turn = session.currentPick
  const team = (id: string) => session.slotOrder.find(s => s.rosterId === id)?.displayName || 'Team'
  async function claim(id: string, name: string) {
    if (!turn || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/draft/pick', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: id, playerName: name, position: 'ASSET', assetType: 'dispersal_asset',
          source: offline ? 'commissioner' : 'user', rosterId: turn.rosterId, expectedOverall: turn.overall }),
      })
      if (!res.ok) setError((await res.json()).error || 'Asset unavailable.')
    } catch { setError('Check the board before trying again.') }
    finally { await refresh(); setBusy(false) }
  }
  return <details className="rounded-xl border border-cyan-300/30 bg-slate-950 p-3 text-sm text-white">
    <summary className="cursor-pointer">Available dispersal assets ({session.dispersalAssets?.length})</summary>
    <div className="mt-2 flex max-h-44 flex-wrap gap-2 overflow-y-auto">
      {session.dispersalAssets?.map(lot => <button key={lot.id} className={button} type="button"
        disabled={busy || !turn || (!canDraft && !offline) || lot.sourceRosterId === turn?.rosterId}
        onClick={() => void claim(lot.id, lot.name)}>
        Draft {lot.name} from {team(lot.sourceRosterId)}
        {lot.originalRosterId && lot.originalRosterId !== lot.sourceRosterId && ' · originally ' + team(lot.originalRosterId)}
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
  </details>
}
