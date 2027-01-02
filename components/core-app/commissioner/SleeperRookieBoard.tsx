'use client'

import { RookiePickReview } from '@/components/league-settings/RookiePickReview'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'
import { useCallback, useEffect, useRef, useState } from 'react'
import { boardHighlights, direction, fetchSleeperBoard, reviewMetrics, reviewSummary, signed, type SleeperBoard, type TeamRow } from '@/lib/rookie-order/sleeperBoard'
import { rookieBoardPng } from './rookieBoardPng'
import { SleeperShareCard } from './SleeperShareCard'
import { useCommissionerWords } from './useCommissionerWords'
import './rookie-board.css'

function ShareImage({board,row}:{board:SleeperBoard;row?:TeamRow}) {
  const w = useCommissionerWords()
  const [exporting, setExporting] = useState(false)
  const [imageStatus, setImageStatus] = useState('')
  async function exportBoard(action: 'copy' | 'save') {
    if (exporting) return
    setExporting(true)
    setImageStatus('Preparing image…')
    try {
      if (action === 'copy') {
        // Start the clipboard write during the click, before waiting for team logos.
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': rookieBoardPng(board,row) }),
        ])
        setImageStatus('Image copied. Paste in Sleeper chat or use Save PNG to attach it.')
      } else {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(await rookieBoardPng(board,row))
        link.download = (board.title+(row?' '+row.pick+' '+row.name:'')).replace(/[^\p{L}\p{N}]+/gu, '-') + '.png'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
        setImageStatus('PNG ready to attach in Sleeper chat.')
      }
    } catch {
      setImageStatus(action === 'copy' ? 'Could not copy the image. Use Save PNG to attach it.' : 'Could not save the image. Please try again.')
    } finally {
      setExporting(false)
    }
  }


  return <>
    <button type="button" disabled={exporting} onClick={()=>exportBoard('copy')}>{w(row?'Copy report image':'Copy image')}</button>
    <button type="button" disabled={exporting} onClick={()=>exportBoard('save')}>{w(row?'Save report PNG':'Save PNG')}</button>
    {imageStatus && <span role="status">{w(imageStatus)}</span>}
  </>
}

function TeamReview({row,board}:{row:TeamRow;board:SleeperBoard}) {
  const w = useCommissionerWords()
  return <div className="review">
    <div className="kicker pos">{w('Franchise performance review')}</div>
    <h3>{row.name}</h3>
    <p>{w(reviewSummary(row))}</p>
    <table>
      <thead><tr><th>{w('Season')}</th><th>{board.season-1}</th><th>{board.season}</th><th>{w('Change')}</th></tr></thead>
      <tbody>{reviewMetrics(row).map(line=><tr key={line[0]}>{line.map((cell,i)=><td key={i}>{w(cell)}</td>)}</tr>)}</tbody>
    </table>
    <p><b>{w(`${board.season+1} first-round picks held`)}</b> &nbsp; {row.held ? row.held.join(', ') || w('None') : w('Unavailable')}</p>
    <p className="note">{w('* Projected slot. Efficiency is points scored divided by Max PF. Changes use percentage points (pp).')}</p>
    <div className="actions"><ShareImage board={board} row={row}/></div>
  </div>
}

const icons = [
  <path key="gain" d="M3 24L12 14L18 19L29 6M19 6H29V16"/>,
  <g key="target"><circle cx="15" cy="17" r="12"/><circle cx="15" cy="17" r="6"/><path d="M15 17L29 3M23 5V9H27"/></g>,
  <path key="picks" d="M2 10L16 3L30 10L16 17Z M2 16L16 23L30 16M2 22L16 29L30 22"/>,
]

