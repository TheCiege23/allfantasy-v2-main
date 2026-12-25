'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, Check, ChevronDown, ShieldCheck, Sparkles, Scale } from 'lucide-react'
import { isStartingSlot, balanceWatch, myTask, protectionAdvice, reviewReasonFor, samePicks, stealImpact, teamLabel } from '@/lib/pirate/weeklyGuide'
import { piratePlayoffStart } from '@/lib/pirate/rules'
import type { PirateDashboard as Data } from './PirateHome'
import './pirate-weekly.css'

type Team = Data['rosters'][number]
type Player = Team['players'][number]
function jump(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  if (target instanceof HTMLDetailsElement) target.open = true
  target.tabIndex = -1
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}
function time(value?: string | null) {
  return value ? new Date(value).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : ''
}

export function WeekGuide({ data, practice = false }: { data: Data; practice?: boolean }) {
  const key = ['pirate-tour', data.league.id, data.myRosterId, data.season.season].join(':')
  const [step, setStep] = useState(-1)
  useEffect(() => {
    if (practice || !data.myRosterId || !data.canEditProtections) return
    try { if (!localStorage.getItem(key)) setStep(0) } catch { /* available on demand */ }
  }, [key, practice, data.canEditProtections, data.myRosterId])
  const steps = [
    ['Lock your core', 'Pick up to ' + (data.protectionLimitForViewer ?? data.rules.protectionLimit) + ' from starters, bench or IR. Save before the first game. Choices stay private until lock.'],
    data.advanceClaim || data.rules.claimTiming === 'before_matchup'
      ? ['Rank before lock', 'Save a private list before play. If you win, your highest eligible target becomes your claim.']
      : ['Win a matchup', 'Once the result is final, choose one eligible player from the losing roster. A tie earns no steal.'],
    ['Let the league handle it', 'Offer a player back or take one outright. Transfers run automatically after responses or deadlines. If you go over the limit, you choose who leaves.'],
  ]
  function finish() {
    setStep(-1)
    try { localStorage.setItem(key, 'done') } catch { /* session only */ }
  }
  if (practice || !data.myRosterId || data.protectionsEnabled === false) return null
  return <div className="pw-tour pw">
    {step < 0 ? <button type="button" onClick={() => setStep(0)}>How to play <ArrowRight size={14}/></button> : <>
      <div className="pw-line"><small>Quick tour · {step + 1} / 3</small><button type="button" onClick={finish}>Skip tour</button></div>
      <div aria-live="polite"><strong>{steps[step][0]}</strong><p>{steps[step][1]}</p></div>
      <div className="pw-line"><button type="button" disabled={!step} onClick={() => setStep(step - 1)}>Back</button>
        <button type="button" onClick={() => step === 2 ? finish() : setStep(step + 1)}>{step === 2 ? 'Got it' : 'Next'} <ArrowRight size={15}/></button></div>
    </>}
  </div>
}

