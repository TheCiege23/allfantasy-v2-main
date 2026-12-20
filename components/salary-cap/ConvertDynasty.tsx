'use client'
import { useState } from 'react'

type Preview = {
  version: string
  maxYears: number
  picks: { round: number; currentOwnerId: string; pickSeason: number }[]
  rows: { rosterId: string; playerId: string; teamName?: string; playerName?: string; salary: number; years: number }[]
}

export function ConvertDynasty({ leagueId }: { leagueId: string }) {
  const [cap, setCap] = useState(250)
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(confirm: boolean) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/convert', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cap, confirm, version: preview?.version, rows: preview?.rows }),
      })
      const data = await res.json()
      if (!res.ok) setError(data.error)
      else if (data.saved) window.location.reload()
      else setPreview(data)
    } catch { setError('Refresh the league to verify whether the change saved.') }
    finally { setBusy(false) }
  }
  return <details className="rounded-xl border border-[var(--line)] p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Convert dynasty to salary cap</summary>
    <p className="my-3">Standard dynasty only. Keep your rosters, picks and history. Review each salary and contract length before applying this permanent change.</p>
    <label>Team cap ($) <input className="w-24 rounded bg-black/20 p-2" type="number" min={10} max={100000} value={cap}
      onChange={e => { setCap(Number(e.target.value)); setPreview(undefined) }} /></label>
    <button className="mx-2 rounded border p-2" type="button" disabled={busy} onClick={() => submit(false)}>Preview rosters</button>
    {preview && <>
      <p className="my-3">{preview.picks.length} picks retained. Starting values are $1 for one season. Edit them before converting.</p>
      {Array.from(new Set(preview.rows.map(p => p.rosterId))).map(id => {
        const total = preview.rows.filter(p => p.rosterId === id).reduce((n,p) => n + p.salary, 0)
        return <fieldset key={id} className="my-3"><legend className="break-all">Team {preview.rows.find(p => p.rosterId === id)?.teamName || id} · ${total} committed · ${cap - total} remaining</legend>
          {preview.rows.map((row,i) => row.rosterId === id && <div key={row.playerId} className="flex flex-wrap items-center gap-2 py-1">
            <span className="grow break-all">{row.playerName || row.playerId}</span>
            {(['salary','years'] as const).map(field => <label key={field}>{field} <input type="number" min={1} max={field === 'years' ? preview.maxYears : cap}
              className="w-20 rounded bg-black/20 p-2" value={row[field]}
              onChange={e => setPreview({ ...preview, rows: preview.rows.map((r,j) => i === j ? { ...r, [field]: Number(e.target.value) } : r) })} /></label>)}
          </div>)}
        </fieldset>
      })}
      <button type="button" disabled={busy} className="rounded border p-3" onClick={() => submit(true)}>Apply contracts and convert league</button>
    </>}
    {error && <p className="mt-2" role="alert">{error}</p>}
  </details>
}
