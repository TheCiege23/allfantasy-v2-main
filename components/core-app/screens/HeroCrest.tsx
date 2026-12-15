'use client'

import { useEffect, useRef } from 'react'

export function mountCrest(layer:HTMLElement,es:boolean){
  const hero=layer.parentElement!
  const toggle=layer.querySelector('button')!
  const art=layer.querySelector<HTMLElement>('.af-ghost')!
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  const coarse=matchMedia('(pointer: coarse)')
  const controller=new AbortController()
  const opt={signal:controller.signal}
  const sensor=window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & {requestPermission?:()=>Promise<string>})|undefined
  let frame=0, timer=0, on=false, base:[number,number]|null=null
  const clamp=(n:number)=>Math.min(1,Math.max(-1,n))
  function aim(x:number,y:number){
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{
      art.style.transform='perspective(1000px) rotateX('+(-13*clamp(y))+'deg) rotateY('+(19*clamp(x))+'deg)'
    })
  }
  function pointer(e:PointerEvent){
    if(reduce.matches||on||e.pointerType==='touch')return
    const box=hero.getBoundingClientRect()
    aim(2*(e.clientX-box.left)/box.width-1,2*(e.clientY-box.top)/box.height-1)
  }
  function orientation(e:DeviceOrientationEvent){
    if(!on||reduce.matches||e.beta==null||e.gamma==null)return
    clearTimeout(timer)
    if(!base)base=[e.gamma,e.beta]
    const angle=(window.screen.orientation?.angle??0)*Math.PI/180
    const x=(e.gamma-base[0])/23,y=(e.beta-base[1])/23
    aim(x*Math.cos(angle)+y*Math.sin(angle),y*Math.cos(angle)-x*Math.sin(angle))
  }
  function stop(unavailable=false){
    window.removeEventListener('deviceorientation',orientation)
    on=false
    base=null
    clearTimeout(timer)
    aim(0,0)
    toggle.setAttribute('aria-pressed','false')
    toggle.textContent=unavailable?(es?'Sin sensor · Reintentar':'Tilt unavailable · Retry'):(es?'Activar inclinación':'Enable tilt')
  }
  function refresh(){
    stop()
    toggle.hidden=reduce.matches||!coarse.matches||!sensor||!window.isSecureContext
  }
  toggle.addEventListener('click',async()=>{
    if(on){stop();return}
    try{
      if(sensor?.requestPermission && await sensor.requestPermission()!=='granted'){stop(true);return}
      if(controller.signal.aborted||reduce.matches||document.hidden)return
      on=true
      toggle.setAttribute('aria-pressed','true')
      toggle.textContent=es?'Desactivar inclinación':'Turn tilt off'
      window.addEventListener('deviceorientation',orientation,opt)
      timer=window.setTimeout(()=>stop(true),3500)
    }catch{stop(true)}
  },opt)
  // Allow finger movement without taking over vertical scrolling or taps.
  hero.addEventListener('touchmove',e=>{
    if(on||reduce.matches||e.touches.length!==1)return
    const r=hero.getBoundingClientRect()
    aim(2*(e.touches[0].clientX-r.left)/r.width-1,2*(e.touches[0].clientY-r.top)/r.height-1)
  },{...opt,passive:true})
  function release(){if(!on)aim(0,0)}
  hero.addEventListener('touchend',release,opt)
  hero.addEventListener('touchcancel',release,opt)
  hero.addEventListener('pointermove',pointer,opt)
  hero.addEventListener('pointerleave',()=>{if(!on)aim(0,0)},opt)
  window.addEventListener('blur',()=>aim(0,0),opt)
  window.addEventListener('orientationchange',()=>{base=null;aim(0,0)},opt)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()},opt)
  reduce.addEventListener('change',refresh,opt)
  coarse.addEventListener('change',refresh,opt)
  const menu=hero.closest('main')?.querySelector<HTMLDetailsElement>('.af-lp-mobile-menu')
  if(menu){
    document.addEventListener('click', e=>{
      if(menu.open && e.target instanceof Element && (!menu.contains(e.target)||e.target.closest('a')))menu.open=false
    },opt)
    document.addEventListener('keydown',e=>{
      if(menu.open && e.key==='Escape'){menu.open=false;menu.querySelector('summary')?.focus()}
    },opt)
  }
  refresh()
  return ()=>{controller.abort();clearTimeout(timer);cancelAnimationFrame(frame)}
}

export function HeroCrest({es}:{es:boolean}){
  const layer=useRef<HTMLDivElement>(null)
  useEffect(()=>layer.current?mountCrest(layer.current,es):undefined,[es])
  return <div ref={layer} className="af-crest-layer">
    <span className="af-ghost" aria-hidden="true"/>
    <button type="button" hidden aria-pressed="false">{es?'Activar inclinación':'Enable tilt'}</button>
  </div>
}
