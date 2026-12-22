'use client'

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useState } from 'react'
import type { InventoryView } from '@/lib/live-draft-engine/commissionerInventory'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'

const button = 'rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-3 py-2 text-sm font-medium text-cyan-100 disabled:opacity-50'
const field = 'w-20 rounded-lg border border-white/20 bg-slate-950 px-2 py-2 text-white'

function inventoryError(status: number, message: string, es: boolean) {
  if (!es) return message || 'Reload inventory and try again.'
  if (status === 401) return 'Inicia sesión para continuar.'
  if (status === 403) return 'Se requieren permisos de comisionado.'
  switch (message) {
    case 'Inventory is available only before an eligible native draft starts.':
      return 'Solo puedes configurar el inventario antes de iniciar un draft nativo compatible.'
    case 'This board manages its own inventory.':
      return 'Este tablero gestiona su propio inventario.'
    case 'Choose between one copy and the number of teams.':
      return 'Elige entre una copia y el número de equipos.'
    case 'Enter a whole FAAB amount within the available balance.':
      return 'Introduce una cantidad entera de FAAB que no supere el saldo disponible.'
    case 'Duplicate or unavailable asset. Reload inventory.':
    case 'Inventory is unavailable or already claimed.':
      return 'Hay activos duplicados o no disponibles. Vuelve a cargar el inventario.'
    default:
      return status === 409 ? 'El draft cambió. Vuelve a cargar el inventario antes de guardar.' :
        'Vuelve a cargar el inventario e inténtalo de nuevo.'
  }
}

export function DraftInventorySettings({ leagueId, onSaved }: { leagueId: string; onSaved?: () => void }) {
  const [view, setView] = useState<InventoryView>()
  const es = useOptionalLanguage().language === 'es'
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
      if (!response.ok) { setMessage(inventoryError(response.status, result.error, es)); return }
      setView(result)
      setRemoveUnavailable(false)
      if (save) { setMessage(es ? 'Inventario guardado.' : 'Inventory saved.'); onSaved?.() }
    } catch { setMessage(es ? 'Error de conexión. Vuelve a cargar el inventario para comprobar los cambios.' : 'Could not reach the draft. Reload inventory to check the saved settings.') }
    finally { setBusy(false) }
  }
  return (
    <details className="rounded-xl border border-white/15 bg-slate-900/60 p-3 text-sm text-slate-200"
      onToggle={e => { if (e.currentTarget.open && !view && !busy) void load(false) }}>
      <summary className="cursor-pointer font-semibold text-white">{es ? 'Copias de jugadores y activos de dispersión' : 'Player copies and dispersal assets'}</summary>
      {view && <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); void load(true) }}>
        <label className="flex items-center justify-between gap-2">{es ? 'Copias por jugador' : 'Copies per player'}
          <input type="number" required min={1} max={view.teams} step={1} className={field}
            disabled={busy} value={view.copies || ''} onChange={e => { setMessage(''); setView({ ...view, copies: Number(e.target.value) }) }} />
        </label>
        <p className="text-xs text-slate-300">{es ? 'Cada equipo puede seleccionar al mismo jugador una sola vez. La configuración se bloquea al iniciar el draft.' : 'Each team can draft a player once. Settings lock when the draft starts.'}</p>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-medium text-white">{es ? 'Activos de dispersión' : 'Dispersal assets'}</legend>
          <p className="text-xs text-slate-300">{!view.canDisperse ? (es ? 'Este formato no permite transferencias de activos.' : 'This format does not support asset transfers.') :
            view.options.length ? (es ? 'Seleccionar activos activa la dispersión. Los equipos pueden elegir selecciones futuras o FAAB de otro equipo. Las transferencias se completan cuando el draft está listo.' : 'Selecting assets enables dispersal. Teams can draft another team’s future pick or FAAB. Transfers settle when the draft is ready.') :
            (es ? 'Estos equipos no tienen selecciones futuras ni saldos de FAAB disponibles.' : 'No eligible future picks or FAAB balances are available for these teams.')}</p>
          {view.unavailable > 0 && <label className="block text-amber-200">
            <input type="checkbox" required checked={removeUnavailable} onChange={e => setRemoveUnavailable(e.target.checked)} /> {es ? 'Eliminar activos no disponibles al guardar (' + view.unavailable + ')' : 'Remove ' + view.unavailable + ' unavailable assets on save'}
          </label>}
          <div className="max-h-56 overflow-y-auto">
            {view.options.map((o, i) => {
              const label = es ? o.labelEs ?? o.label : o.label
              function change(patch: Partial<typeof o>) {
                setMessage('')
                setView(current => current && ({ ...current, options: current.options.map((v, j) => i === j ? { ...v, ...patch } : v) }))
              }
              return <div key={o.key} className="flex items-center justify-between gap-2 border-b border-white/10 py-2">
                <label className="flex items-center gap-2"><input type="checkbox" checked={o.selected}
                  onChange={e => change({ selected: e.target.checked, amount: o.amount ?? o.max })} />
                  {label}{o.max != null && (es ? ' (hasta ' : ' (up to ') + o.max + ')'}
                </label>
                {o.selected && o.max != null && <input className={field} type="number" required min={1} step={1} max={o.max}
                  aria-label={es ? 'Cantidad de ' + label : label + ' amount'} value={o.amount || ''} onChange={e => change({ amount: Number(e.target.value) })} />}
              </div>
            })}
          </div>
        </fieldset>
        <button disabled={busy} className={button} type="submit">{es ? 'Guardar inventario' : 'Save inventory'}</button>
      </form>}
      <button type="button" disabled={busy} className="mt-2 text-xs text-cyan-200 underline" onClick={() => void load(false)}>
        {busy ? (es ? 'Actualizando…' : 'Updating…') : (es ? 'Volver a cargar el inventario' : 'Reload inventory')}
      </button>
      <p role="status" className="text-sm">{message}</p>
    </details>
  )
}

