'use client'

import { useEffect, useRef, useState } from 'react'
import { signOut } from 'next-auth/react'

export function EndSession({es}: {es:boolean}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  return <button className="af-btn af-btn--ghost aft-exit" disabled={busy} onClick={async () => {
    setBusy(true)
    try {
      const result = await signOut({redirect:false,callbackUrl:es?'/?lang=es':'/'})
      if (!result?.url) throw new Error()
      window.location.assign(es?'/?lang=es':'/')
    } catch { setError(true); setBusy(false) }
  }}>{busy?'…':error?(es?'Reintentar':'Retry sign out'):(es?'Salir':'Sign out')}</button>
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

export function HomeTour({es,platforms}:{es:boolean,platforms:readonly string[]}){
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>root.current?bindTour(root.current):undefined,[])
  const [premium,setPremium]=useState(false)
  const [bid,setBid]=useState(8)
  const [swap,setSwap]=useState(false)
  const t=(en:string,esp:string)=>es?esp:en
  const labels=es?['Cambios','Waivers','Récord']:['Trades','Waivers','Standings']
  return <section className="aft" id="demo" tabIndex={-1}>
    <span className="aft-kicker">{t('Seven sports · One dashboard','Siete deportes · Un panel')}</span>
    <h2>{es?<>Todas tus ligas, <em>en un solo lugar.</em></>:<>All your leagues, <em>one place to check.</em></>}</h2>
    <p>{t('Keep playing where you do now. Import your leagues to check lineups, weigh trade offers and prep for the draft. Or start a new league here. Features vary by sport and platform.','Sigue jugando donde siempre. Importa tus ligas para revisar alineaciones, evaluar ofertas y preparar el draft, o crea una liga aquí. Las funciones varían según el deporte y la plataforma.')}</p>
    <div className="aft-chips">{['NFL','NBA','MLB','NHL','NCAAF',t('NCAAB · Men','NCAAB · Masculino'),t('Soccer','Fútbol')].map(s=><span key={s}>{s}</span>)}</div>
    <div className="aft-chips"><b>{t('Imports','Importaciones')}</b>{platforms.map(s=><span key={s}>{s}</span>)}</div>
    <div ref={root}>
      <div className="aft-frame">
        <div className="aft-line"><b>{t('Try the demo · Sample data','Prueba la demo · Datos de ejemplo')}</b><a href="#aft-more">{t('Skip tour','Saltar recorrido')} ↓</a></div>
        <div className="aft-steps">{labels.map((s,i)=><button type="button" data-step={i} aria-label={s} key={s}>{s}</button>)}</div>
        <div className="aft-track"/>
        <div className="aft-rail">
          <article>
            <div><h3>{t('Would you take this trade?','¿Aceptarías este cambio?')}</h3>
            <p>{t('You give up Rivers for Cole. Both fit your FLEX. Cole is projected for six catches. Turn on the tight end bonus and see who comes out ahead.','¿Cambiar a Rivers por Cole? Ambos caben en FLEX. Se proyectan seis recepciones para Cole. Prueba medio punto extra por recepción para alas cerradas.')}</p>
            <button aria-label={es?"Bonificación de medio punto por recepción para alas cerradas":"Extra half point per tight end reception"} data-premium="" aria-pressed={premium} onClick={()=>setPremium(!premium)}>TE +0.5</button></div>
            <div aria-live="polite"><strong data-diff="">{premium?'+2.0':'−1.0'}</strong> {t('points this week','puntos esta semana')}
            <p>WR · Rivers <b>12.0</b></p><meter min="0" max="16" value="12"/>
            <p>TE · Cole <b data-score="">{premium?'14.0':'11.0'}</b></p><meter data-meter="" min="0" max="16" value={premium?14:11}/>
            <p>{t('This shows the change in projected FLEX points. A full grade also considers the rest of your roster.','Ejemplo de puntuación, sin calificar toda la oferta.')}</p></div>
          </article>
          <article><div><h3>{t('What’s four extra points worth?','¿Cuánto pagarías por cuatro puntos?')}</h3><p>{t('Your backup is projected for 8 points. There’s a free agent projected for 12. How much of your remaining 40 FAAB credits would you bid?','Tu suplente proyecta 8 puntos y un agente libre, 12. Ajusta tu oferta con un presupuesto de 40 créditos FAAB.')}</p></div>
          <div><label>{t('Your bid','Tu oferta')} <b data-bid="">{bid} FAAB</b><input type="range" min="0" max="40" value={bid} onChange={e=>setBid(+e.target.value)}/></label>
          <strong data-left="">{40-bid}</strong> {t('FAAB credits left if you win','créditos FAAB si ganas la puja')}</div></article>
          <article><div><h3>{t('Was it your team or the schedule?','¿Mal equipo o calendario difícil?')}</h3><p>{t('You’re 5–5. What if you’d played the Foxes’ opponents each week? Swap schedules to find out.','Mantén tus puntos semanales y cambia de rivales con los Foxes.')}</p>
          <button data-swap="" aria-pressed={swap} onClick={()=>setSwap(!swap)}>{t('Swap schedules','Cambiar calendario')}</button></div>
          <div aria-live="polite"><strong data-record="">{swap?'8–2':'5–5'}</strong><p>{t('Same ten scores. Only the opponents change.','Diez semanas con los mismos puntos anotados.')}</p></div></article>
        </div>
      </div>
    </div>
    <div id="aft-more"><h3>{t('What goes into a trade grade?','¿Cómo se evalúa un cambio?')}</h3>
    <p><b className="aft-emphasis">{es?"Tu liga cambia el valor de cada jugador. ":"Your league changes what a player is worth. "}</b>{t('A second quarterback might sit on your bench in one league and start every week in Superflex. Decision OS weighs your scoring rules, roster needs and draft picks. Ask Chimmy what tipped the grade, then revisit the deal in the offseason.','Decision OS considera la puntuación, las necesidades del equipo y el valor de jugadores y selecciones. Superflex permite un segundo quarterback. Una selección futura puede valer más en reconstrucción. Consulta a Chimmy y revisa los cambios al acabar la temporada.')}</p>
    <a href="/demo">{t('Open the full demo league','Abrir la liga de demostración')} →</a></div>
  </section>
}

export function HomePlans({es,plans}:{es:boolean,plans:{name:string,month:number|null,year:number|null}[]}){
  const [yearly,setYearly]=useState(false)
  return <section className="aft" data-hide-in-ios-app id="pricing" tabIndex={-1}>
    <span className="aft-kicker">{es?'Precios · USD':'Pricing · USD'}</span>
    <h2>{es?<>Crear una liga es <em>gratis.</em></>:<>Start a league <em>for free.</em></>}</h2>
    <button data-year="" aria-pressed={yearly} onClick={()=>setYearly(!yearly)}>{yearly?(es?'Ver precios mensuales':'Show monthly prices'):(es?'Ver precios anuales':'Show yearly prices')}</button>
    <div className="aft-prices" aria-live="polite">{plans.map(p=>{
      const value=yearly?p.year:p.month
      return <div key={p.name}><b>{p.name}</b><strong data-month={p.month} data-yearly={p.year}>{value==null?'—':'$'+value.toFixed(2)}</strong>
        <span data-cycle="">{yearly?(es?'al año':'per year'):(es?'al mes':'per month')}</span></div>
    })}</div>
    <a href="/pricing">{es?'Comparar planes y prestaciones':'Compare plans and benefits'} →</a>
  </section>
}
