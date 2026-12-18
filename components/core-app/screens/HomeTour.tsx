'use client'

import type { HomeMessages } from '@/lib/i18n/landing-copy'

import { useEffect, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'

export function EndSession({text}: {text:HomeMessages}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  return <button className="af-btn af-btn--ghost aft-exit" disabled={busy} onClick={async () => {
    setBusy(true)
    try {
      const result = await signOut({redirect:false,callbackUrl:text.home})
      if (!result?.url) throw new Error()
      window.location.assign(text.home)
    } catch { setError(true); setBusy(false) }
  }}>{busy?'…':error?(text.retry):(text.signOut)}</button>
}

export function bindTour(root: HTMLElement) {
  const frame = root.querySelector<HTMLElement>('.aft-frame')!
  const rail = root.querySelector<HTMLElement>('.aft-rail')!
  const cards = Array.from(rail.querySelectorAll('article'))
  const steps = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-step]'))
  if(typeof matchMedia==="undefined" || typeof ResizeObserver==="undefined")return
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const ctl = new AbortController()
  const options = {signal:ctl.signal}
  let pin=false, gap=0, stride=1, index=0
  const pitch=()=>cards[1].offsetLeft-cards[0].offsetLeft
  function draw(p:number) {
    index=Math.round(p)
    steps.forEach((button,i)=>button.setAttribute('aria-pressed', String(i===index)))
    cards.forEach((card,i)=>{card.inert=pin && i!==index})
    frame.style.setProperty('--progress', (p+1)*100/3+'%')
  }
  function sync(){
    if(!pin)return
    const t=Math.max(0,Math.min(2,(gap-root.getBoundingClientRect().top)/stride))
    const v=Math.max(0,Math.min(1,(t%1-.18)/.64))
    const p=Math.floor(t)+v*v*(3-2*v)
    rail.scrollLeft=p*pitch()
    draw(p)
  }
  function layout(){
    const height=frame.offsetHeight
    pin=!reduced.matches && height+20<=innerHeight
    gap=Math.max(0,(innerHeight-height)/2)
    stride=Math.max(520,innerHeight*.92)
    root.classList.toggle('aft-pin',pin)
    root.style.height=pin?height+2*stride+'px':'auto'
    frame.style.top=pin?gap+'px':'auto'
    if(pin)sync()
    else draw(Math.min(2,rail.scrollLeft/(pitch()||1)))
  }
  function go(i:number){
    const n=Math.min(2,Math.max(0,i))
    if(pin)window.scrollTo({top:scrollY+root.getBoundingClientRect().top-gap+stride*n,behavior:'smooth'})
    else rail.scrollTo({left:n*pitch(),behavior:'smooth'})
  }
  steps.forEach((button,i)=>button.addEventListener('click',()=>go(i),options))
  rail.addEventListener('scroll',()=>{if(!pin&&!reduced.matches)draw(Math.min(2,Math.max(0,rail.scrollLeft/(pitch()||1))))},options)
  let x=0,y=0,last=-500
  rail.addEventListener('touchstart',e=>{
    x=e.touches.length===1 && !(e.target instanceof HTMLInputElement)?e.touches[0].clientX:NaN
    y=e.touches[0].clientY
  },options)
  rail.addEventListener('touchend',e=>{
    const dx=x-e.changedTouches[0].clientX
    if(pin && Math.abs(dx)>Math.max(45,Math.abs(y-e.changedTouches[0].clientY)))go(index+Math.sign(dx))
  },options)
  rail.addEventListener('wheel',e=>{
    if(!pin||e.ctrlKey||Math.abs(e.deltaX)<=Math.abs(e.deltaY))return
    e.preventDefault()
    if(performance.now()-last>350)go(index+Math.sign(e.deltaX))
    last=performance.now()
  },{...options,passive:false})
  window.addEventListener('resize',layout,options)
  window.addEventListener('scroll',sync,options)
  reduced.addEventListener('change',layout,options)
  const observer=new ResizeObserver(layout)
  observer.observe(frame)
  layout()
  return ()=>{ctl.abort();observer.disconnect()}
}

