'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

type ImportedLeague = { id: string; name: string | null; platform: string; sport: string; season: number | null; leagueSize: number | null }
const describe = (league: ImportedLeague) => [league.name, league.platform, league.season, league.leagueSize ? league.leagueSize + ' teams' : null].filter(Boolean).join(' · ')

export function ConnectC2CImports() {
  const [imports, setImports] = useState<ImportedLeague[] | null>(null)
  const [proId, setProId] = useState('')
  const [collegeId, setCollegeId] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/leagues/import/c2c-connect', { signal: controller.signal, cache: 'no-store' })
      .then(async (r) => { if (!r.ok) throw new Error(); return r.json() })
      .then((r) => setImports(r.imports))
      .catch(() => { if (!controller.signal.aborted) setMessage('Could not load your imported leagues.') })
    return () => controller.abort()
  }, [])
  const pro = imports?.filter((league) => league.sport === 'NFL' || league.sport === 'NBA') ?? []
  const selectedSport = pro.find((league) => league.id === proId)?.sport
  const college = imports?.filter((league) => league.sport === (selectedSport === 'NFL' ? 'NCAAF' : selectedSport === 'NBA' ? 'NCAAB' : '')) ?? []
  async function connect() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/leagues/import/c2c-connect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proId, collegeId }),
      })
      const result = await response.json()
      if (!response.ok) throw Error(result.error ?? 'Could not connect your imports.')
      setConnected(result.proLeagueId)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not connect your imports.')
    } finally {
      setBusy(false)
    }
  }
  const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 px-2 text-sm'
  return <section className="space-y-3 rounded-2xl border border-cyan-400/30 p-4">
    <h2 className="font-semibold">Connect imported leagues</h2>
    <p className="text-sm text-white/70">Open both leagues in one workspace, keep every source team, then assign College teams in Franchise standings.</p>
    {connected ? <Link className="inline-flex min-h-11 items-center text-cyan-200 underline" href={`/league/${encodeURIComponent(connected)}?tab=standings`}>Open Franchise standings</Link> :
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm">Pro import
          <select className={field} value={proId} disabled={busy} onChange={(event) => { setProId(event.target.value); setCollegeId('') }}>
            <option value="">{imports ? 'Choose a Pro league' : 'Loading imports…'}</option>
            {pro.map((league) => <option value={league.id} key={league.id}>{describe(league)}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-sm">College import
          <select className={field} value={collegeId} disabled={!proId || busy} onChange={(event) => setCollegeId(event.target.value)}>
            <option value="">Choose a College league</option>
            {college.map((league) => <option value={league.id} key={league.id}>{describe(league)}</option>)}
          </select>
        </label>
        <button type="button" disabled={busy || !proId || !collegeId} onClick={() => void connect()}
          className="min-h-11 justify-self-start rounded-lg bg-cyan-700 px-4 font-semibold disabled:opacity-40">
          {busy ? 'Connecting…' : 'Connect both leagues'}
        </button>
        {imports && imports.length === 0 && <Link className="self-center text-sm text-cyan-200 underline" href="/import">Import a league first</Link>}
      </div>}
    <p role="status" className="text-sm text-white/80">{message}</p>
  </section>
}
