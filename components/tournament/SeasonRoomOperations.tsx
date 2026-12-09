'use client'

import { useState } from 'react'
import { flushSync } from 'react-dom'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import type { loadSeasonRoomOperations } from '@/lib/tournament/seasonRoomOperations'

type View = NonNullable<Awaited<ReturnType<typeof loadSeasonRoomOperations>>>
type RoomStage = number | 'all'
type RoomFilters = { stage?: RoomStage; division: string; needsAttention: boolean }
const field = 'af-tourney-field'

export function SeasonRoomOperations({ view, initialRoomKey, initialStage }: { view: View; initialRoomKey?: string; initialStage?: number }) {
  const router = useRouter()
  const [filterChoice, setFilterChoice] = useState<{ tournamentId: string; currentStage: View['currentStage']; filters: RoomFilters }>()
  const [assignment, setAssignment] = useState({ key: initialRoomKey ?? '', username: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const stages = [...new Set(view.rooms.map(room => room.stage))]
  const linkedStage = view.rooms.find(room => room.key === initialRoomKey)?.stage
  const currentStage = view.currentStage != null && stages.includes(view.currentStage) ? view.currentStage : stages[0]
  const requestedStage = initialStage !== undefined && stages.includes(initialStage) ? initialStage : currentStage
  const defaultStage = linkedStage ?? requestedStage
  const saved = filterChoice?.tournamentId === view.tournamentId && filterChoice.currentStage === view.currentStage
    ? filterChoice.filters : undefined
  const savedStage = saved?.stage
  const stage = savedStage === 'all' || (savedStage !== undefined && stages.includes(savedStage)) ? savedStage : defaultStage
  const stageRooms = stage === 'all' ? view.rooms : view.rooms.filter(item => item.stage === stage)
  const divisions = [...new Set(stageRooms.flatMap(room => room.divisions))].sort((a, b) => a.localeCompare(b))
  const division = saved?.division && divisions.includes(saved.division) ? saved.division : ''
  const needsAttention = saved?.needsAttention ?? false
  const advancement = view.advancement
  const blockersByRoom = new Map(advancement?.blockers.map(blocker => [blocker.key, blocker] as const))
  const visibleRooms = stageRooms.filter(item =>
    (!division || item.divisions.includes(division)) &&
    (!needsAttention || item.startOverdue || item.deadlinePassed || item.rosterHandoffPending || item.scoreDelayPeriods.length > 0 || blockersByRoom.has(item.key)))
  const room = visibleRooms.find(item => item.key === assignment.key) ?? visibleRooms[0]
  const username = assignment.key === room?.key ? assignment.username : ''

  function updateFilters(update: Partial<RoomFilters>) {
    setFilterChoice({ tournamentId: view.tournamentId, currentStage: view.currentStage,
      filters: { stage, division, needsAttention, ...update } })
    setAssignment({ key: '', username: '' })
  }
  function revealRoom(key: string, targetStage: number, keepAttention: boolean) {
    if (!visibleRooms.some(room => room.key === key)) {
      flushSync(() => updateFilters({ stage: stage === 'all' ? 'all' : targetStage, division: '', needsAttention: keepAttention && needsAttention }))
    }
  }
  const periodLabel = view.sport === 'NBA' ? 'Period' : 'Week'
  const reason = (blocker: NonNullable<View['advancement']>['blockers'][number]) => blocker.needsReview
    ? 'Score ledger needs review'
    : 'Awaiting final scores for ' + (blocker.periods.length === 1 ? periodLabel.toLowerCase() : periodLabel.toLowerCase() + 's') + ' ' + blocker.periods.join(', ')
  const time = (value: string) => new Intl.DateTimeFormat('en', { timeZone: view.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  async function submit(payload: { action: 'assign'; key: string; username: string | null } | { action: 'retry_report'; key: string }) {
    if (busy) return
    setBusy(true); setNotice('')
    try {
      const response = await fetch('/api/tournament/' + encodeURIComponent(view.tournamentId) + '/season-rooms', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Staff assignment could not be saved.')
      setNotice(result.message ?? (payload.action === 'assign' && payload.username ? 'Room staff assigned.' : 'Room staff removed.'))
      if (payload.action === 'assign') setAssignment({ key: payload.key, username: '' })
      router.refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Staff assignment could not be saved.')
    } finally { setBusy(false) }
  }
  async function checkAdvancement() {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch('/api/tournament/' + encodeURIComponent(view.tournamentId) + '/season-recovery', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retry' }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Could not check advancement.')
      setNotice(result.advanced ? 'Advancement complete. The next field is ready.' : result.failed
        ? 'The scoring check needs review. See the remaining blockers.' : 'Scoring check finished. Advancement status refreshed.')
      router.refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not check advancement.')
    } finally {
      setBusy(false)
    }
  }

  return <section id="room-operations" className="af-card af-tourney-panel space-y-4">
    <h2 className="af-tourney-section-title">Tournament leagues</h2>
    {view.registered !== null && !view.active && <p>{view.registered} of {view.capacity} managers registered</p>}
    {view.isOwner && <a href="#tournament-setup" className="af-tourney-link">Draft settings</a>}
    {advancement && <section aria-labelledby="tournament-advancement-heading" className="af-card af-issue af-tourney-panel space-y-3" data-severity={advancement.blockers.length || advancement.held ? 'warn' : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="tournament-advancement-heading" className="font-semibold">Advancement status</h3>
          <p className="text-sm" aria-live="polite">
            Stage {advancement.stage} · {periodLabel} {advancement.period} cut · {advancement.ready} of {advancement.rooms} rooms finalized
          </p>
        </div>
        {view.isOwner && !advancement.held && !advancement.waitingOnWindow &&
          <button type="button" className="af-btn af-btn--ghost" disabled={busy}
            onClick={() => void checkAdvancement()}>Check scoring and advancement</button>}
      </div>
      {advancement.held && <p className="text-sm"><a href="#tournament-recovery" className="text-cyan-200 underline">Resolve the open recovery case</a> before advancing.</p>}
      {advancement.waitingOnWindow && <p className="text-sm">The correction window closes {time(advancement.finalizesAt)}.</p>}
      {advancement.cutIssue && <p className="text-sm">{advancement.cutIssue}</p>}
      {advancement.blockers.length > 0 && <ul aria-label="Rooms blocking advancement" className="space-y-1 text-sm">
        {advancement.blockers.map(blocker => <li key={blocker.key}>
          <a href={'#room-' + blocker.key} className="text-cyan-200 underline"
            onClick={() => revealRoom(blocker.key, advancement.stage, true)}>{blocker.name}</a> · {reason(blocker)}
        </li>)}
      </ul>}
    </section>}
    {notice && <p role="status">{notice}</p>}
    <div className="af-tourney-fields">
      {stages.length > 1 && <label className="af-tourney-copy">Room stage
        <select className={field} value={stage ?? 'all'} onChange={event =>
          updateFilters({ stage: event.target.value === 'all' ? 'all' : Number(event.target.value) })}>
          {stages.map(value => <option key={value} value={value}>Stage {value}{value === view.currentStage ? ' (current)' : ''}</option>)}
          <option value="all">All stages</option>
        </select>
      </label>}
      {divisions.length > 0 && <label className="af-tourney-copy">Division
        <select className={field} value={division} onChange={event => updateFilters({ division: event.target.value })}>
          <option value="">All divisions</option>
          {divisions.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>}
      <label className="flex min-h-11 items-center gap-2 px-2">
        <input type="checkbox" className="size-4 accent-cyan-400" checked={needsAttention}
          onChange={event => updateFilters({ needsAttention: event.target.checked })} />
        Needs attention
      </label>
      <button type="button" className="af-btn af-btn--ghost" disabled={busy} onClick={() => router.refresh()}>Refresh rooms</button>
      {(division || needsAttention) && <p className="text-sm text-slate-300" aria-live="polite">
        Showing {visibleRooms.length} of {stageRooms.length} rooms
      </p>}
    </div>
    <ul className="m-0 list-none p-0" aria-label="Tournament rooms">
      {visibleRooms.length === 0 && <li className="af-tourney-copy py-4">No rooms match these filters.</li>}
      {visibleRooms.map(item => {
        const blocker = blockersByRoom.get(item.key)
        const delayed = item.scoreDelayPeriods.filter(period => !blocker?.periods.includes(period))
        return <li key={item.key} id={'room-' + item.key} className="af-tourney-room">
          <header>
            <h3>{item.name}</h3>
            <p className="af-tourney-copy">Stage {item.stage}{item.divisions.length > 0 && ' · ' + item.divisions.join(' · ')}</p>
            {item.leagueId ? <div className="af-tourney-room-links">
              <Link href={'/league/' + encodeURIComponent(item.leagueId)} className="af-tourney-link" aria-label={'Open league: ' + item.name}>Open league</Link>
              {item.draftId && <Link href={'/drafts/' + encodeURIComponent(item.draftId)} className="af-tourney-link">Open draft room</Link>}
            </div> : <details open={item.key === initialRoomKey ? true : undefined}>
              <summary className="af-tourney-link cursor-pointer" aria-label={'Preview league: ' + item.name}>Preview league</summary>
              <p className="af-tourney-copy">{item.slots} seats. The league opens after managers are assigned to this stage.</p>
            </details>}
          </header>
          <dl className="contents">
            <div><dt>Seats</dt><dd>{item.filled === null ? item.slots + ' planned' : item.filled + '/' + item.slots + (item.open ? ' · ' + item.open + ' open' : '')}</dd></div>
            <div><dt>Readiness</dt><dd>{item.health}
              {item.startOverdue && !item.deadlinePassed && <p className="af-tourney-warning">Draft start overdue</p>}
              {item.deadlinePassed && <p className="af-tourney-warning">Completion deadline passed</p>}
              {item.rosterHandoffPending && <p>Roster setup pending</p>}
              {blocker && <p className="af-tourney-warning">{reason(blocker)}</p>}
              {delayed.length > 0 && <p className="af-tourney-warning">
                Final scoring delayed for {periodLabel.toLowerCase()}{delayed.length > 1 && 's'} {delayed.join(', ')}
              </p>}
              <meter className="block w-20" aria-label={item.name + ' draft readiness'} min={0} max={3} value={item.readiness} />
            </dd></div>
            <div><dt>Draft window</dt><dd>{item.startsAt ? time(item.startsAt) : 'Pending'}{item.completeBy && <span className="block">Finish by {time(item.completeBy)}</span>}</dd></div>
            <div><dt>Co-commissioner</dt><dd>{item.staff ? '@' + item.staff : 'Unassigned'}{item.leagueId && <button type="button" className="af-tourney-link text-left" disabled={busy}
              onClick={() => void submit({ action: 'retry_report', key: item.key })}>Retry league update</button>}</dd></div>
          </dl>
        </li>
      })}
    </ul>
    {view.scoringBlockerHistory.length > 0 && <details className="rounded-xl border border-white/15 px-3">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Scoring blocker history</summary>
      <ul aria-label="Scoring blocker history" className="divide-y divide-white/15 pb-2 text-sm">
        {view.scoringBlockerHistory.map(item => <li key={item.id} className="space-y-1 py-2">
          <p><a href={'#room-' + item.roomKey} className="text-cyan-200 underline"
            onClick={() => revealRoom(item.roomKey, item.stage, false)}>{item.name}</a>
            {' · Stage ' + item.stage + ' · ' + periodLabel + ' ' + item.period}
          </p>
          <p className="text-slate-300">{item.needsReview ? 'Score ledger needed review' : 'Final scores delayed'}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
            <span>Opened <time dateTime={item.openedAt}>{time(item.openedAt)}</time></span>
            {item.clearedAt ? <span>Cleared <time dateTime={item.clearedAt}>{time(item.clearedAt)}</time></span>
              : <span className="text-amber-200">Still blocking</span>}
          </p>
        </li>)}
      </ul>
    </details>}
    {view.isOwner && room && <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void submit({ action: 'assign', key: room.key, username: username.trim() }) }}>
      <label>Room<select className={field + ' mt-1 block'} value={room.key} onChange={event => setAssignment({ key: event.target.value, username: '' })}>
        {visibleRooms.map(item => <option key={item.key} value={item.key}>{'Stage ' + item.stage + ' · ' + item.name}</option>)}
      </select></label>
      <label>AllFantasy username<input className={field + ' mt-1 block'} value={username} onChange={event => setAssignment({ key: room.key, username: event.target.value })} /></label>
      <button className={field} disabled={busy || !username.trim()}>Assign co-commissioner</button>
      {room.staff && <button type="button" className={field} onClick={() => void submit({ action: 'assign', key: room.key, username: null })} disabled={busy}>Remove room staff</button>}
    </form>}
  </section>
}