export function HomeTour({text,platforms}:{text:HomeMessages,platforms:readonly string[]}){
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>root.current?bindTour(root.current):undefined,[])
  const [premium,setPremium]=useState(false)
  const [bid,setBid]=useState(8)
  const [swap,setSwap]=useState(false)
  const labels=text.steps
  return <section className="aft" id="demo" tabIndex={-1}>
    <span className="aft-kicker">{text.sports}</span>
    <h2>{text.leagues} <em>{text.place}</em></h2>
    <p>{text.intro}</p>
    <div className="aft-chips">{['NFL','NBA','MLB','NHL','NCAAF',text.college,text.soccer].map(s=><span key={s}>{s}</span>)}</div>
    <div className="aft-chips"><b>{text.imports}</b>{platforms.map(s=><span key={s}>{s}</span>)}</div>
    <div ref={root}>
      <div className="aft-frame">
        <div className="aft-line"><b>{text.sample}</b><a href="#aft-more">{text.skip} ↓</a></div>
        <div className="aft-steps">{labels.map((s,i)=><button type="button" data-step={i} aria-label={s} key={s}>{s}</button>)}</div>
        <div className="aft-track"/>
        <div className="aft-rail">
          <article>
            <div><h3>{text.offer}</h3>
            <p>{text.tradeBody}</p>
            <button aria-label={`TE +0.5 ${text.teLabel}`} data-premium="" aria-pressed={premium} onClick={()=>setPremium(!premium)}>TE +0.5</button></div>
            <div aria-live="polite"><strong data-diff="">{premium?'+2.0':'−1.0'}</strong> {text.points}
            <p>WR · Rivers <b>12.0</b></p><meter min="0" max="16" value="12"/>
            <p>TE · Cole <b data-score="">{premium?'14.0':'11.0'}</b></p><meter data-meter="" min="0" max="16" value={premium?14:11}/>
            <p>{text.gradeLimit}</p></div>
          </article>
          <article><div><h3>{text.waiver}</h3><p>{text.waiverBody}</p></div>
          <div><label>{text.bid} <b data-bid="">{bid} FAAB</b><input type="range" min="0" max="40" value={bid} onChange={e=>setBid(+e.target.value)}/></label>
          <strong data-left="">{40-bid}</strong> {text.balance}</div></article>
          <article><div><h3>{text.schedule}</h3><p>{text.scheduleBody}</p>
          <button data-swap="" aria-pressed={swap} onClick={()=>setSwap(!swap)}>{text.swap}</button></div>
          <div aria-live="polite"><strong data-record="">{swap?'8–2':'5–5'}</strong><p>{text.same}</p></div></article>
        </div>
      </div>
    </div>
    <div id="aft-more"><h3>{text.grade}</h3>
    <p><b className="aft-emphasis">{text.leagueValue}</b>{text.gradeBody}</p>
    <a href="/demo">{text.fullDemo} →</a></div>
  </section>
}

export function HomePlans({text,plans}:{text:HomeMessages,plans:{name:string,month:number|null,year:number|null}[]}){
  const [yearly,setYearly]=useState(false)
  return <section className="aft" data-hide-in-ios-app id="pricing" tabIndex={-1}>
    <span className="aft-kicker">{text.pricing}</span>
    <h2>{text.create} <em>{text.free}</em></h2>
    <button data-year="" aria-pressed={yearly} onClick={()=>setYearly(!yearly)}>{yearly?(text.monthlySwitch):(text.annualSwitch)}</button>
    <div className="aft-prices" aria-live="polite">{plans.map(p=>{
      const value=yearly?p.year:p.month
      return <div key={p.name}><b>{p.name}</b><strong data-month={p.month} data-yearly={p.year}>{value==null?'—':'$'+value.toFixed(2)}</strong>
        <span data-cycle="">{yearly?(text.annual):(text.monthly)}</span></div>
    })}</div>
    <a href="/pricing">{text.compare} →</a>
  </section>
}