function Board({board}:{board:SleeperBoard}) {
  const w = useCommissionerWords()
  const {rows,season}=board
  const max = Math.ceil(Math.max(1,...rows.flatMap(r=>[r.previous?.max ?? 0,r.current.max]))/500)*500
  const bar=(value:number)=><div className="bar"><i style={{width:value/max*100+'%'}}/></div>
  return <>
    <header>
      <div className="art">{board.logo ? <img crossOrigin="anonymous" src={board.logo} alt="" /> : <b>{season+1}</b>}</div>
      <div className="eyebrow"><span className="brand">All<b>Fantasy</b></span> / {w('COMMISH HUB')}</div>
      <h1>{board.leagueName}</h1><h2>{w(`${season+1} Rookie Draft`)} <span>{w('Round 1')} &nbsp; / &nbsp; {w(`${rows.length} teams`)}</span></h2>
    </header>
    {board.orderNotice && <div className="order-notice" role="status">
      <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>
      <div><strong>{w(board.championshipPending ? 'Championship pending' : 'Draft order in progress')}</strong>{w(board.orderNotice)}</div>
    </div>}
    <div className="cards">{boardHighlights(rows).map((a,i)=>
      <div key={a.label} className="card" style={{color:['var(--mint)','var(--sky)','var(--gold)'][i]}}>
        <div className="kicker">{w(a.label)}</div><strong>{w(a.value)}</strong><small>{a.name==='Unavailable'||/^\d+ teams tied$/.test(a.name)?w(a.name):a.name}</small>
        <svg aria-hidden viewBox="0 0 32 32">{icons[i]}</svg>
      </div>)}</div>
    <div className="hint">{w(board.rule)} {w('Select a team for its report.')}{!board.ownershipKnown && ' '+w('Pick ownership unavailable.')}</div>
    {board.review && <RookiePickReview key={board.season} review={board.review}/>}
    <div className="line cols"><span>{w('Pick')}</span><span>{w('Original team / Pick owner')}</span><span>{season-1} Max PF</span><span>{season} Max PF</span><span>{w('Change')}</span><span>{w('Draft move')}</span></div>
    {[false,true].map(play=>{
      const group=rows.filter(r=>r.playoff===play)
      const pending=group.filter(r=>r.pending).length
      if (!group.length) return null
      return <div key={String(play)}>
        <div className={'group'+(pending?' play':'')}>
          <svg aria-hidden viewBox="0 0 24 24">{pending ? <><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></> : <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>}</svg>
          {w(pending===0?'Confirmed · '+group.length+' picks':pending===group.length?'Projected · '+pending+' picks':(group.length-pending)+' confirmed · '+pending+' projected')}
          <em>{w(play ? board.playoffLabel : board.nonPlayoffLabel)}</em>
        </div>
        {group.map(r=>{
          const slot=Number(r.pick.slice(2))
          return <details key={r.id}>
            <summary className={'row line'+(r.pending?' pending':'')}>
              <div className={'pick'+(slot<=3&&!r.pending?' medal m'+slot:'')}>{r.pick}</div>
              <div className="team">
                <div className="avatar">{Array.from(r.name)[0]}{r.image && <img key={r.image} src={r.image} crossOrigin="anonymous" alt="" onError={e=>{e.currentTarget.style.display='none'}}/>}</div>
                <div><div className="name">{r.name}</div>
                  <div className="sub">{r.current.record} · {w(r.detail)}{r.pending && <span className="projection">{w(board.championshipPending ? 'Awaiting final' : 'Projected')}</span>}</div>
                  {r.tradedTo && <span className="owner">↳ {w('Traded to '+r.tradedTo)}</span>}
                </div>
              </div>
              <div className="prev">{r.previous?.max.toFixed(2) ?? '—'}{r.previous && bar(r.previous.max)}</div>
              <div className="now">{r.max}{bar(r.current.max)}</div>
              <div className={'delta '+(r.change==null?'':r.change>=0?'pos':'neg')}>{r.change==null?'—':signed(r.change)}
                <span className="sub">{w(`Rank ${r.previous?.rank ?? '—'} → ${r.current.rank ?? '—'}`)}</span>
              </div>
              <div className="shift">{w(direction(r.movement))}{r.oldPick && <span className="sub">{w('from '+r.oldPick)}</span>}</div>
            </summary>
            <TeamReview board={board} row={r}/>
          </details>
        })}
      </div>
    })}
    <footer>Sleeper · {w(board.ownershipKnown ? rows.filter(r=>r.tradedTo).length+' traded first-round picks' : 'Pick ownership unavailable')}
      <span>{w('Rank 1 = lowest Max PF overall. Draft movement compares original slots before trades.')} {w(board.rule)}</span>
    </footer>
  </>
}

export function SleeperRookieBoard({ id, initial, asOf }: {
  id: string; initial?: SleeperBoard; asOf?: string
}) {
  const w = useCommissionerWords()
  const [board, setBoard] = useState(initial)
  const [stamp, setStamp] = useState(asOf)
  const [error, setError] = useState('')
  const [copy, setCopy] = useState('')
  const [busy, setBusy] = useState(false)
  const loading = useRef(false)
  const refresh = useCallback(async () => {
    if (loading.current || document.hidden) return
    loading.current = true
    setBusy(true)
    try {
      const next = await fetchSleeperBoard(id)
      setBoard(next)
      setStamp(new Date().toLocaleString(getAppIntlLocale()))
      setError('')
      setCopy('')

    } catch (e) {
      setBoard(undefined)
      setError(e instanceof Error && /^(Waiting|This league uses|Unauthorized|League unavailable)/.test(e.message) ? e.message : 'Could not refresh Sleeper.')
    } finally {
      setBusy(false)
      loading.current = false
    }
  }, [id])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 300000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])

  async function copyOrder() {
    if (!board) return
    try {
      await navigator.clipboard.writeText(board.chat)
      setCopy('Copied')
    } catch { setCopy('manual') }
  }

  return <section aria-label={w('Rookie draft order')} className="af-rookies">
    {board?.share && <SleeperShareCard key={board.share.version} id={id} share={board.share}
      onChange={shared=>setBoard(current=>current?.share && current.share.version===board.share?.version
        ? {...current,share:{...current.share,shared}} : current)}/>}
    {board?.completed && !board.share && <p role="status" style={{padding:14}}>{w('Waiting for complete traded pick ownership before sharing the final order.')}</p>}
    <div className="actions">
      {board && !board.completed && <><ShareImage board={board}/><button type="button" onClick={copyOrder}>{w(copy==='Copied'?'Text copied':'Copy text')}</button></>}
      <button type="button" onClick={refresh} disabled={busy}>{w(busy?'Checking…':'Refresh')}</button>
      {copy === 'manual' && <textarea aria-label={w('Select and copy for Sleeper')} readOnly autoFocus onFocus={e=>e.target.select()} value={board?.chat} rows={7} />}
      <span role="status">{w(error)} {stamp && w('Updated ' + stamp) + ' · '}{w('Checks every 5 minutes while open.')}</span>
    </div>
    {board && <Board board={board}/>}
  </section>
}
