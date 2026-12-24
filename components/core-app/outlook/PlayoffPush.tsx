'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { AfCrest } from '../AfCrest'
import { useMessages } from '@/components/i18n/useMessages'
import { pushMessages } from '@/lib/core-app/messages/playoffPush'
import { SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import type { OutlookLeague } from '@/lib/core-app/seasonOutlook'
import { bestLineup } from '@/lib/core-app/outlookScenario'
import { pct } from '@/lib/core-app/outlookCopy'
import type { ForcedResult } from '@/lib/core-app/outlookSim'
import { difficulty, race, winBounds } from '@/lib/decision-os/playoff-push/race'
import { recap } from '@/lib/decision-os/playoff-push/postseason'
import './playoff-push.css'

// Render the league table locally. No private moves, roster IDs, injuries or
// activity leave the page and no social account is contacted.
async function saveCard(l:OutlookLeague, copy:typeof pushMessages.en) {
  const rows = l.teams.filter(t=>t.modelled)
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 380 + 74 * rows.length
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = '#0b1736'
  ctx.fillRect(0,0,1080,canvas.height)
  const paint = async (src:string|undefined,x:number,y:number,w:number,h:number) => {
    if (!src?.startsWith('/') || src.startsWith('//')) return
    const img = new Image()
    img.src = src
    try { await img.decode(); ctx.drawImage(img,x,y,w,h) } catch { /* Keep the text card. */ }
  }
  ctx.globalAlpha = .26
  await paint(SPORT_MEDIA[l.sport?.toUpperCase() ?? '']?.poster,0,0,1080,265)
  ctx.globalAlpha = 1
  await paint('/af-crest-transparent.png',20,10,140,140)
  ctx.fillStyle='#62dbff'
  ctx.font='bold 32px system-ui'
  ctx.fillText('ALLFANTASY   /   PLAYOFF PUSH',160,92)
  ctx.fillStyle='#f4f2ec'
  ctx.font='bold 50px system-ui'
  ctx.fillText(l.leagueName,56,186,960)
  ctx.font='28px system-ui'
  ctx.fillText([l.sport,l.season,copy.estimatedChances].join('  ·  '),56,237)
  rows.forEach((t,i)=>{
    const y=320+i*74
    ctx.fillStyle='#f4f2ec'
    ctx.fillText('#'+t.seed+'  '+(t.name || (copy.team)),56,y,460)
    ctx.fillStyle='#264469'
    ctx.fillRect(550,y-18,325,14)
    ctx.fillStyle='#22c3f2'
    ctx.fillRect(550,y-18,3.25*t.playoffPct,14)
    ctx.fillText(pctLabel(t.playoffPct),905,y)
  })
  ctx.fillText('AllFantasy.ai   /   '+l.assumptions.computedAt.slice(0,10),56,canvas.height-36)
  canvas.toBlob(blob=>{
    if (!blob) return
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download='AllFantasy-Playoff-Push-'+l.season+'.png'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  })
}

const pctLabel = (v:number) => pct(v) + '%'
function art(l: Pick<OutlookLeague,'sport'>) {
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

export function TableRaces({rows}:{rows: import('@/lib/core-app/seasonOutlookStatusRows').OutlookWithheld[]}) {
  const copy = useMessages(pushMessages)
  const labels = {
    roto: 'Rotisserie', categories: copy.categories,
    'season-points': copy.seasonPoints,
    'points-only': copy.pointsSeeding,
  }
  return <section className="af-push">
    <h2>{copy.standingsTitle}</h2>
    <p>{copy.standingsNote}</p>
    <div className="af-push-grid">{rows.map(row=>{
      const t=row.table
      if (!t || !row.leagueId) return null
      return <article key={row.leagueId} className="af-push-art" style={art(row)}>
        <div><small>{row.sport} · {labels[t.mode]}</small>
          <h3><Link href={'/core/standings?league='+encodeURIComponent(row.leagueId)}>{row.leagueName} ↗</Link></h3>
          <b>#{t.rank} / {t.size}</b>
          {t.record && <> · {t.record}</>}
          {t.points!=null && <> · {t.points} pts</>}
          {t.field!=null && <p>{copy.spots} · {t.field}</p>}
          {t.toTie!=null && <p>{t.toTie} {copy.toTie} #{t.nextRank}</p>}
          {!!t.scenarios?.length && <details>
            <summary>{copy.rankLab}</summary>
            <p>{t.mode==='categories'?copy.categoryLab:copy.pointLab}</p>
            {t.scenarios.map(s=><p key={s.delta}>
              {s.delta>0?'+':''}{s.delta} → #{s.rank}{s.tied>0 && '–'+(s.rank+s.tied)}
              <progress aria-label={copy.rankLab} max={t.size} value={t.size-s.rank+1}/>
            </p>)}
          </details>}
        </div>
      </article>
    })}</div>
  </section>
}

export function PushPortfolio({ leagues }: { leagues: OutlookLeague[] }) {
  const copy = useMessages(pushMessages)
  const rows = leagues.filter(l => l.you?.modelled && l.weeksRemaining > 0)
    .sort((a,b) => Number(!!a.you!.status)-Number(!!b.you!.status) ||
      Math.abs(a.you!.playoffPct-50)-Math.abs(b.you!.playoffPct-50))
  if (!rows.length) return null
  return <section className="af-push">
    <h2>Playoff Push</h2>
    <p>{copy.portfolioNote}</p>
    <div className="af-push-strip">{rows.map(l => {
      const you = l.you!
      return <Link key={l.leagueId} className="af-push-art" style={art(l)}
        href={'/core/season-outlook?league=' + encodeURIComponent(l.leagueId) + '#playoff-push'}>
        <div><small>{l.sport} · {l.platform}</small><h3>{l.leagueName}</h3>
          {you.status === 'clinched' ? (copy.clinched) : you.status === 'eliminated' ?
            (copy.eliminated) : '#' + you.seed + ' · ' + you.wins + '–' + you.losses + (you.ties ? '–'+you.ties : '')}
        </div><Gauge value={you.playoffPct} />
      </Link>
    })}</div>
  </section>
}

function Bar({label, value}: {label:string; value:number}) {
  return <div className="af-push-bar"><span>{label}</span><div><i style={{width: value + '%'}} /></div><b>{pctLabel(value)}</b></div>
}

export function PlayoffPush({league:l}: { league: OutlookLeague }) {
  const copy = useMessages(pushMessages)
  const you = l.you
  if (!you) return null
  const evidence = l.push?.evidence
  const rounds = evidence?.rounds ?? []
  const name = (id:string) => l.teams.find(t=>t.rosterId===id)?.name || (copy.unnamed)
  const seed = evidence?.seed
  const headline = l.leagueName + ' · ' + l.season + ' · ' + (l.sport ?? '')
  return <section className="af-push" id="playoff-push">
    <div className="af-push-art" style={art(l)}>
      <AfCrest size={42} />
      <div><small>{headline}</small><h2>Playoff Push</h2>
        {seed != null ? (copy.officialSeed)+'#'+seed :
          (copy.modelRank)+'#'+you.seed}
        {' · '}{you.wins}–{you.losses}{you.ties ? '–'+you.ties : ''}
      </div>
      {you.modelled && l.weeksRemaining > 0 && <Gauge value={you.playoffPct}/>}
    </div>
    {evidence?.bracket && <article>
      <small>{evidence.bracket.source==='published' ? (copy.published) :
        (copy.paired)}</small>
      {evidence.bracket.estimatedSeed != null && <p>{copy.estimatedSeed} #{evidence.bracket.estimatedSeed}</p>}
      {evidence.bracket.winsToTitle != null && <h3>{copy.winsToTitle} · {evidence.bracket.winsToTitle}</h3>}
      {evidence.bracket.nextOpponents.length>0 && <p>{copy.opponents} · {evidence.bracket.nextOpponents.join(' / ')}</p>}
    </article>}
    {rounds.length > 0 ? <div className="af-push-grid">{rounds.map(r=>{
      const stats = recap(r,l.push?.regularMean ?? null)
      return <article key={r.round}>
        <small>{copy.round}{r.round} · {r.result ? copy.roundResult(r.result) : copy.pending}</small>
        <h3>{name(r.opponent)}</h3>
        {r.series && <p>{copy.series} · {r.series.wins}–{r.series.losses}</p>}
        {stats && <><b>{r.scored} – {r.allowed}</b>
          <div className="af-push-scores" aria-hidden="true">
            {[r.scored!,r.allowed!].map((v,j)=><i key={j} style={{width: Math.max(0,v)*100/Math.max(1,r.scored!,r.allowed!)+'%'}}/>)}
          </div>
          <p>{stats.margin === 0 && !r.series ? copy.tiebreak :
            (r.series ? copy.aggregateMargin : copy.margin) + stats.margin.toFixed(2)}</p>
          {stats.vsNormal != null && <p>{stats.vsNormal>0?'+':''}{stats.vsNormal.toFixed(2)}
            {r.weeks && r.weeks.length>1 ? copy.perPeriod : copy.vsRegular}</p>}
          {r.bench && <p>{copy.bench} · {copy.period}{r.bench.week} · {r.bench.position}<br/>
            {r.bench.reserve} +{r.bench.delta.toFixed(2)} vs. {r.bench.starter}<br/>
            <small>{copy.hindsight}</small></p>}
          {!!r.positions?.length && <details>
            <summary>{copy.byPosition}</summary>
            {r.positions.map(group=><div className="af-push-delta" key={group.position}>
              <span>{group.position}</span>
              <div aria-hidden="true"><i data-negative={group.delta<0}
                style={{width:Math.abs(group.delta)*50/Math.max(1,...r.positions!.map(g=>Math.abs(g.delta)))+'%'}}/></div>
              <b>{group.delta>0?'+':''}{group.delta.toFixed(2)}</b>
            </div>)}
          </details>}
        </>}
      </article>
    })}</div> : !l.weeksRemaining && <p>{copy.noRounds}</p>}
    {l.weeksRemaining > 0 && you.modelled && !l.focus && <p>{copy.noPaths}</p>}
    {l.weeksRemaining > 0 && you.modelled && l.focus &&
      <Road key={l.leagueId + ':' + l.season + ':' + l.focus.scenario.seed} l={l}/>}
  </section>
}

function Road({l}:{l:OutlookLeague}) {
  const copy = useMessages(pushMessages)
  const model = l.focus!.scenario
  const {sim,seed} = model
  const id = l.you!.rosterId
  const [picks,setPicks] = useState<ForcedResult[]>([])
  const [open,setOpen] = useState(false)
  const [copied,setCopied] = useState(false)
  const [adjust,setAdjust] = useState(true)
  const bounds = useMemo(()=>winBounds(sim,id,!!l.push?.certified),[sim,id,l.push?.certified])
  const losses = useMemo(()=>{
    if (l.sport && l.sport!=='NFL') return (l.push?.availability?.estimates ?? []).filter(x=>
      sim.remaining.some(g=>g.week===x.fromWeek && (g.a===x.rosterId || g.b===x.rosterId)) &&
      !sim.remaining.some(g=>g.week===x.fromWeek && g.live && (g.a===x.rosterId || g.b===x.rosterId)))
    if (!l.push?.injuriesCurrent || !model.basisWeek || Number(model.basisWeek.season)!==l.season || (l.period!=null && model.basisWeek.week!==l.period)) return []
    const week = model.basisWeek.week
    return model.teams.flatMap(t=>{
      if (sim.remaining.some(g=>g.week===week && g.live && (g.a===t.rosterId || g.b===t.rosterId))) return []
      if (!t.players.some(p=>p.injury?.kind==='out') || !model.slots.length ||
          t.players.some(p=>p.slot==='S' && p.points==null)) return []
      const pool = t.players.filter(p=>p.slot==='S'||p.slot==='B')
      const now = bestLineup(pool,model.slots,week)
      const full = bestLineup(pool.map(p=>({...p,injury:null})),model.slots,week)
      const points = now.points-full.points
      if (points>=0 || now.unknown.length || now.unfilled.length || full.unfilled.length) return []
      return [{rosterId:t.rosterId,points,fromWeek:week,toWeek:week}]
    })
  },[model,sim,l.sport,l.push?.availability,l.push?.injuriesCurrent,l.season,l.period])
  const [manual,setManual] = useState<typeof losses>([])
  const effects = useMemo(()=>[
    ...(adjust ? losses : []).filter(x=>!manual.some(m=>m.rosterId===x.rosterId && m.fromWeek===x.fromWeek)),
    ...manual,
  ],[adjust,losses,manual])
  const result = useMemo(()=>open ? race(sim,id,seed,picks,effects) : null,[open,sim,id,seed,picks,effects])
  const availability = l.push?.availability
  const name = (team:string) => {
    const found = l.teams.find(t=>t.rosterId===team)
    return found?.name || (copy.teamNumber)+(found?.seed ?? '?')
  }
  const teams = sim.teams.filter(t=>t.profile)
  const mean = teams.reduce((s,t)=>s+t.profile!.mu,0)/teams.length
  const spread = teams.reduce((s,t)=>s+t.profile!.sigma,0)/teams.length
  const weekLabel = copy.period
  const brief = [l.leagueName+' · '+l.season+' · Playoff Push',
    ...l.teams.filter(t=>t.modelled).map(t=>'#'+t.seed+' '+name(t.rosterId)+' · '+pctLabel(t.playoffPct)),
    copy.estimates].join('\n')
  return <>
    {l.focus?.moves?.length ? <div className="af-push-grid">
      {l.focus.moves.slice(0,2).map(move=><article key={move.key}>
        <small>{move.kind==='waiver'?(copy.waiver):(copy.lineup)}</small>
        <h3><Link href={move.href}>{copy.moveTitle(move.title)}</Link></h3>
        <p>{copy.change}</p>
        {copy.playoffs} {move.playoffDelta>0?'+':''}{move.playoffDelta.toFixed(1)}
        {' · '}{copy.title} {move.titleDelta>0?'+':''}{move.titleDelta.toFixed(1)}
      </article>)}
    </div> : null}
    {!bounds && l.assumptions?.playoffTeams?.source === 'default' && <p>{copy.assumedField} · {l.playoffTeams}</p>}
    {bounds && <div className="af-push-grid">
      <article><small>{copy.minimum}</small>
        <h3>{bounds.minimum ?? (bounds.exhaustive ? (copy.noPath) : '—')}</h3>
        {copy.favorable}</article>
      <article><small>{copy.sufficient}</small>
        <h3>{bounds.sufficient ?? (copy.noGuarantee)}</h3>
        {copy.unfavorable}</article>
    </div>}
    <p>{bounds ? (copy.original) :
      (copy.noTarget)}</p>
    {bounds?.required.map((g,i)=><p key={i}>{weekLabel}{g.week} · {copy.mustWin}
      <b>{name(g.winner)}</b> vs {name(g.a===g.winner?g.b:g.a)}</p>)}
    <div className="af-push-actions">
      <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?(copy.close):(copy.explore)}</button>
      <button type="button" onClick={()=>void saveCard(l,copy)}>{copy.saveCard}</button>
      <button type="button" onClick={async()=>{try {await navigator.clipboard.writeText(brief);setCopied(true)}catch{window.prompt('Playoff Push',brief)}}}>
        {copied?(copy.copied):(copy.copyReport)}</button>
    </div>
    {result && <>
      <p>{copy.bars}</p>
      <p>{copy.privateScenario}</p>
      {losses.length ? <label><input type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/>
        {copy.includeAbsences}{losses[0].fromWeek}</label>
        : <p>{copy.noAdjustment}</p>}
      {l.sport && l.sport!=='NFL' && <details open={!!availability?.teams.some(t=>t.out.length || t.uncertain.length)}>
        <summary>{copy.availability}</summary>
        {availability?.state==='reported' ? <>
          <p>{copy.reports}</p>
          {availability.teams.map(t=><p key={t.rosterId}>
            <b>{name(t.rosterId)}</b> · {t.matched} {copy.matched}
            {!!t.missing && <> · {t.missing} {copy.missing}</>}
            {!!t.out.length && <><br/>{copy.out} · {t.out.join(', ')}</>}
            {!!t.uncertain.length && <><br/>{copy.atRisk} · {t.uncertain.join(', ')}</>}
          </p>)}
        </> : <p>{availability?.state==='stale' ? (copy.stale) :
          availability?.state==='unmatched' ? (copy.noStarters) :
            (copy.unavailable)}</p>}
      </details>}
      <h3 aria-live="polite">{pctLabel(result.playoff)} {copy.playoffsShort} · {pctLabel(result.title)} {copy.titleShort}</h3>
      {result.seeds.map((v,i)=><Bar key={i} label={i?'#'+i:(copy.miss)} value={v}/>)}
      {!!manual.length && <button type="button" onClick={()=>setManual([])}>{copy.clearEstimates}</button>}
      {picks.length>0 && <button type="button" onClick={()=>setPicks([])}>{copy.clearPicks}</button>}
      <p>{copy.difficulty}</p>
      {result.weeks.map(w=><article key={w.week}>
        <small>{weekLabel}{w.week}</small>
        {w.mine.map((g,i)=>{
          const other = g.a===id?g.b:g.a
          const team = sim.teams.find(t=>t.rosterId===other)
          const loss = effects.find(x=>x.rosterId===other && x.fromWeek===w.week)
          const d = team ? difficulty(team,mean,spread,loss ? -loss.points : null) : null
          return <div key={i}><h3>vs {name(other)} {d!=null && ' · '+d+'/100'}</h3>
            {team && <span>{team.wins}–{team.losses} · </span>}
            {l.push?.evidence?.recent.includes(other)?(copy.recent):(copy.unknown)}
            {loss && <p>{loss.points.toFixed(1)} {manual.includes(loss)?(copy.estimateLoss):(copy.absenceLoss)}</p>}
            {g.ifA!=null && g.ifB!=null && <p>{copy.ifWin}{pctLabel(g.a===id?g.ifA:g.ifB)}
              {copy.ifLoss}{pctLabel(g.a===id?g.ifB:g.ifA)}</p>}
          </div>
        })}
        {w.others.slice(0,3).map((g,i)=><div key={i}>
          <b>{copy.rootFor}{name(g.root)} · +{g.gap.toFixed(1)} {copy.percentagePoints}</b>
          <Bar label={name(g.a)} value={g.ifA!}/><Bar label={name(g.b)} value={g.ifB!}/>
        </div>)}
        {w.mine.length>0 && <details>
          <summary>{copy.modelChange}</summary>
          <p>{copy.estimateNote}</p>
          {[...new Set(w.mine.flatMap(g=>[g.a,g.b]))].filter(team=>!w.rows.some(g=>g.live && (g.a===team || g.b===team))).map(team=>{
            const same=(x:typeof losses[number])=>x.fromWeek===w.week && x.rosterId===team
            return <form key={team} onSubmit={e=>{
              e.preventDefault()
              const field = e.currentTarget.elements.namedItem('points') as HTMLInputElement
              if (!Number.isFinite(field.valueAsNumber)) return
              const entry = {rosterId:team, points:field.valueAsNumber, fromWeek:w.week, toWeek:w.week}
              setManual(prev=>[...prev.filter(x=>!same(x)),entry])
            }}>
              <label>{name(team)} · {weekLabel}{w.week}
                <input key={manual.find(same)?.points ?? 'empty'} name="points" type="number" required min="-1000000" max="1000000" step="0.1"
                  defaultValue={manual.find(same)?.points} placeholder="±" />
              </label>
              <button type="submit">{copy.apply}</button>
            </form>
          })}
        </details>}
        <details><summary>{copy.pickWinners}</summary>
          {w.rows.map((g,i)=>{
            const matches=(p:ForcedResult)=>p.week===g.week&&p.a===g.a&&p.b===g.b
            return <label key={i}>{name(g.a)} vs {name(g.b)}
              <select value={picks.find(matches)?.winner??''} onChange={e=>{
                const winner=e.target.value
                setPicks(old=>[...old.filter(p=>!matches(p)),...(winner?[{week:g.week,a:g.a,b:g.b,winner}]:[])])
              }}><option value="">{copy.simulate}</option>
                {[g.a,g.b].map(t=><option key={t} value={t}>{name(t)}</option>)}</select></label>
          })}
        </details>
      </article>)}
    </>}
  </>
}
