'use client'

import { useEffect, useState } from 'react'

type Tracker = { season: number; canEdit: boolean; note: string; leagues: Array<{ name: string | null; leagueId: string; hordeTakeoverWeek: number | null }> }

export function ZombieTrackerNotes({ universeId, season }: { universeId: string; season?: number }) {
  const base = '/api/zombie-universe/' + encodeURIComponent(universeId) + '/tracker'
  const url = base + (season ? '?season=' + season : '')
  const [tracker, setTracker] = useState<Tracker | null>(null)
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(url, { signal: controller.signal }).then(async res => {
      if (!res.ok) throw new Error()
      const data: Tracker = await res.json()
      setTracker(data)
      setNote(data.note)
    }).catch(() => { if (!controller.signal.aborted) setMessage('Tracker notes are unavailable.') })
    return () => controller.abort()
  }, [url])
  const takeovers = tracker?.leagues.filter(league => league.hordeTakeoverWeek != null) ?? []
  if (!tracker?.canEdit && !tracker?.note && !message && !takeovers.length) return null
  return <section className="rounded-2xl border border-white/15 bg-white/5 p-4">
    {takeovers.length > 0 && <ul aria-label="Horde takeovers" className="mb-3 space-y-2 text-sm font-semibold text-lime-200">
      {takeovers.map(league => <li key={league.leagueId}>{league.name ?? 'Zombie League'} · Horde takeover · Week {league.hordeTakeoverWeek}</li>)}
    </ul>}
    {(tracker?.canEdit || tracker?.note) && <h2 className="font-semibold text-white">Commissioner note</h2>}
    {tracker?.canEdit ? <form className="mt-2 space-y-2" onSubmit={async e => {
      e.preventDefault()
      setSaving(true)
      try {
        const res = await fetch(base + '?season=' + tracker.season, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }),
        })
        if (!res.ok) throw new Error()
        const { note: saved } = await res.json()
        setNote(saved)
        setMessage('Note saved.')
      } catch { setMessage('Could not save the note. Try again.') }
      finally { setSaving(false) }
    }}>
      <textarea aria-label="Commissioner note" className="w-full rounded-lg border border-white/20 bg-black/30 p-2 text-white" maxLength={500} value={note} disabled={saving} onChange={e => setNote(e.target.value)} />
      <button disabled={saving} className="min-h-11 rounded-lg bg-lime-200 px-3 font-semibold text-lime-950">{saving ? 'Saving…' : 'Save note'}</button>
    </form> : <p className="mt-2 whitespace-pre-wrap break-words text-sm text-white/80">{tracker?.note}</p>}
    {message && <p role="status" className="mt-2 text-sm text-white/75">{message}</p>}
  </section>
}
