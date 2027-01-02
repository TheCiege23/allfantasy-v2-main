'use client'

import {useEffect, useRef, useState} from 'react'
import type {SleeperShare} from '@/lib/rookie-order/sleeperShare'
import { useCommissionerWords } from './useCommissionerWords'
import './sleeper-share.css'

function asPng(src:string) {
  return new Promise<Blob>((resolve,reject)=>{
    const image=new Image()
    image.onload=()=>{
      try {
        const canvas=document.createElement('canvas')
        canvas.width=image.naturalWidth
        canvas.height=image.naturalHeight
        const ctx=canvas.getContext('2d')
        if(!ctx) throw new Error('Canvas unavailable')
        ctx.drawImage(image,0,0)
        canvas.toBlob(blob=>blob?resolve(blob):reject(),'image/png')
      } catch(e) { reject(e) }
    }
    image.onerror=()=>reject()
    image.src=src
  })
}

export function SleeperShareCard({id,share,onChange}:{id:string;share:SleeperShare;onChange:(shared:boolean)=>void}) {
  const w=useCommissionerWords()
  const [saving,setSaving]=useState(false)
  const [status,setStatus]=useState('')
  const [manual,setManual]=useState(false)
  const [preview,setPreview]=useState(false)
  const src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(share.graphic)
  const png=useRef<Promise<Blob>|null>(null)
  const text=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    const task=asPng(src)
    png.current=task
    task.catch(()=>{if(png.current===task) png.current=null})
  },[src])
  useEffect(()=>{if(manual) text.current?.select()},[manual])

  async function copyText() {
    try {
      await navigator.clipboard.writeText(share.announcement)
      setManual(false)
      setStatus('Announcement copied. Open Sleeper and paste it in league chat.')
    } catch {
      setManual(true)
      setStatus('Select and copy the announcement below.')
    }
  }

  async function image(save:boolean) {
    try {
      if(!save) {
        if (!navigator.clipboard?.write || typeof ClipboardItem==='undefined') throw new Error()
        await navigator.clipboard.write([new ClipboardItem({'image/png':png.current??asPng(src)})])
        setStatus('Image copied. Paste it in Sleeper chat.')
      } else {
        const blob=await (png.current??asPng(src))
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob)
        a.download='AllFantasy-'+(share.season+1)+'-rookie-order.png'
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(()=>URL.revokeObjectURL(a.href),60000)
        setStatus('PNG ready to attach in Sleeper.')
      }
    } catch {
      setPreview(true)
      setStatus(save?'Use the announcement text if this device cannot save the image.':'Image copy unavailable. Save the PNG to attach it.')
    }
  }

  async function mark(){
    setSaving(true)
    try {
      const response=await fetch('/api/commissioner/leagues/'+encodeURIComponent(id)+'/rookie-draft-order/sleeper',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({shared:!share.shared,season:share.season,version:share.version}),
      })
      if(!response.ok) throw new Error()
      const result=await response.json()
      if(result.shared!==!share.shared) throw new Error()
      onChange(result.shared)
      setStatus(result.shared?'Marked as shared. Reminders stopped.':'Sharing confirmation removed.')
    } catch { setStatus('Could not save this change. Refresh the order and try again.') }
    finally { setSaving(false) }
  }

  return <section className="af-sleeper-share" aria-label={w('Share final order in Sleeper')}>
    <div className="ss-label"><span>{share.season+1} · FINAL</span><strong>{w(share.shared?'✓ Shared':'Ready to share')}</strong></div>
    <h2>{w('Share in Sleeper')}</h2>
    <p>{w('Copy the announcement or image, then paste it into league chat. Opening Sleeper won’t post it.')}</p>
    <div className="ss-grid">
      <button onClick={copyText}>{w('Copy announcement')}</button>
      <button onClick={()=>image(false)}>{w('Copy image')}</button>
      <a href={share.url} target="_blank" rel="noopener noreferrer">{w('Open Sleeper ↗')}</a>
      <button onClick={()=>image(true)}>{w('Save PNG')}</button>
    </div>
    <div className="ss-message" role="status">{w(status)}</div>
    {manual&&<textarea aria-label={w('Final announcement')} ref={text} readOnly rows={7} value={share.announcement}/>}
    <button aria-expanded={preview} onClick={()=>setPreview(!preview)}>{w(preview?'Hide preview':'Preview announcement and image')}</button>
    {preview&&<div className="ss-preview"><pre>{share.announcement}</pre><img src={src} alt={w('Final draft order and traded picks')}/></div>}
    {share.canManage&&<div className="ss-confirm">
      <p>{w(share.shared?'Sharing confirmed. Reminders are off.':share.reminders?'After posting, mark as shared to stop daily in-app reminders.':'Sharing reminders are off in league settings.')}</p>
      <button disabled={saving} onClick={mark}>{w(saving?'Saving…':share.shared?'Undo confirmation':'Mark as shared')}</button>
    </div>}
  </section>
}
