'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { SeasonRecoveryDashboard } from '@/lib/tournament/seasonRecovery'

const field = 'min-h-11 rounded-lg border border-white/20 bg-slate-900 px-3 py-2 text-sm'
const button = field + ' text-cyan-200 disabled:opacity-40'

export function SeasonRecoveryPanel({ tournamentId, isOwner = true, roto = false }: { tournamentId: string; isOwner?: boolean; roto?: boolean }) {
  const router = useRouter()
  const path = '/api/tournament/' + encodeURIComponent(tournamentId) + '/season-recovery'
  const [board, setBoard] = useState<SeasonRecoveryDashboard | null>(null)
  const [stage, setStage] = useState('1')
  const [period, setPeriod] = useState('1')
  const [matchId, setMatchId] = useState('')
  const [loadedSelection, setLoadedSelection] = useState('')
  const [home, setHome] = useState('')
  const [away, setAway] = useState('')
  const [reason, setReason] = useState('')
  const [entrantId, setEntrantId] = useState('')
  const [withdrawalReason, setWithdrawalReason] = useState('')
  const [resolution, setResolution] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  async function refresh(selection = false, signal?: AbortSignal) {
    const url = selection ? path + '?stage=' + stage + '&period=' + period : path
    const response = await fetch(url, { cache: 'no-store', signal })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Could not load tournament recovery.')
    setBoard(data)
    setLoadedSelection(selection ? stage + ':' + period : '')
  }
  useEffect(() => {
    const controller = new AbortController()
    refresh(false, controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [path])

  async function action(payload: Record<string, unknown>) {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Recovery could not be confirmed.')
      if (payload.action === 'resume_drafts') {
        setNotice(result.resumed ? 'Resumed ' + result.resumed + (result.resumed === 1 ? ' draft.' : ' drafts.')
          + (result.remaining ? ' ' + result.remaining + ' still paused. Retry bulk resume to check them again.' : '')
          : result.remaining ? 'Drafts are still paused. Check the player pools and try again.'
          : 'No drafts from this case are ready to resume.')
      } else {
        setNotice(payload.action === 'retry' ? (result.failed ? 'The worker ran and still found a provider or setup issue.' : 'Worker check finished.') :
          payload.outcome === 'reopen' ? 'The field is open for a replacement invite. Use the registration panel to create the link.' :
          payload.outcome === 'reissue' ? 'Correction applied. The worker will prepare the revised draft rooms. Managers can check Tournament Entry for their assignments.' :
          payload.action === 'resolve' ? 'Resolution saved. Resume eligible drafts from this case below. Individual draft rooms still have their own controls.' :
          'Case saved. Draft and advancement actions are on hold.')
      }
      setResolution('')
      setReason('')
      setMatchId('')
      setEntrantId('')
      setWithdrawalReason('')
      await refresh()
      router.refresh()
    } catch (error) { setError(error instanceof Error ? error.message : 'Recovery could not be confirmed.') }
    finally { setBusy(false) }
  }

  async function loadMatches() {
    setBusy(true); setError(''); setMatchId(''); setLoadedSelection('')
    try { await refresh(true) }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not load the scoring period.') }
    finally { setBusy(false) }
  }

  const selected = loadedSelection === stage + ':' + period
  const matches = selected ? board?.matchups ?? [] : []
  const choices = roto ? [...new Map(matches.map(row => [row.leagueId, row])).values()] : matches
  const match = choices.find(row => row.id === matchId)
  return <section id="tournament-recovery" aria-label="Tournament recovery" className="space-y-4 rounded-2xl border border-white/15 bg-slate-950 p-4 text-white sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Tournament recovery</h2>
      <button type="button" className={button} disabled={busy} onClick={() => refresh().catch(error => setError(error.message))}>Refresh recovery</button>
    </div>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {notice && <p role="status" className="text-cyan-200">{notice}</p>}
    {board?.cases.map(item => <article key={item.id} className="space-y-2 rounded-xl border border-amber-300/40 p-3">
      <h3 className="font-semibold text-amber-200">{item.kind === 'withdrawal' ? 'Withdrawal request · ' + item.manager : item.rotoLeague ? 'Roto correction · ' + item.rotoLeague : 'Score correction · ' + item.home + (item.away ? ' vs ' + item.away : '')}</h3>
      <p className="text-sm">Stage {item.stage}{item.kind === 'correction' && ' · Period ' + item.period} · Owner review pending</p>
      <p className="break-words text-sm">{item.reason}</p>
      {item.kind === 'withdrawal' && item.replacement && <p className="text-sm">Proposed replacement · {item.replacement}</p>}
      {item.kind === 'correction' && item.rotoLeague && <p className="text-sm">The reviewed totals cover every roster in this league. Approval recalculates standings from this period through the end of the round.</p>}
      {item.kind === 'correction' && !item.rotoLeague && <p className="text-sm">Saved score {item.before.join('–')} · Proposed score {item.after.join('–')}</p>}
      <p className="text-sm">{item.impact.explanation}</p>
      <p className="text-sm">Stage {item.impact.affectedStage} · {item.impact.rooms} issued rooms · {item.impact.started} started drafts · {item.impact.picks} saved picks</p>
      {item.impact.changedSeeds !== undefined && <p className="text-sm">{item.impact.changedSeeds} changed seeds. {item.impact.entrantsIn?.length ? 'Entering · ' + item.impact.entrantsIn.join(', ') + '. ' : ''}{item.impact.entrantsOut?.length ? 'Leaving · ' + item.impact.entrantsOut.join(', ') + '.' : ''}</p>}
      {isOwner && <><label className="block text-sm">Reason for resolution<input className={field + ' mt-1 block w-full'} value={resolution} maxLength={500} onChange={e => setResolution(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {item.impact.eligible && <button type="button" className={button} disabled={busy || !resolution.trim()} onClick={() => action({ action: 'resolve', caseId: item.id, outcome: 'apply', reason: resolution })}>Apply reviewed {item.kind === 'withdrawal' ? 'replacement' : 'correction'}</button>}
        {item.kind === 'correction' && item.impact.canReissue && <button type="button" className={button} disabled={busy || !resolution.trim()}
          onClick={() => action({ action: 'resolve', caseId: item.id, outcome: 'reissue', reason: resolution })}>Apply correction and reissue assignments</button>}
        {item.impact.canReopen && <button type="button" className={button} disabled={busy || !resolution.trim()} onClick={() => action({ action: 'resolve', caseId: item.id, outcome: 'reopen', reason: resolution })}>Reopen registration for this seat</button>}
        <button type="button" className={button} disabled={busy || !resolution.trim()} onClick={() => action({ action: 'resolve', caseId: item.id, outcome: 'retain', reason: resolution })}>Keep saved outcome and release hold</button>
      </div></>}
    </article>)}
    {!!board?.delays.length && <div className="space-y-2 rounded-xl border border-amber-300/40 p-3">
      <h3 className="font-semibold">Final scoring delayed</h3>
      <ul className="space-y-1 text-sm">{board.delays.map(item => <li key={item.id}>{item.leagueName} · Stage {item.stage}, period {item.period} · Owner review by <time dateTime={item.escalationAt}>{new Date(item.escalationAt).toLocaleString()}</time></li>)}</ul>
      <p className="text-sm text-slate-300">The worker retries eligible scores. Advancement waits for the official results.</p>
      {isOwner && <button type="button" className={button} disabled={busy || !!board.cases.length} onClick={() => action({ action: 'retry' })}>Retry tournament worker</button>}
    </div>}
    {isOwner && !!board?.entrants.length && !board.cases.length && <details>
      <summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Review a withdrawal or no-show</summary>
      <div className="space-y-2">
        <label className="block text-sm">Assigned entrant<select className={field + ' mt-1 block w-full'} value={entrantId} onChange={e => setEntrantId(e.target.value)}><option value="">Choose an entrant</option>{board.entrants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="block text-sm">Reason for review<input className={field + ' mt-1 block w-full'} value={withdrawalReason} maxLength={500} onChange={e => setWithdrawalReason(e.target.value)} /></label>
        <button type="button" className={button} disabled={busy || !entrantId || !withdrawalReason.trim()} onClick={() => action({ action: 'withdraw', participantId: entrantId, reason: withdrawalReason })}>Open withdrawal review</button>
      </div>
    </details>}
    {!!board && !board.cases.length && <details>
      <summary className="min-h-11 cursor-pointer py-2 text-cyan-200">{roto ? 'Review a roto correction' : 'Review a finalized matchup'}</summary>
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{roto
          ? 'Choose a finalized period and league. AllFantasy checks the latest MLB boxes against the original lineups and previews any change to advancement.'
          : 'Propose an official score correction with a reason. The case shows its effect on the next field for the owner to review.'}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Source stage<select className={field + ' mt-1 block'} value={stage} disabled={busy} onChange={e => { setStage(e.target.value); setMatchId('') }}>{[1, 2, 3].map(number => <option key={number}>{number}</option>)}</select></label>
          <label className="text-sm">Scoring period<input className={field + ' mt-1 block w-24'} type="number" min={1} max={30} value={period} disabled={busy} onChange={e => { setPeriod(e.target.value); setMatchId('') }} /></label>
          <button type="button" className={button} disabled={busy} onClick={loadMatches}>{roto ? 'Load finalized leagues' : 'Load finalized matchups'}</button>
        </div>
        {selected && !choices.length && <p role="status" className="text-sm">There are no finalized results for this stage and period.</p>}
        {!!choices.length && <label className="block text-sm">{roto ? 'Finalized league' : 'Finalized matchup'}<select className={field + ' mt-1 block w-full'} value={matchId} disabled={busy} onChange={e => {
          const chosen = choices.find(item => item.id === e.target.value)
          setMatchId(e.target.value); setHome(chosen ? String(chosen.homeScore) : ''); setAway(chosen ? String(chosen.awayScore) : '')
        }}><option value="">{roto ? 'Choose a league' : 'Choose a matchup'}</option>{choices.map(item => <option key={item.id} value={item.id}>{roto ? item.leagueName : item.leagueName + ' · ' + item.home + ' vs ' + (item.away ?? 'bye') + ' · ' + item.homeScore + '–' + item.awayScore}</option>)}</select></label>}
        {match && <div className="space-y-2">
          {!roto && <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">Corrected home score<input className={field + ' mt-1 block w-full'} type="number" step="0.0001" value={home} onChange={e => setHome(e.target.value)} /></label>
            <label className="text-sm">Corrected away score<input className={field + ' mt-1 block w-full'} type="number" step="0.0001" value={away} disabled={!match.away} onChange={e => setAway(e.target.value)} /></label>
          </div>}
          <label className="block text-sm">Correction reason<input className={field + ' mt-1 block w-full'} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
          <button type="button" className={button} disabled={busy || (!roto && (!home || !away)) || !reason.trim()} onClick={() => action({
            action: 'correct', score: roto ? { matchupId: match.id, mode: 'roto' } : { matchupId: match.id, homeScore: Number(home), awayScore: Number(away) }, reason,
          })}>{roto ? 'Preview roto correction' : 'Open correction review'}</button>
        </div>}
      </div>
    </details>}
    {isOwner && board?.resolutions.some(item => item.resumableDrafts > 0) && <div className="space-y-2 rounded-xl border border-cyan-300/30 p-3">
      <h3 className="font-semibold">Drafts ready to resume</h3>
      {board.resolutions.map(item => item.caseId && item.resumableDrafts > 0 && <div key={item.id} className="space-y-1">
        <p className="text-sm">{item.summary}</p>
        <button type="button" className={button} disabled={busy} onClick={() => action({ action: 'resume_drafts', caseId: item.caseId })}>
          Resume {item.resumableDrafts} {item.resumableDrafts === 1 ? 'draft' : 'drafts'} from this case
        </button>
      </div>)}
    </div>}
    {!!board?.resolutions.length && <details><summary className="min-h-11 cursor-pointer py-2 text-cyan-200">Resolution history</summary>
      <ul className="space-y-2 text-sm">{board.resolutions.map(item => <li key={item.id}>{item.outcome === 'reissue' ? 'Draft reissue approved' : item.outcome === 'apply' ? 'Applied' : item.outcome === 'reopen' ? 'Registration reopened' : 'Saved outcome retained'} · {item.summary ?? 'Recovery review'}<span className="block">{item.requestReason && 'Request · ' + item.requestReason + ' · '}Resolution · {item.reason}</span><span className="block break-all text-xs text-slate-400">Case {item.caseId} · {new Date(item.resolvedAt).toLocaleString()}</span>
      </li>)}</ul>
    </details>}
  </section>
}
