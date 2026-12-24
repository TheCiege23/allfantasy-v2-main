'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { AfCrest } from '../AfCrest'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import type { OutlookLeague } from '@/lib/core-app/seasonOutlook'
import { bestLineup } from '@/lib/core-app/outlookScenario'
import { pct } from '@/lib/core-app/outlookCopy'
import type { ForcedResult } from '@/lib/core-app/outlookSim'
import { difficulty, race, winBounds } from '@/lib/decision-os/playoff-push/race'
import { recap } from '@/lib/decision-os/playoff-push/postseason'
import './playoff-push.css'

const pctLabel = (v:number) => pct(v) + '%'
function art(l: OutlookLeague) {
  const poster = SPORT_MEDIA[l.sport?.toUpperCase() ?? '']?.poster
  return poster ? { backgroundImage: 'linear-gradient(95deg,#08152bf7,#08152bc4 68%,#08152b80),url("' + poster + '")' } : {}
}

function Gauge({ value }: { value: number }) {
  return <div className="af-push-dial">
    <svg viewBox="0 0 80 80" aria-hidden="true">
      <circle cx="40" cy="40" r="35" stroke="#ffffff25" />
      <circle cx="40" cy="40" r="35" pathLength="100" stroke="currentColor" strokeDasharray={value + ' 100'} />
    </svg>
    <b>{pctLabel(value)}</b>
  </div>
}

export function PushPortfolio({ leagues }: { leagues: OutlookLeague[] }) {
  const es = useOptionalLanguage().language === 'es'
  const rows = leagues.filter(l => l.you?.modelled && l.weeksRemaining > 0)
    .sort((a,b) => Number(!!a.you!.status)-Number(!!b.you!.status) ||
      Math.abs(a.you!.playoffPct-50)-Math.abs(b.you!.playoffPct-50))
  if (!rows.length) return null
  return <section className="af-push">
    <h2>Playoff Push</h2>
    <p>{es ? 'Primero, las carreras más abiertas. Probabilidad de clasificar.' : 'Closest races first · chance to make the playoffs'}</p>
    <div className="af-push-strip">{rows.map(l => {
      const you = l.you!
      return <Link key={l.leagueId} className="af-push-art" style={art(l)}
        href={'/core/season-outlook?league=' + encodeURIComponent(l.leagueId) + '#playoff-push'}>
        <div><small>{l.sport} · {l.platform}</small><h3>{l.leagueName}</h3>
          {you.status === 'clinched' ? (es ? 'Clasificado' : 'Clinched') : you.status === 'eliminated' ?
            (es ? 'Eliminado' : 'Eliminated') : '#' + you.seed + ' · ' + you.wins + '–' + you.losses + (you.ties ? '–'+you.ties : '')}
        </div><Gauge value={you.playoffPct} />
      </Link>
    })}</div>
  </section>
}

function Bar({label, value}: {label:string; value:number}) {
  return <div className="af-push-bar"><span>{label}</span><div><i style={{width: value + '%'}} /></div><b>{pctLabel(value)}</b></div>
}

export function PlayoffPush({league:l}: { league: OutlookLeague }) {
  const es = useOptionalLanguage().language === 'es'
  const you = l.you
  if (!you) return null
  const evidence = l.push?.evidence
  const rounds = evidence?.rounds ?? []
  const name = (id:string) => l.teams.find(t=>t.rosterId===id)?.name || (es?'Equipo sin nombre':'Unnamed team')
  const seed = evidence?.seed
  const headline = l.leagueName + ' · ' + l.season + ' · ' + (l.sport ?? '')
  return <section className="af-push" id="playoff-push">
    <div className="af-push-art" style={art(l)}>
      <AfCrest size={42} />
      <div><small>{headline}</small><h2>Playoff Push</h2>
        {seed != null ? (es?'Cabeza de serie ':'Official seed ')+'#'+seed :
          (es?'Posición del modelo ':'Model rank ')+'#'+you.seed}
        {' · '}{you.wins}–{you.losses}{you.ties ? '–'+you.ties : ''}
      </div>
      {you.modelled && l.weeksRemaining > 0 && <Gauge value={you.playoffPct}/>}
    </div>
    {rounds.length > 0 ? <div className="af-push-grid">{rounds.map(r=>{
      const stats = recap(r,l.push?.regularMean ?? null)
      return <article key={r.round}>
        <small>{es?'Ronda ':'Round '}{r.round} · {r.result ?? (es?'Pendiente':'Pending')}</small>
        <h3>{name(r.opponent)}</h3>
        {stats && <><b>{r.scored} – {r.allowed}</b>
          <p>{stats.margin === 0 ? (es?'Empate resuelto':'Decided on a tiebreak') :
            (es?'Margen ':'Margin ') + stats.margin.toFixed(2)}</p>
          {stats.vsNormal != null && <p>{stats.vsNormal>0?'+':''}{stats.vsNormal.toFixed(2)}
            {es?' vs. tu promedio regular':' vs. your regular-season average'}</p>}</>}
      </article>
    })}</div> : !l.weeksRemaining && <p>{es?'Sin rondas verificadas todavía.':'No verified championship rounds on file yet.'}</p>}
    {l.weeksRemaining > 0 && you.modelled && l.focus &&
      <Road key={l.leagueId + ':' + l.season + ':' + l.focus.scenario.seed} l={l} es={es}/>}
  </section>
}

