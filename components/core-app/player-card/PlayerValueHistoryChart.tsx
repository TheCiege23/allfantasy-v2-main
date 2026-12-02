'use client'
import { useTradeVisualCopy } from "../screens/useTradeVisualCopy"
import { useEffect, useMemo, useState } from 'react'
import { valueHistoryBuckets, type ValueCapture } from '@/lib/decision-os/trade/visualHistory'
import styles from '../screens/TradeVisuals.module.css'

/** An error whose message is meant for the card (the route's own words). */
class ShownError extends Error {}
type History = {points:ValueCapture[];description:string;note:string;scope:string}
export function PlayerValueHistoryChart({sleeperId,sport,leagueId,unlocked}:{sleeperId?:string|null;sport?:string|null;leagueId?:string|null;unlocked:boolean}) {
  const {copy,locale}=useTradeVisualCopy()

  const [history,setHistory] = useState<History|null>(null)
  const [error,setError] = useState<string|null>(null)
  const [mode,setMode] = useState<'weeks'|'seasons'>('weeks')
  const [kind,setKind] = useState<'line'|'bar'>('line')
  const [currentOnly,setCurrentOnly] = useState(true)
  const [pointIndex,setPointIndex] = useState(0)
  useEffect(() => {
    setHistory(null);setError(null)
    if (!unlocked || sport?.toUpperCase() !== 'NFL' || !sleeperId || !/^\d+$/.test(sleeperId)) return
    const controller = new AbortController()
    const params = new URLSearchParams({sleeperId,sport:'NFL',...(leagueId ? {leagueId}: {})})
    void fetch(`/api/core/player-value-history?${params}`,{signal:controller.signal}).then(async response => {
      const body = await response.json()
      if (!response.ok) throw new ShownError(typeof body.error === 'string' && body.error ? body.error : 'History unavailable')
      if (!controller.signal.aborted) setHistory(body)
    // Only the route's own words reach the card, never a parser's (polish pass, 2026-12-02: "Unexpected token '<',
    // "<!DOCTYPE"… is not valid JSON" when the route answered with an HTML error page).
    }).catch(e => {if (!controller.signal.aborted) setError(e instanceof ShownError ? e.message : 'Value history is not available right now.')})
    return () => controller.abort()
  },[sleeperId,sport,leagueId,unlocked])
  const buckets = useMemo(()=>{
    const now=new Date(),season=now.getUTCFullYear()-(now.getUTCMonth()<2?1:0)
    const points=mode==='weeks' && currentOnly ? (history?.points??[]).filter(point=>point.day>=`${season}-03-01` && point.day<`${season+1}-03-01`) : history?.points??[]
    return valueHistoryBuckets(points,mode)
  },[history,mode,currentOnly])
  if (!unlocked || sport?.toUpperCase() !== 'NFL' || !sleeperId || !/^\d+$/.test(sleeperId)) return null
  const max = Math.max(1,...buckets.map(r=>r.value??0))
  const x = (index:number) => 24+index*552/Math.max(1,buckets.length-1)
  const y = (value:number) => 180-value/max*150
  const paths:string[] = []
  for (let i=0;i<buckets.length;i++) {const point=buckets[i];if (point.value==null) continue;const command=`${x(i)},${y(point.value)}`;if (i===0 || buckets[i-1].value==null) paths.push(`M${command}`);else paths[paths.length-1]+=` L${command}`}
  return <section className={styles.panel} aria-label={copy("Player market value history")}><h4>{copy("Value over time")}</h4>{error ? <p role="status">{copy(error)}</p> : !history ? <p role="status">{copy("Loading recorded values…")}</p> : <><p>{copy(history.description)}{copy(" · ")}{copy(history.scope === 'universal-market' ? 'Universal reference book' : 'This league’s market book')}</p><div className={styles.controls}><button type="button" aria-pressed={mode==='weeks'} onClick={()=>setMode('weeks')}>{copy("By capture week")}</button><button type="button" aria-pressed={mode==='seasons'} onClick={()=>setMode('seasons')}>{copy("By season")}</button><label><input type="checkbox" checked={currentOnly} onChange={e=>setCurrentOnly(e.target.checked)} disabled={mode==='seasons'} />{copy(" Current season weeks")}</label><button type="button" aria-pressed={kind==='line'} onClick={()=>setKind('line')}>{copy("Line")}</button><button type="button" aria-pressed={kind==='bar'} onClick={()=>setKind('bar')}>{copy("Bars")}</button></div>{buckets.length ? <><small>{copy("0–")}{copy(max.toLocaleString(locale))}{copy(" market value")}</small><svg className={styles.chart} viewBox="0 0 600 210" role="img" aria-label={copy(`Recorded market value chart, ${mode}. Full values in the table below.`)}><line x1="24" y1="180" x2="576" y2="180" stroke="currentColor" opacity=".3"/>{kind==='line' ? paths.map((path,i)=><path key={i} d={path} fill="none" stroke="currentColor" strokeWidth="2"/>) : null}{buckets.map((point,i)=>point.value==null ? null : kind==='line' ? <circle key={copy(point.label)} cx={x(i)} cy={y(point.value)} r="3" fill="currentColor"><title>{copy(point.label)}{copy(": ")}{copy(point.value)}{copy(" · captured ")}{point.day}</title></circle> : <rect key={copy(point.label)} x={buckets.length===1?280:Math.max(24,x(i)-4)} y={y(point.value)} width={Math.min(20,Math.max(2,500/buckets.length))} height={180-y(point.value)} fill="currentColor"><title>{copy(point.label)}{copy(": ")}{copy(point.value)}</title></rect>)}</svg><div className={styles.axis}><span>{copy(buckets[0].label)}</span><span>{copy(buckets.at(-1)?.label)}</span></div><label className={styles.controls}>{copy("Inspect period")}<input aria-label={copy("Inspect capture period")} type="range" min={0} max={Math.max(0,buckets.length-1)} step={1} value={Math.min(pointIndex,buckets.length-1)} onChange={e=>setPointIndex(Number(e.target.value))}/></label><p aria-live="polite">{copy(buckets[Math.min(pointIndex,buckets.length-1)].label)}{copy(": ")}{copy(buckets[Math.min(pointIndex,buckets.length-1)].value?.toLocaleString(locale)??'No recorded quote')}{copy(" · capture ")}{copy(buckets[Math.min(pointIndex,buckets.length-1)].value==null?'unavailable':buckets[Math.min(pointIndex,buckets.length-1)].day)}</p><details className={styles.table}><summary>{copy("View exact values and capture dates")}</summary><table><thead><tr><th>{copy("Period")}</th><th>{copy("Last capture")}</th><th>{copy("Value")}</th></tr></thead><tbody>{buckets.map(point=><tr key={copy(point.label)}><td>{copy(point.label)}</td><td>{copy(point.value==null?'No capture':point.day)}</td><td>{copy(point.value?.toLocaleString(locale)??'Unavailable')}</td></tr>)}</tbody></table></details><p>{copy(mode==='weeks'?'Last recorded price in each Monday–Sunday capture week; these are calendar weeks, not NFL scoring weeks.':'Last recorded price in each NFL season; January–February belongs to the prior season. Current season is incomplete.')}{copy(" History begins ")}{history.points[0]?.day}{copy("; earlier seasons are shown only when recorded. ")}{copy(history.note)}</p></> : <p>{copy("No recorded price history for this player in this book yet.")}</p>}</>}</section>
}
