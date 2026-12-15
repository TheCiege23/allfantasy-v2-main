'use client'

import { useRef, useState } from 'react'
import { ChevronRight, Megaphone, Pause, Play, Settings, SlidersHorizontal, ShieldCheck, X } from 'lucide-react'
import './commissioner-menu.css'

export type RoomControls = {
  name:string
  status:string
  format:string
  busy?:boolean
  changeClock?:(action:'pause'|'resume')=>void
  announce:()=>void
  preferences:()=>void
  advanced:()=>void
}

export function CommissionerMenu({room,sport}:{room:RoomControls;sport:string}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [confirm,ask]=useState<'pause'|'resume'|null>(null)
  const live=room.status==='in_progress'
  const paused=room.status==='paused'
  const action=live?'pause':'resume'
  const canChange=!!room.changeClock && (live||paused)
  const confirming=canChange && confirm===action
  const label=live?'Pause draft':'Resume draft'
  const close=()=>dialog.current?.close()
  function go(fn:()=>void){close();fn()}
  const options=[
    {label:'Announcement',icon:Megaphone,run:room.announce},
    {label:'Draft room settings',icon:SlidersHorizontal,run:room.preferences},
    {label:'All commissioner controls',icon:ShieldCheck,run:room.advanced},
  ]
  return <>
    <button type="button" className="td-gear" aria-haspopup="dialog" aria-label="Commissioner settings"
      title="Commissioner settings" onClick={()=>{ask(null);dialog.current?.showModal();dialog.current?.querySelector("h2")?.focus()}}>
      <Settings aria-hidden="true"/>
    </button>
    <dialog className="td-menu" aria-label="Commissioner settings" ref={dialog}
      onClick={e=>{if(e.target===e.currentTarget)close()}}>
      <div className="td-menu-inner">
        <header>
          <div><small>{sport} · {room.format} draft</small><h2 tabIndex={-1}>Commissioner settings</h2></div>
          <button type="button" aria-label="Close settings" onClick={close}><X/></button>
        </header>
        <div className="td-room"><span>{room.name}</span>
          <strong data-live={live}>{live?'Live':paused?'Paused':room.status.replaceAll('_',' ')}</strong>
        </div>
        {confirming ? <div className="td-confirm">
          <p role="status">{live?'Pause the draft for everyone in this room?':'Resume the draft for everyone in this room?'}</p>
          <button type="button" onClick={()=>ask(null)}>Cancel</button>
          <button type="button" disabled={room.busy} onClick={()=>go(()=>room.changeClock?.(action))}>{label}</button>
        </div> : <>
          {canChange && <button className="td-option" type="button" disabled={room.busy} onClick={()=>ask(action)}>
            {live?<Pause/>:<Play/>}{label}<ChevronRight/>
          </button>}
          {options.map(({label,icon:Icon,run})=><button type="button" className="td-option" key={label} onClick={()=>go(run)}>
            <Icon/>{label}<ChevronRight/>
          </button>)}
        </>}
      </div>
    </dialog>
  </>
}
