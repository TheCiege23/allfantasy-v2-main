'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Archive, ArrowRight, CheckCircle2, CircleAlert, RefreshCw } from 'lucide-react'
import { ZombieImportedTakeover } from './ZombieImportedTakeover'
import type { readCompetitionTracker } from '@/lib/league/competitionTracker'

type Tracker = NonNullable<Awaited<ReturnType<typeof readCompetitionTracker>>>
type Mode = 'close' | 'reopen' | 'linkZombie' | 'snapshot'
const control = 'min-h-11 rounded-lg border border-white/20 bg-slate-950 px-3 py-2 text-sm'
const action = 'inline-flex min-h-11 items-center gap-2 rounded-lg bg-lime-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-50'
const muted = 'text-sm text-slate-300'
const statusText = { horde: 'Horde takeover', season: 'Season complete', phase: 'Phase complete', commissioner: 'Competition closed' }

export function CompetitionTracker({ leagueId }: { leagueId: string }) {
  const endpoint = '/api/leagues/' + encodeURIComponent(leagueId) + '/competition-tracker'
  const [tracker, setTracker] = useState<Tracker | null>(null)
  const [history, setHistory] = useState(false)
  const [mine, setMine] = useState(false)
  const [sort, setSort] = useState<'record' | 'points' | 'name'>('record')
  const [mode, setMode] = useState<Mode | null>(null)
  const [importIds, setImportIds] = useState<string[]>([])
  const [universeChoice, setUniverseChoice] = useState('')
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const request = new AbortController()
    setError('')
    fetch(endpoint, { signal: request.signal, cache: 'no-store' })
      .then(async response => {
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error)
        if (!request.signal.aborted) setTracker(payload)
      })
      .catch(error => { if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'The tracker could not load.') })
    return () => request.abort()
  }, [endpoint, revision])

  async function save(form: FormData) {
    if (!mode || !tracker || busy) return
    const reason = String(form.get('reason') ?? '')
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: mode, season: tracker.season, reason, confirmed: form.get('confirmed') === 'on',
          universeId: form.get('universe'), universeName: form.get('universeName') ?? undefined, leagueIds: [leagueId, ...importIds],
          week: Number(form.get('week')), survivors: Number(form.get('survivors')), zombies: Number(form.get('zombies')),
          hordeConfirmed: form.get('hordeConfirmed') === 'on',
        }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setMode(null)
      setImportIds([])
      refresh(value => value + 1)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  if (!tracker) return <div className="p-6 text-white" role={error ? 'alert' : 'status'}>{error || 'Loading competition tracker…'}
    {error && <button className={control + ' ml-3'} onClick={() => refresh(value => value + 1)}>Retry</button>}
  </div>
  const here = tracker.boards.find(board => board.id === leagueId)
  const active = tracker.boards.filter(board => !board.status.suppressed)
  const closed = tracker.boards.filter(board => board.status.suppressed)
  const visible = (history ? closed : active).filter(board => !mine || board.id === leagueId)
  const rows = tracker.standings.filter(row => row.leagueId === leagueId).sort((left, right) =>
    sort === 'name' ? left.teamName.localeCompare(right.teamName) : sort === 'points' ? right.pointsFor - left.pointsFor : right.wins - left.wins || right.pointsFor - left.pointsFor)

  return <section aria-label="Competition tracker" className="mx-auto w-full max-w-6xl space-y-6 p-4 text-white md:p-8">
    <header className="rounded-2xl border border-lime-300/20 bg-gradient-to-br from-[#19291d] to-[#101621] p-5 sm:p-7">
      <span className="text-xs font-semibold uppercase tracking-widest text-lime-300">{tracker.season} · Competition tracker</span>
      <h1 className="mt-2 text-3xl font-black sm:text-4xl">{tracker.name}</h1>
      <p className="mt-2 text-slate-200">{active.length} in play · {closed.length} finished</p>
      <div className="mt-5 flex flex-wrap gap-2">
        {tracker.standingsHref && <Link className={action} href={tracker.standingsHref}>Open standings <ArrowRight size={16} /></Link>}
        {tracker.canLinkZombie && <button className={control} onClick={() => setMode('linkZombie')}>Connect existing leagues</button>}
        {tracker.canManage && tracker.kind === 'league' && <Link className={control} href="/commissioner-os/networks">Manage league network</Link>}
        {tracker.canManage && tracker.kind === 'league' && <Link className={control} href="/tournament-hub/new">Connect tournament leagues</Link>}
        {tracker.canEditSnapshot && <button className={control} onClick={() => setMode('snapshot')}>Publish outbreak snapshot</button>}
        {tracker.canManage && here?.status.canClose && <button className={control} onClick={() => setMode('close')}>Review closure</button>}
        {tracker.canManage && here?.status.cause === 'commissioner' && !here.status.correctionHeld &&
          <button className={control} onClick={() => setMode('reopen')}>Reopen competition</button>}
        <button className={control} aria-label="Refresh tracker" onClick={() => refresh(value => value + 1)}><RefreshCw size={17} /></button>
      </div>
    </header>

    {error && <p className="rounded-lg bg-rose-950 p-3 text-rose-100" role="alert">{error}</p>}
    {mode && <form aria-label="Review competition change" className="space-y-4 rounded-xl border border-white/20 bg-slate-900 p-4"
      onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)) }}>
      <h2 className="text-lg font-bold">{{ close: 'Close competition', reopen: 'Reopen competition', linkZombie: 'Connect imported Zombie leagues', snapshot: 'Publish verified outbreak totals' }[mode]}</h2>
      {mode === 'close' && <>
        <p className={muted}>Routine inactivity, lineup and waiver reminders stop here. Results and correction history remain available. {here?.source.imported ? 'The provider league stays on its host.' : 'AllFantasy locks roster moves until the competition is reopened.'}</p>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="confirmed" required /> I’ve verified this league’s competition is finished.</label>
      </>}
      {mode === 'linkZombie' ? <>
        <p className={muted}>Attach eligible imports in this season and sport. The provider keeps hosting matchups while the commissioner verifies outbreak totals.</p>
        <label className="grid gap-2">Zombie Universe<select name="universe" className={control} value={universeChoice} onChange={event => setUniverseChoice(event.target.value)}>
          <option value="">Create a Universe</option>
          {tracker.eligibleUniverses.map(universe => <option value={universe.id} key={universe.id}>{universe.name}</option>)}
        </select></label>
        {!universeChoice && <label className="grid gap-1">Universe name<input name="universeName" className={control} maxLength={100} required /></label>}
        <fieldset className="space-y-1"><legend className="font-semibold">Also connect</legend>
          {tracker.eligibleImports.map(league => <label key={league.id} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={importIds.includes(league.id)} onChange={event => {
              const selected = event.currentTarget.checked
              setImportIds(previous => selected ? [...previous, league.id] : previous.filter(id => id !== league.id))
            }} />{league.name} · {league.platform}
          </label>)}
        </fieldset>
      </> : <>
        {mode === 'snapshot' && <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1">Settled week<input className={control} type="number" name="week" min="1" max="52" required /></label>
          <label className="grid gap-1">Survivors<input className={control} type="number" name="survivors" min="0" required /></label>
          <label className="grid gap-1">Zombies<input className={control} type="number" name="zombies" min="0" required /></label>
        </div>}
        {mode === 'snapshot' && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="hordeConfirmed" /> Confirm Horde takeover</label>}
        <label className="grid gap-1">Reason<textarea className={control} name="reason" required minLength={8} maxLength={500} /></label>
      </>}
      <div className="flex flex-wrap gap-2">
        <button className={action} disabled={busy}>{busy ? 'Saving…' : { close: 'Confirm closure', reopen: 'Reopen', linkZombie: 'Connect leagues', snapshot: 'Publish snapshot' }[mode]}</button>
        <button className={control} disabled={busy} type="button" onClick={() => { setMode(null); setError('') }}>Cancel</button>
      </div>
    </form>}

    {tracker.takeover && <ZombieImportedTakeover leagueId={leagueId} season={tracker.season} review={tracker.takeover} onComplete={() => refresh(value => value + 1)} />}

    {tracker.rounds.length > 0 && <section className="space-y-3" aria-label="Drafts and advancement">
      <h2 className="text-lg font-bold">Drafts and advancement</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        {tracker.rounds.map(round => {
          const slots = tracker.phases.filter(phase => phase.round === round.roundNumber)
          const my = slots.filter(phase => phase.myStatuses.length)
          return <article className="rounded-xl border border-white/15 bg-slate-900 p-4" key={round.roundNumber}>
            <p className="text-xs text-lime-300">{round.roundType === 'bubble' ? 'Bubble' : 'Round ' + round.roundNumber} · {round.status}</p>
            <h3 className="mt-1 font-bold">{round.roundLabel}</h3>
            <p className={muted}>{slots.length ? slots.filter(slot => slot.linked).length + ' of ' + slots.length + ' leagues linked' : round.roundType === 'bubble' ? 'Qualification stage' : 'No leagues assigned yet'}</p>
            {tracker.canManage && slots.some(slot => slot.advancing > 0) && <p className={muted}>
              {slots.reduce((total, slot) => total + slot.awaitingLeague, 0)} advancing entries awaiting a linked league
            </p>}
            {my.map(slot => <p className="mt-2 text-sm text-white" key={slot.id}>{slot.name} · {slot.myStatuses.join(', ')}</p>)}
          </article>
        })}
      </div>
    </section>}

    <div className="flex gap-2" aria-label="League status filter">
      <button className={control} aria-pressed={!history} onClick={() => setHistory(false)}>In play · {active.length}</button>
      <button className={control} aria-pressed={mine} onClick={() => setMine(value => !value)}>Current league</button>
      <button className={control} aria-pressed={history} onClick={() => setHistory(true)}><Archive className="mr-2 inline" size={16} />History · {closed.length}</button>
    </div>
    {!visible.length && <p className={muted}>{history ? 'No leagues have finished yet.' : 'All connected leagues are finished.'}</p>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {visible.map(board => <article className="space-y-3 rounded-xl border border-white/15 bg-[#121b29] p-4" key={board.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-300">{board.sport} · {board.source.label}{board.pairRole ? ' · ' + (board.pairRole === 'college' ? 'College' : 'Pro') : ''}{board.phase ? ' · Draft ' + board.phase : ''}</span>
          <span className="text-xs font-semibold text-lime-200">{board.status.cause ? statusText[board.status.cause] : board.status.correctionHeld ? 'Correction pending' : 'In play'}</span>
        </div>
        <h3 className="text-lg font-bold">{board.name}</h3>
        {board.tally ? <p>{board.tally.survivors} survivors · {board.tally.zombies} zombies{board.week ? ' · Week ' + board.week : ''}</p>
          : board.externalOutbreak ? <p className={muted}><CircleAlert size={15} className="mr-1 inline" /> Awaiting verified outbreak totals</p> : null}
        {board.status.week != null && <p className={muted}>Finished in Week {board.status.week}</p>}
        {board.source.imported && <p className={muted}>{board.syncStatus && /error|fail|expired|disconnected/i.test(board.syncStatus) ? 'Needs reconnect · ' : ''}{board.syncedAt ? 'Last import ' + new Date(board.syncedAt).toLocaleDateString() : 'Import time unavailable'}</p>}
        {board.id === leagueId ? <p className="text-xs text-slate-300"><CheckCircle2 size={15} className="mr-1 inline" />Current league</p>
          : board.mayOpen && <Link className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-lime-200 hover:underline" href={'/league/' + encodeURIComponent(board.id) + '?view=tracker'}>Open league <ArrowRight size={15} /></Link>}
      </article>)}
    </div>
    <section className="space-y-3 rounded-xl border border-white/15 bg-slate-900 p-4" aria-label="League standings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{here?.name ?? 'Current league'} standings</h2>
        <label className="text-sm">Sort <select className={control} value={sort} onChange={event => {
          const value = event.target.value
          if (value === 'record' || value === 'points' || value === 'name') setSort(value)
        }}><option value="record">Wins</option><option value="points">Points</option><option value="name">Team</option></select></label>
      </div>
      {rows.length && (!here?.source.imported || here.syncedAt) ? <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr className="text-slate-300"><th scope="col" className="p-2">Team</th><th scope="col" className="p-2">Record</th><th scope="col" className="p-2">Points</th></tr></thead>
        <tbody>{rows.map(row => <tr className="border-t border-white/10" key={row.id}>
          <td className="p-2 font-medium">{row.teamName}</td><td className="p-2">{row.wins}–{row.losses}{row.ties ? '–' + row.ties : ''}</td>
          <td className="p-2 tabular-nums">{row.pointsFor.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
        </tr>)}</tbody>
      </table></div> : <p className={muted}>Standings are awaiting available results.</p>}
    </section>
  </section>
}
