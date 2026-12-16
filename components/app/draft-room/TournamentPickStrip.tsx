'use client'

import type { DraftPickSnapshot } from '@/lib/live-draft-engine/types'
import { PlayerAvatar } from './PlayerAvatar'
import './tournament-live.css'


type Selection = Pick<DraftPickSnapshot,'id'|'pickLabel'|'playerName'|'position'|'playerImageUrl'|'team'|'displayName'|'overall'|'pickEditorEmpty'|'source'>

export function TournamentPickStrip({picks, turn, mine, animate, inspect}: {
  picks: readonly Selection[]
  turn: {pickLabel:string; displayName?:string|null} | null
  mine:boolean
  animate:boolean
  inspect?:(overall:number)=>void
}) {
  const latest = picks.reduce<Selection | undefined>((last,pick) =>
    !pick.pickEditorEmpty && pick.playerName?.trim() && pick.source !== 'keeper' &&
    (!last || last.overall < pick.overall) ? pick : last, undefined)
  return <section className="td-strip" aria-label="Draft picks" data-animate={animate}>
    {latest ? <button type="button" className="td-latest" disabled={!inspect} onClick={()=>inspect?.(latest.overall)}
      aria-label={(inspect?'Inspect pick ':'Picked ')+latest.pickLabel+' · '+latest.playerName}>
      <span key={latest.id} className="td-face">
        <PlayerAvatar headshotUrl={latest.playerImageUrl} displayName={latest.playerName}
          position={latest.position} teamAbbr={latest.team} size={40}/>
      </span>
      <span aria-live="polite" aria-atomic="true">
        <small>Picked · {latest.pickLabel} · {latest.position} {latest.team}</small>
        <strong key={latest.id}>{latest.playerName}</strong>
      </span>
    </button> : <strong className="td-opening">Draft night</strong>}
    {turn && <span className="td-turn" data-mine={mine} role="status">
      <small>On the clock · {turn.pickLabel}</small>
      <strong>{mine?'Your pick':turn.displayName || 'Awaiting manager'}</strong>
    </span>}
  </section>
}