export function WeeklyDeck({ data, commissioner, selected, ranking }: {
  data: Data; commissioner: boolean; selected: string[]; ranking: string[]
}) {
  const mine = data.rosters.find(r => r.id === data.myRosterId)
  const opponent = data.rosters.find(r => r.id === (data.matchup?.opponentId ?? data.advanceClaim?.opponentId))
  const saved = data.protections.find(p => p.week === data.week && p.rosterId === mine?.id)
  const ids = saved?.status === 'active' ? saved.playerIds : []
  const active = data.protectionsEnabled !== false
  const resumes = active ? null : piratePlayoffStart(data.rules, data.season.season)?.week
  const open = data.canEditProtections && saved?.status !== 'void' && Boolean(data.lockAt)
  const limit = data.protectionLimitForViewer ?? data.rules.protectionLimit
  const pending = data.claims.flatMap(c => {
    const task = myTask(c, data.myRosterId, Date.now())
    return task ? [{ ...task, id: 'pw-claim-' + c.id, week: c.week }] : []
  }).sort((a,b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'))
  const dirty = open && !samePicks(ids, selected)
  const needsRank = data.canEditProtections && data.advanceClaim && (!data.advanceClaim.playerIds.length || JSON.stringify(data.advanceClaim.playerIds) !== JSON.stringify(ranking))
  const over = mine && data.league.rosterLimit > 0 && mine.players.length > data.league.rosterLimit
  const task = pending[0] ?? (!mine ? null : dirty || (open && !ids.length)
    ? { label: dirty ? 'Save your edits' : 'Choose your locks', id: 'pw-protect', due: data.lockAt }
    : needsRank ? { label: 'Rank your picks', id: 'pw-rank', due: data.lockAt }
    : over ? { label: 'Free a roster spot', id: 'pw-over', due: null } : null)
  const ready = Boolean(mine && !task && active && data.lockAt && ids.length && saved?.status === 'active' && (!data.advanceClaim || data.advanceClaim.playerIds.length))
  const exceptions = data.claims.flatMap(c => {
    const reason = reviewReasonFor(data, c, Date.now())
    return reason ? [{ c, reason }] : []
  })
  const watch = commissioner ? balanceWatch(data) : null
  return <section className="pw pw-deck" data-commissioner={commissioner || undefined} aria-label="Weekly command center">
    <div className="pw-manager">
    <div className="pw-line"><small>Week {data.week} · {data.league.sport}</small>
      {mine && <span className="pw-score">{opponent ? <>vs {teamLabel(opponent)} {data.matchup?.mine != null && data.matchup.theirs != null && <b>{data.matchup.mine} – {data.matchup.theirs}</b>}</> : 'No head-to-head matchup listed'}</span>}</div>
    <div className="pw-line">
      <h2 role="status">{task ? task.label + ('week' in task && task.week !== data.week ? ' · Week ' + task.week : '') : ready ? 'You’re ready for Week ' + data.week : !active ? resumes && resumes > data.week ? 'Steals start in Week ' + resumes : 'Steals paused' : saved?.status === 'void' ? 'Locks dropped' : 'No action due'}</h2>
      {task && <button type="button" className="pw-go" onClick={() => jump(task.id)}>{task.due ? 'Review by ' + time(task.due) : 'Review'} <ArrowRight size={16}/></button>}
    </div>
    {mine && <div className="pw-steps grid-cols-2" data-testid="pirate-stats">
      {active && <button type="button" onClick={() => jump('pw-protect')}><ShieldCheck size={18}/><span>{ids.length} of {limit} saved<em>{dirty ? 'Unsaved changes' : !data.lockAt ? 'Schedule pending' : open ? 'Locks close ' + time(data.lockAt) : 'Locks closed'}</em></span></button>}
      {data.advanceClaim && <button type="button" onClick={() => jump('pw-rank')}><span>{data.advanceClaim.playerIds.length} ranked<em>Before play</em></span></button>}
      <button type="button" onClick={() => jump(pending[0]?.id ?? 'pw-claims')}><span>{pending.length} due<em>Steals & replies</em></span><ArrowRight size={15}/></button>
    </div>}
    {active && mine && <WeekGuide data={data}/>}
    </div>
    {commissioner && watch && <div className="pw-ops">
      <strong>Commissioner · {exceptions.length ? exceptions.length + ' to review' : 'No exceptions to review'}</strong>
      <p>Missed picks pass automatically, and you can reopen one. Unanswered offers settle at the deadline or next open period.</p>
      {exceptions.map(({c,reason}) => <button type="button" key={c.id} onClick={() => jump('pw-review-' + c.id)}>Week {c.week} · {reason} · {teamLabel(data.rosters.find(r => r.id === (c.missedSteal ? c.winnerRosterId : c.loserRosterId)))} <ArrowRight size={14}/></button>)}
      <details><summary><Scale size={17}/> Competitive balance · {watch.alert ? 'Review trend' : watch.total ? 'No concentration flagged' : 'Awaiting steals'} <ChevronDown size={15}/></summary>
        {watch.total > 0 && <><p>Weeks {watch.first}–{watch.latest} · Each bar marks a week with a steal. Net counts players gained after returns. Three winning weeks or +3 players flags a team.{data.claims.length >= 50 ? ' Based on the latest 50 claims.' : ''}</p>
          {watch.rows.filter(row => row.wins || row.net).map(row => <div className="pw-line pw-team" key={row.team.id}><span>{teamLabel(row.team)}</span><b><span className="pw-bars" aria-hidden>{[1,2,3,4].map(n => <i key={n} data-filled={n <= row.weeks}/>)}</span>{row.wins} {row.wins === 1 ? 'steal' : 'steals'} · {row.net > 0 ? '+' : ''}{row.net} net</b></div>)}</>}
        <p>{data.rules.recoveryProtection && data.rules.protectionLimit < 5 ? 'Recovery locks are on. Teams losing a player get an extra lock next period, up to five.' : data.rules.protectionLimit < 5 ? 'Consider an extra recovery lock in Pirate Rules before the next season. A team that loses a player gets an extra lock next period.' : data.rules.playoffClaims ? 'At five locks, consider ending steals at the playoffs to limit late runs.' : 'The five-lock maximum and playoff pause are already in place.'} No rules change automatically.</p>
      </details>
    </div>}
  </section>
}

export function ProtectionCoach({ data, team, selected, apply, busy }: {
  data: Data; team: Team; selected: string[]; apply: (ids: string[]) => void; busy: boolean
}) {
  const picks = protectionAdvice(data, team)
  const ids = picks.map(p => p.player.playerId)
  if (!ids.length) return null
  return <details className="pw pw-advice">
    <summary><Sparkles size={16}/> Chimmy’s lock picks <ChevronDown size={15}/></summary>
    <p>Starters first, then recent points and depth at each position. Check injuries before saving.</p>
    {picks.map(({player, reason}) => <div className="pw-pick" key={player.playerId}><strong>{player.playerName}</strong><p>{reason}{player.injuryStatus && ' · ' + player.injuryStatus}</p></div>)}
    <button type="button" disabled={busy || samePicks(ids, selected)} onClick={() => apply(ids)}>{samePicks(ids, selected) ? <><Check size={15}/> Picks selected</> : 'Replace selection with these picks'}</button>
    <p>Review your selection, then save to confirm.</p>
  </details>
}

export function StealPreview({data, team, incoming, outgoing, week, advance}: { advance?: boolean; data: Data; team: Team; incoming: Player; outgoing?: Player; week: number }) {
  const impact = stealImpact(data, team, incoming, outgoing, week)
  const limit = data.league.rosterLimit
  return <div className="pw pw-impact" aria-live="polite">
    <small>{advance ? 'If you win and this player is eligible' : outgoing ? 'If your offer is accepted' : 'After the steal'}</small>
    <strong>{incoming.playerName} in{outgoing ? ' · ' + outgoing.playerName + ' out' : ''}</strong>
    <div className="pw-line"><b>{incoming.position} depth {impact.before} → {impact.after}</b><b>Roster {impact.size}{limit > 0 && ' / ' + limit}</b></div>
    <p>{impact.delta == null ? 'No comparable starter scores yet.' : (impact.delta > 0 ? '+' : '') + impact.delta.toFixed(1) + ' pts/week vs your lowest-scoring returning ' + incoming.position + ' starter. Based on available scores from the last three weeks.'}</p>
    {outgoing && isStartingSlot(outgoing.slotType) && incoming.position === outgoing.position && <p>Check your open starter spot after the exchange.</p>}
    {outgoing && outgoing.position !== incoming.position && <p>{outgoing.position} depth {team.players.filter(p => p.position === outgoing.position).length} → {team.players.filter(p => p.position === outgoing.position).length - 1}{isStartingSlot(outgoing.slotType) ? ' · Replace your outgoing starter' : ''}</p>}
    {outgoing && <p>{data.rules.exchangeRequiresConsent ? 'No reply means no return player.' : 'An eligible offer moves on timeout unless countered.'} Without the return you’ll have {team.players.length + 1} players.</p>}
    {limit > 0 && team.players.length + 1 > limit && <p className="pr-warn">{impact.excess ? 'Over the limit.' : 'Without a return you’ll be over the limit.'} Free space within {data.rules.overflowGraceHours} hours of transfer. Nobody is dropped automatically.</p>}
  </div>
}