function Road({l,es}:{l:OutlookLeague;es:boolean}) {
  const model = l.focus!.scenario
  const {sim,seed} = model
  const id = l.you!.rosterId
  const [picks,setPicks] = useState<ForcedResult[]>([])
  const [open,setOpen] = useState(false)
  const [copied,setCopied] = useState(false)
  const [adjust,setAdjust] = useState(true)
  const bounds = useMemo(()=>winBounds(sim,id,!!l.push?.certified),[sim,id,l.push?.certified])
  const losses = useMemo(()=>{
    if (!l.push?.injuriesCurrent || !model.basisWeek || Number(model.basisWeek.season)!==l.season) return []
    const week = model.basisWeek.week
    return model.teams.flatMap(t=>{
      if (!t.players.some(p=>p.injury?.kind==='out') || !model.slots.length ||
          t.players.some(p=>p.slot==='S' && p.points==null)) return []
      const pool = t.players.filter(p=>p.slot==='S'||p.slot==='B')
      const now = bestLineup(pool,model.slots,week)
      const full = bestLineup(pool.map(p=>({...p,injury:null})),model.slots,week)
      const points = now.points-full.points
      if (points>=0 || now.unknown.length || now.unfilled.length || full.unfilled.length) return []
      return [{rosterId:t.rosterId,points,fromWeek:week,toWeek:week}]
    })
  },[model,l.push?.injuriesCurrent,l.season])
  const result = useMemo(()=>open ? race(sim,id,seed,picks,adjust?losses:[]) : null,[open,sim,id,seed,picks,adjust,losses])
  const name = (team:string) => l.teams.find(t=>t.rosterId===team)?.name || (es?'Sin nombre':'Unnamed')
  const teams = sim.teams.filter(t=>t.profile)
  const mean = teams.reduce((s,t)=>s+t.profile!.mu,0)/teams.length
  const spread = teams.reduce((s,t)=>s+t.profile!.sigma,0)/teams.length
  const weekLabel = es?'Periodo ':'Period '
  const brief = [l.leagueName+' · '+l.season+' · Playoff Push',
    ...l.teams.filter(t=>t.modelled).map(t=>'#'+t.seed+' '+name(t.rosterId)+' · '+pctLabel(t.playoffPct)),
    es?'Estimaciones de clasificación de AllFantasy':'AllFantasy playoff estimates'].join('\n')
  return <>
    {bounds && <div className="af-push-grid">
      <article><small>{es?'Mínimo posible':'Fewest possible wins left'}</small>
        <h3>{bounds.minimum ?? (bounds.exhaustive ? (es?'Sin camino':'No path') : '—')}</h3>
        {es?'Con desempates a favor':'With favorable tiebreaks'}</article>
      <article><small>{es?'Victorias suficientes':'Sufficient wins left'}</small>
        <h3>{bounds.sufficient ?? (es?'Sin garantía':'No guarantee found')}</h3>
        {es?'Incluso perdiendo desempates':'Even losing tiebreaks'}</article>
    </div>}
    <p>{bounds ? (es?'Calendario original sin nuevos empates.':'Original schedule, assuming no new draws.') :
      (es?'Sin garantías con estos datos o reglas.':'No certified win target under the available schedule and rules.')}</p>
    {bounds?.required.map((g,i)=><p key={i}>{weekLabel}{g.week} · {es?'Debe ganar ':'Must win: '}
      <b>{name(g.winner)}</b> vs {name(g.a===g.winner?g.b:g.a)}</p>)}
    <div className="af-push-actions">
      <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?(es?'Cerrar':'Close'):(es?'Simular resultados':'Explore weekly paths')}</button>
      <button type="button" onClick={async()=>{try {await navigator.clipboard.writeText(brief);setCopied(true)}catch{window.prompt('Playoff Push',brief)}}}>
        {copied?(es?'Copiado':'Copied'):(es?'Copiar informe de liga':'Copy league race report')}</button>
    </div>
    {result && <>
      <p>{es?'3.000 simulaciones · escenario privado':'3,000 simulations · private scenario'}</p>
      {losses.length ? <label><input type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/>
        {es?' Ajustar por bajas confirmadas · periodo ':' Model confirmed absences · period '}{model.basisWeek?.week}</label>
        : <p>{es?'Sin ajuste de lesiones verificable.':'No verified injury adjustment available.'}</p>}
      <h3 aria-live="polite">{pctLabel(result.playoff)} {es?'clasificación':'playoffs'} · {pctLabel(result.title)} {es?'campeón':'title'}</h3>
      {result.seeds.map((v,i)=><Bar key={i} label={i?'#'+i:(es?'Fuera':'Miss')} value={v}/>)}
      {picks.length>0 && <button type="button" onClick={()=>setPicks([])}>{es?'Restablecer':'Clear picks'}</button>}
      <p>{es?'Dificultad de 0 a 100 según resultados y puntuación. La actividad no cambia las probabilidades.':
        'Difficulty uses record (40%) and scoring strength (60%). Recent moves cover three periods and do not affect odds.'}</p>
      {result.weeks.map(w=><article key={w.week}>
        <small>{weekLabel}{w.week}</small>
        {w.mine.map((g,i)=>{
          const other = g.a===id?g.b:g.a
          const team = sim.teams.find(t=>t.rosterId===other)
          const loss = adjust ? losses.find(x=>x.rosterId===other && x.fromWeek===w.week) : null
          const d = team ? difficulty(team,mean,spread,loss ? -loss.points : null) : null
          return <div key={i}><h3>vs {name(other)} {d!=null && ' · '+d+'/100'}</h3>
            {team && <span>{team.wins}–{team.losses} · </span>}
            {l.push?.evidence?.recent.includes(other)?(es?'Movimiento reciente':'Recent roster move'):(es?'Actividad desconocida':'Activity unknown')}
            {loss && <p>{loss.points.toFixed(1)} {es?'pts por lesiones':'pts from absences'}</p>}
            {g.ifA!=null && g.ifB!=null && <p>{es?'Clasificación si ganas ':'Playoffs with a win '}{pctLabel(g.a===id?g.ifA:g.ifB)}
              {es?' · derrota ':' · loss '}{pctLabel(g.a===id?g.ifB:g.ifA)}</p>}
          </div>
        })}
        {w.others.slice(0,3).map((g,i)=><div key={i}>
          <b>{es?'Apoya a ':'Root for '}{name(g.root)} · +{g.gap.toFixed(1)} {es?'puntos':'percentage points'}</b>
          <Bar label={name(g.a)} value={g.ifA!}/><Bar label={name(g.b)} value={g.ifB!}/>
        </div>)}
        <details><summary>{es?'Elige ganadores':'Pick winners'}</summary>
          {w.rows.map((g,i)=>{
            const matches=(p:ForcedResult)=>p.week===g.week&&p.a===g.a&&p.b===g.b
            return <label key={i}>{name(g.a)} vs {name(g.b)}
              <select value={picks.find(matches)?.winner??''} onChange={e=>{
                const winner=e.target.value
                setPicks(old=>[...old.filter(p=>!matches(p)),...(winner?[{week:g.week,a:g.a,b:g.b,winner}]:[])])
              }}><option value="">{es?'Simular':'Simulate'}</option>
                {[g.a,g.b].map(t=><option key={t} value={t}>{name(t)}</option>)}</select></label>
          })}
        </details>
      </article>)}
    </>}
  </>
}
