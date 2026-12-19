'use client'

import { useEffect, useState } from 'react'
import { eligibleComparisons } from '@/lib/core-app/teamWorkspace'
import { hasStarted } from '@/lib/core-app/lineupDecision'
import { lineupPoints } from '@/lib/decision-os/lineup/bestLineup'
import type { MyTeamData } from '@/lib/core-app/myTeam'
import './practice-lineup.css'

type Move = [number, string]

export function practiceSwap(team: MyTeamData, [index, id]: Move, now: number): MyTeamData | null {
  if (!team.starters.available || !team.bench.available || !Number.isInteger(index)) return null
  const seat = eligibleComparisons(team, now)[index]
  const pick = seat?.candidates.find(c => c.player.sleeperId === id)
  if (!pick || !id || seat.slot.unresolvedId ||
      (now > 0 && (hasStarted(seat.slot.player, now) || pick.started || pick.player.onBye || pick.player.ruledOut)) ||
      team.starters.data.some(s => s.player?.sleeperId === id)) return null
  const starters = team.starters.data.map((s, i) => i !== index ? s :
    { ...s, player: pick.player, empty: false, benchCheck: null })
  const bench = team.bench.data.filter(p => p.sleeperId !== id)
  if (seat.slot.player) bench.push(seat.slot.player)
  return { ...team, starters: { available: true, data: starters }, bench: { available: true, data: bench } }
}

export function PracticeLineup({ data }: { data: MyTeamData }) {
  if (!data.starters.available || !data.bench.available || !data.team.available) return null
  const week = data.projections.available ? data.projections.data.week : data.lock.available ? data.lock.data.week : null
  const key = JSON.stringify(['af-practice-v1', data.league.id, data.workspaceScope ?? data.team.data.teamName, week,
    data.starters.data.map(s => [s.slotLabel, s.player?.sleeperId, s.unresolvedId]),
    data.bench.data.map(p => p.sleeperId).sort()])
  return <PracticeEditor key={key} storageKey={key} original={data} />
}

function PracticeEditor({ original, storageKey }: { original: MyTeamData; storageKey: string }) {
  const [moves, setMoves] = useState<Move[]>([])
  const [slot, choose] = useState(0)
  const [id, select] = useState('')
  const [message, notify] = useState('')
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      if (Array.isArray(saved) && saved.every(m => Array.isArray(m) && typeof m[1] === 'string' && Number.isInteger(m[0]))) setMoves(saved)
    } catch { notify('Browser storage unavailable. Changes last until you leave this page.') }
    const timer = setInterval(() => tick(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [storageKey])
  // Restore previously saved swaps even after kickoff. New changes check both locks again.
  const team = moves.reduce((t, move) => practiceSwap(t, move, 0) ?? t, original)
  const seats = eligibleComparisons(team, now)
  const seat = seats[slot]
  const choices = seat?.candidates.filter(c => !c.started && !c.player.onBye && !c.player.ruledOut) ?? []
  const pick = choices.find(c => c.player.sleeperId === id)
  const locked = !seat || !!seat.slot.unresolvedId || hasStarted(seat.slot.player, now)
  function commit(next: Move[], text: string) {
    setMoves(next)
    select('')
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
      notify(text)
    } catch { notify('Browser storage unavailable. Changes last until you leave this page.') }
  }
  return <details className="af-frame af-practice">
    <summary>Practice lineup · {moves.length ? 'View changes' : 'Make roster moves'}</summary>
    <p>Try starter and bench swaps on this device. Your imported lineup below stays unchanged.</p>
    <div className="af-practice-grid">
      {seats.map(({ slot: s, index }) => <button key={index} type="button" aria-pressed={slot === index}
        onClick={() => { choose(index); select(''); notify('') }}>
        <strong>{s.slotLabel}</strong> {s.player?.name ?? (s.unresolvedId ? 'Unresolved' : 'Empty')}
        <span>{hasStarted(s.player, now) ? 'Locked' : s.player ? lineupPoints(s.player)?.toFixed(1) ?? '—' : ''}</span>
      </button>)}
    </div>
    {locked ? <p>This slot is locked or unavailable.</p> : choices.length ? <>
      <label>Eligible bench players for {seat.slot.slotLabel}
        <select value={pick ? id : ''} onChange={e => { select(e.target.value); notify('') }}>
          <option value="">Choose a replacement</option>
          {choices.map(c => <option key={c.player.sleeperId} value={c.player.sleeperId}>
            {c.player.name} · {c.player.position} · {c.points?.toFixed(1) ?? '—'}
          </option>)}
        </select>
      </label>
      {pick && <button type="button" className="af-btn" onClick={() => {
        if (!practiceSwap(team, [slot, id], Date.now())) return notify('This swap is no longer available.')
        commit([...moves, [slot, id]], pick.player.name + ' saved to your AF practice lineup.')
      }}>Start {pick.player.name}{seat.slot.player ? ' over ' + seat.slot.player.name : ''}{pick.delta == null ? '' : ' · ' + (pick.delta > 0 ? '+' : '') + pick.delta.toFixed(1) + ' pts'}</button>}
    </> : <p>No eligible bench players available.</p>}
    {moves.length > 0 && <button type="button" className="af-btn af-btn--ghost" onClick={() => commit([], 'Practice lineup reset.')}>Reset practice lineup</button>}
    <p role="status">{message}</p>
  </details>
}
