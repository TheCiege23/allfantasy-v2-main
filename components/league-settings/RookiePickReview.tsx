'use client'
import { useState } from 'react'
import { reviewRounds, type PickReview } from '@/lib/rookie-order/pickReview'
import './rookie-picks.css'

export function RookiePickReview({review}:{review:PickReview}) {
  const [round,setRound] = useState(1)
  const [selected,setSelected] = useState('')
  const [winner,setWinner] = useState('')
  const {picks,known,scenario} = reviewRounds(review,winner)
  const team = review.teams.find(t=>t.id===(selected||review.viewer))
  const active = Math.min(round,picks.length)
  const held = picks.flat().filter(p=>team && p.owner?.id===team.id)
  const sent = picks.flat().filter(p=>team && p.team.id===team.id && p.traded)
  if (review.format==='auction') return <p className="af-pick-review">Auction draft · See the draft room for nomination order and adjusted budgets.</p>
  if (!picks.length || !review.teams.length) return null
  return <details className="af-pick-review">
    <summary>My picks &amp; all rounds <span>{picks.length} rounds · {review.format}</span></summary>
    {review.warning && <p>{review.warning}</p>}
    {review.finalists.length===2 && <label>Championship scenario
      <select value={scenario?winner:''} onChange={e=>setWinner(e.target.value)}>
        <option value="">Current projection</option>
        {review.teams.filter(t=>review.finalists.includes(t.id)).map(t=><option key={t.id} value={t.id}>{t.name} wins</option>)}
      </select>
    </label>}
    {scenario && <p role="status">What if · This preview does not change the official order.</p>}
    {known ? <>
      <label>My picks
        <select value={team?.id??''} onChange={e=>setSelected(e.target.value)}>
          <option value="" disabled>Select your team</option>
          {review.teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      {team && <div aria-live="polite">
        <p><b>Owned ({held.length})</b> {held.map(p=>p.label+(p.pending?'*':'')).join(', ') || 'None'}</p>
        <p><b>Acquired</b> {held.filter(p=>p.traded).map(p=>p.label+(p.pending?'*':'')+' from '+p.team.name).join(' · ') || 'None'}</p>
        <p><b>Traded away</b> {sent.map(p=>p.label+(p.pending?'*':'')+' to '+p.owner?.name).join(' · ') || 'None'}</p>
      </div>}
    </> : <p>Ownership unavailable. Showing original slots only.</p>}
    <label>View round
      <select value={active} onChange={e=>setRound(Number(e.target.value))}>
        {picks.map((_,i)=><option key={i} value={i+1}>Round {i+1}</option>)}
      </select>
    </label>
    {review.teams.some(t=>t.pending)&&<p>* Projected pick</p>}
    <ol>{picks[active-1].map(p=><li key={p.team.id} data-owned={!!team && p.owner?.id===team.id}>
      <b>{p.label}{p.pending?'*':''}</b>
      <div>{p.team.name}{p.traded&&<strong> → {p.owner?.name}</strong>}
        {p.previous!=null && <small>{p.previous===p.position?'Unchanged':Math.abs(p.position-p.previous)+(p.previous>p.position?' earlier':' later')+' from '+active+'.'+String(p.previous).padStart(2,'0')}</small>}
      </div>
    </li>)}</ol>
  </details>
}