export function DispersalChoices({ session, leagueId, refresh, canDraft, offline }: {
  session: DraftSessionSnapshot; leagueId: string; refresh: () => Promise<boolean>; canDraft: boolean; offline: boolean
}) {
  const es = useOptionalLanguage().language === 'es'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const turn = session.currentPick
  const team = (id: string) => session.slotOrder.find(s => s.rosterId === id)?.displayName || (es ? 'Equipo' : 'Team')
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
      if (!res.ok) setError(es ? 'Activo no disponible. Revisa el tablero.' : (await res.json()).error || 'Asset unavailable.')
    } catch { setError(es ? 'Revisa el tablero antes de volver a intentarlo.' : 'Check the board before trying again.') }
    finally {
      try { await refresh() }
      catch { setError(es ? 'Vuelve a cargar el tablero.' : 'Reload the board.') }
      finally { setBusy(false) }
    }
  }
  return <details className="rounded-xl border border-cyan-300/30 bg-slate-950 p-3 text-sm text-white">
    <summary className="cursor-pointer">{es ? 'Activos de dispersión disponibles' : 'Available dispersal assets'} ({session.dispersalAssets?.length})</summary>
    <div className="mt-2 flex max-h-44 flex-wrap gap-2 overflow-y-auto">
      {session.dispersalAssets?.map(lot => <button key={lot.id} className={button} type="button"
        disabled={busy || !turn || (!canDraft && !offline) || lot.sourceRosterId === turn?.rosterId}
        onClick={() => void claim(lot.id, lot.name)}>
        {es ? 'Seleccionar ' + (lot.nameEs ?? lot.name) + ' de' : 'Draft ' + lot.name + ' from'} {team(lot.sourceRosterId)}
        {lot.originalRosterId && lot.originalRosterId !== lot.sourceRosterId && (es ? ' · del equipo original ' : ' · originally ') + team(lot.originalRosterId)}
      </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
  </details>
}
