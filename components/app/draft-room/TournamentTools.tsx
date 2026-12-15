'use client'

import { CommissionerMenu, type RoomControls } from './CommissionerMenu'
import { useState } from 'react'
import { ListOrdered, MessagesSquare, Sparkles } from 'lucide-react'
import './tournament-tools.css'

export const draftFocus: Record<string,string> = {
  NFL: 'Check bye weeks and touches before adding another running back.',
  NBA: 'Compare projected minutes and usage across your guards and forwards.',
  MLB: 'Balance hitters and pitchers. Check category needs in roto leagues.',
  NHL: 'Compare power-play roles and expected goalie starts.',
  NCAAF: 'Check depth charts and open dates before choosing your next starter.',
  NCAAB: 'Compare starting roles, minutes and conference schedules.',
  SOCCER: 'Check expected starts, set pieces and upcoming fixtures.',
}

export type DraftTool = 'queue' | 'chimmy' | 'chat'

export function TournamentTools({sport, queued, unread, open, commissioner}: {
  commissioner?:RoomControls
  sport:string; queued:number; unread:number; open:(tool:DraftTool)=>void
}) {
  const code=sport.toUpperCase()
  return <nav className="td-tools" aria-label={code+' draft tools'}>
    <strong>{code}</strong>
    <button type="button" onClick={()=>open('queue')} title={code+' draft queue'}>
      <ListOrdered aria-hidden/>Queue <b>{queued}</b>
    </button>
    <button type="button" onClick={()=>open('chimmy')} title={draftFocus[code] || 'Draft intelligence'}>
      <Sparkles aria-hidden/>Chimmy<span> Intelligence</span>
    </button>
    <button type="button" aria-label="Draft chat" onClick={()=>open('chat')} title={code+' draft chat and pick updates'}>
      <MessagesSquare aria-hidden/><span>Draft </span>Chat
      {unread>0 && <b aria-label={unread+' unread'}>{unread>99?'99+':unread}</b>}
    </button>
    {commissioner && <CommissionerMenu room={commissioner} sport={code}/>}
  </nav>
}

export function ManagerPortrait({url,name}:{url?:string|null;name:string}) {
  const [failed,setFailed]=useState<string>()
  const initials=name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase()
  return <span className="td-portrait" aria-hidden="true">
    {url && url!==failed && /^(https?:\/\/|\/(?![\/\\]))/i.test(url)
      ? <img src={url} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(url)}/>
      : initials || '?'}
  </span>
}
