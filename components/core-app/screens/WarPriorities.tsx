'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import type { WarPrioritiesData } from '@/lib/core-app/warPriorities'
import './war-priorities.css'

export function endSentence(text: string) {
  return /[.!?…]$/.test(text.trimEnd()) ? text.trimEnd() : text.trimEnd() + '.'
}

export function WarPriorities({ leagueId, native }: { leagueId: string; native: boolean }) {
  const id = encodeURIComponent(leagueId)
  const [plan, setPlan] = useState<WarPrioritiesData>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/leagues/' + id + '/weekly-war-room?view=priorities', { signal: controller.signal, cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setPlan(data) })
      .catch(() => { if (!controller.signal.aborted) setPlan(null) })
    return () => controller.abort()
  }, [id, retry])
  useEffect(() => {
    if (!plan?.refreshAt) return
    const delay = plan.refreshAt - Date.now()
    if (delay > 2147480000) return
    const timer = window.setTimeout(() => {
      setPlan(undefined)
      setRetry(n => n + 1)
    }, Math.max(1000, delay + 500))
    return () => window.clearTimeout(timer)
  }, [plan])
  const roster = native ? '/league/' + id + '?tab=team' : '/core/my-team?league=' + id
  return (
    <section className="af-frame af-war-actions" aria-label="Weekly priorities">
      <header><h2>Weekly priorities</h2><Link href={roster}>Review lineup →</Link></header>
      {plan === undefined ? <p role="status">Checking your starters and bench…</p> : !plan ? (
        <p>Lineup advice unavailable. <button type="button" onClick={() => { setPlan(undefined); setRetry(n => n + 1) }}>Retry</button></p>
      ) : <>
        <ul>
          {plan.holes.map(h => <li key={h.anchor} data-kind="hole">
            <b>{h.slotLabel} · {h.name || 'Empty slot'}</b>
            {h.kind === 'bye' ? 'On bye. ' : h.kind === 'out' ? 'Out. ' : ''}
            {h.bench ? endSentence('On your bench: ' + h.bench.map(p => p.name + (p.projected == null ? ' (no projection)' : '')).join(', '))
              : plan.compared ? 'Check waivers for eligible cover.' : 'Check the bench before claiming a player.'}
          </li>)}
          {plan.steps.map(s => <li key={s.key}>
            <b>Start {s.start.name} · {s.slotLabel}</b>
            {s.sit ? endSentence('Sit ' + s.sit.name) + ' ' : 'Fill the open slot. '}
            {s.moves.map(move => move.name + ' moves from ' + move.fromSlot + ' to ' + move.toSlot + '. ')}
            {s.start.projected == null && 'No projection this week. '}
            {s.gain != null && <strong>{s.gain > 0 ? '+' : ''}{s.gain.toFixed(1)} projected pts</strong>}
          </li>)}
          {plan.watch.map(w => <li key={w.slot + w.name} data-kind="watch">
            <b>Monitor {w.name} · {w.slot}</b>
            {w.backup ? endSentence('If inactive, consider ' + w.backup) : 'Check eligible backups before kickoff.'}
            {w.kickoff && <small>Backup kickoff · {new Date(w.kickoff).toLocaleString(getAppIntlLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</small>}
          </li>)}
        </ul>
        {!plan.compared ? <p>Bench comparison unavailable. Confirm starters and game times on your roster.</p> :
          !plan.steps.length && !plan.holes.length && !plan.watch.length && <p>{plan.uncertain ? 'Review missing projections and kickoff times.' : 'No clear changes among remaining starters.'}</p>}
        <p>Confirm lineup locks before moving players.{plan.locked > 0 ? ' Already started · ' + plan.locked : ''}</p>
      </>}
    </section>
  )
}
