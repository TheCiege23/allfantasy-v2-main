'use client'

import { useState } from 'react'
import { capFlags, capNumbers, futureDrafts } from '@/lib/salary-cap/configPatch'
import type { SalaryCapSummary } from './types'

export function SalaryCapSettingsEditor({ leagueId, config, onSaved }: {
  leagueId: string; config: SalaryCapSummary['config']; onSaved: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const field = 'min-h-11 w-full rounded-lg border border-[var(--line)] bg-[var(--surface2)] px-3 text-[var(--text)]'
  if (!editing) return <div className="mb-4">
    <button type="button" className={field} onClick={() => { setEditing(true); setMessage('') }}>Edit rules (commissioner)</button>
    {message && <p role="status">{message}</p>}
  </div>
  return <form className="mb-6 space-y-4 text-sm" onSubmit={async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const patch: Record<string, unknown> = {}
    for (const key of Object.keys(capNumbers) as (keyof typeof capNumbers)[]) {
      const value = form.get(key) === '' ? null : Number(form.get(key))
      if (value !== (config[key] ?? null)) patch[key] = value
    }
    for (const key of Object.keys(capFlags) as (keyof typeof capFlags)[]) {
      if (form.has(key) !== Boolean(config[key])) patch[key] = form.has(key)
    }
    if (form.get('futureDraftType') !== config.futureDraftType) patch.futureDraftType = form.get('futureDraftType')
    if (!Object.keys(patch).length) { setEditing(false); return }
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/config', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      if (!response.ok) throw Error((await response.json()).error || 'Could not save rules.')
      setMessage('Rules saved.')
      setEditing(false)
      onSaved()
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save rules.') }
    finally { setBusy(false) }
  }}>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
      {(Object.keys(capNumbers) as (keyof typeof capNumbers)[]).map(key => {
        const [label, min, max] = capNumbers[key]
        return <label key={key}>{label}<input name={key} type="number" className={field} min={min} max={max}
          step={key.includes('Percent') ? 'any' : 1} required={key !== 'capFloorAmount'} defaultValue={config[key] ?? ''} /></label>
      })}
      <label>Future draft<select name="futureDraftType" className={field} defaultValue={config.futureDraftType}>
        {futureDrafts.map(type => <option value={type} key={type}>{type.replace('_', ' ')}</option>)}
      </select></label>
      {(Object.keys(capFlags) as (keyof typeof capFlags)[]).map(key =>
        <label key={key} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" name={key} defaultChecked={config[key]} />{capFlags[key]}</label>)}
    </fieldset>
    {message && <p role="alert">{message}</p>}
    <div className="flex gap-3">
      <button disabled={busy} className="min-h-11 rounded-lg bg-[var(--accent)] px-4 font-semibold text-black">{busy ? 'Saving…' : 'Save rules'}</button>
      <button disabled={busy} type="button" className="min-h-11 px-3" onClick={() => { setEditing(false); setMessage('') }}>Cancel</button>
    </div>
  </form>
}
