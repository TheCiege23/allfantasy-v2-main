'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { CircleDot } from 'lucide-react'
import type { RookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'
import { ROOKIE_LOTTERY_PICKS } from '@/lib/rookie-order/rookieBallLottery'

type Odds = { rosterId: string; displayName: string; weight: number; oddsPercent: number }
type LotteryView = {
  season: number
  activeSpecialMode: string | null
  isCommissioner: boolean
  scheduledAt: string | null
  ballCount: number
  odds: Odds[]
  viewerRosterIds?: string[]
  ready: boolean
  seasonComplete: boolean
  warning: string | null
  chatPosted: boolean
  broadcast: RookieLotteryBroadcast
}

function localInput(iso: string | null): string {
  if (!iso) return ''
  const instant = new Date(iso)
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function localTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso))
}

const buttonStyle = 'rounded-lg border border-cyan-400/35 px-3 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-400/10 disabled:opacity-50'
const disclosureStyle = 'min-w-0 rounded-xl border border-white/10 px-3 py-2'
const disclosureTitle = 'cursor-pointer text-sm font-semibold text-white/85'

export function RookieLotteryBoard({ leagueId, requestedSeason, embedded = false }: {
  leagueId: string
  requestedSeason?: number
  embedded?: boolean
}) {
  const endpoint = `/api/commissioner/leagues/${encodeURIComponent(leagueId)}/rookie-draft-order`
  const [view, setView] = useState<LotteryView | null>(null)
  const [start, setStart] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [showOrder, setShowOrder] = useState(false)

  const refresh = useCallback(async () => {
    const response = await fetch(`${endpoint}?mode=nba_lottery`, { cache: 'no-store' })
    if (!response.ok) throw new Error('This lottery room is available to league members.')
    const next = await response.json() as LotteryView
    if (!next.broadcast) throw new Error('This league does not have a rookie lottery room.')
    if (requestedSeason && requestedSeason !== next.season) {
      const historical = await fetch(`${endpoint}?liveSeason=${requestedSeason}`, { cache: 'no-store' })
      const event = historical.ok ? await historical.json() : null
      const result = event?.broadcast?.result as RookieLotteryBroadcast['result']
      if (!result) throw new Error('This lottery is unavailable.')
      const names = new Map(result.slotOrder.map((slot) => [slot.rosterId, slot.displayName]))
      next.season = requestedSeason
      next.activeSpecialMode = null
      next.isCommissioner = false
      next.scheduledAt = event.scheduledAt
      next.ballCount = result.ballCount ?? 14
      next.odds = result.oddsSnapshot.map((entry) => ({ ...entry, displayName: names.get(entry.rosterId) ?? 'Franchise' }))
      next.broadcast = event.broadcast
    }
    setView((current) => current && current.broadcast.serverNow > next.broadcast.serverNow
      ? { ...next, broadcast: current.broadcast }
      : next)
  }, [endpoint, requestedSeason])

  useEffect(() => {
    void refresh().catch((failure: Error) => setError(failure.message)).finally(() => setLoading(false))
  }, [refresh])

  const season = view?.season
  const lightPolling = Boolean(view && !view.broadcast.result && view.activeSpecialMode === 'nba_lottery')
  const complete = Boolean(view?.broadcast.result)
  const live = Boolean(view?.broadcast.startedAt && !complete)
  const originTime = view?.scheduledAt ?? null
  const interval = live || (originTime && Date.parse(originTime) < Date.now() + 60_000) ? 2_000 : 5_000
  useEffect(() => {
    if (!season || !lightPolling) return
    const poll = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const response = await fetch(`${endpoint}?liveSeason=${season}`, { cache: 'no-store' })
        if (!response.ok) return
        const next = await response.json() as { scheduledAt: string | null; broadcast: RookieLotteryBroadcast }
        if (next.broadcast.result) {
          await refresh()
          return
        }
        setView((current) => current && current.broadcast.serverNow <= next.broadcast.serverNow
          ? { ...current, scheduledAt: next.scheduledAt, broadcast: next.broadcast }
          : current)
      } catch { /* Retry the read on the next poll. */ }
    }
    const timer = window.setInterval(() => { void poll() }, interval)
    const full = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh().catch(() => {})
    }, 60_000)
    return () => { window.clearInterval(timer); window.clearInterval(full) }
  }, [endpoint, interval, lightPolling, refresh, season])

  useEffect(() => setStart(localInput(originTime)), [originTime])
  useEffect(() => {
    if (!complete || view?.chatPosted || !view?.isCommissioner) return
    const timer = window.setTimeout(() => { void refresh().catch(() => {}) }, 3_000)
    return () => window.clearTimeout(timer)
  }, [complete, refresh, view?.chatPosted, view?.isCommissioner])

  async function change(method: 'PATCH' | 'POST', body?: object) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(endpoint, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The lottery request failed.')
      await refresh()
      if (data.warning) setError(data.warning)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The lottery request failed.')
    } finally { setBusy(false) }
  }

  if (loading) return <p role="status" className="text-sm text-white/65">Loading lottery…</p>
  if (!view) return <p role="status" className="text-sm text-amber-200">{error ?? 'The lottery room is unavailable.'}</p>
  if (view.activeSpecialMode !== 'nba_lottery' && !view.broadcast.result) return <p className="text-sm text-white/65">No rookie lottery is scheduled for this league.</p>
  const { broadcast, scheduledAt, odds, isCommissioner } = view
  const hasStarted = Boolean(broadcast.startedAt)
  const hasReachedTime = !scheduledAt || Date.parse(scheduledAt) <= broadcast.serverNow
  const canDraw = isCommissioner && !hasStarted && hasReachedTime &&
    (view.ready || (view.seasonComplete && odds.length > 0))
  const result = broadcast.result
  const viewerOdds = odds.filter((entry) => view.viewerRosterIds?.includes(entry.rosterId))
  const drawCount = hasStarted ? broadcast.drawCount : Math.min(ROOKIE_LOTTERY_PICKS, odds.length)
  const lotteryHref = `/league/${encodeURIComponent(leagueId)}/rookie-lottery?season=${view.season}`
  const latest = broadcast.revealed.at(-1)
  const revealStatus = result ? 'Draw complete' : live ? 'Drawing live' : 'Waiting for the commissioner'

  return (
    <section className={`min-w-0 space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] ${embedded ? 'p-3' : 'p-4 sm:p-6'}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-white">{view.season} Rookie Draft Lottery</h2>
          <p className="mt-1 text-sm text-white/70">{scheduledAt ? localTime(scheduledAt) : 'A draw time has not been announced.'}</p>
        </div>
        {embedded && <Link className={buttonStyle} href={lotteryHref}>Open lottery room</Link>}
      </header>

      <div className="rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] px-3 py-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-cyan-100">{revealStatus}</p>
          <p className="text-sm text-white/65">{view.ballCount} numbered balls{drawCount > 0 ? ` · ${drawCount} lottery picks` : ''}</p>
        </div>
        <div className="mt-4 text-center" aria-live="polite">
          {latest ? (
            <>
              <div key={latest.rosterId} className="flex justify-center gap-2" aria-label="Winning balls">
                {latest.balls?.map((ball, index) => (
                  <span key={ball} className="grid h-10 w-10 place-items-center rounded-full border border-cyan-100/75 bg-cyan-100 text-sm font-bold text-slate-950 shadow-sm animate-in fade-in zoom-in motion-reduce:animate-none"
                    style={{ animationDelay: `${index * 120}ms`, animationFillMode: 'both' }}>{ball}</span>
                ))}
              </div>
              <p className="mt-3 text-sm text-white/65">Pick 1.{String(latest.pickSlot).padStart(2, '0')}</p>
              <p className="text-lg font-semibold text-white">{latest.displayName}</p>
              {latest.oddsPercentAtDraw !== undefined && (
                <p className="text-sm text-white/65">{latest.oddsPercentAtDraw.toFixed(2)}% chance for this pick</p>
              )}
            </>
          ) : live ? (
            <p className="flex items-center justify-center gap-2 text-sm text-cyan-100">
              <CircleDot className="size-5 motion-safe:animate-pulse" aria-hidden /> Drawing the first combination…
            </p>
          ) : (
            <p className="text-sm text-white/70">{result ? 'The final order is ready.' : view.warning ?? 'The draw starts when the commissioner clicks Draw.'}</p>
          )}
        </div>
      </div>

      {broadcast.revealed.length > 1 && (
        <ol aria-label="Revealed lottery picks" className="space-y-1 rounded-xl border border-white/10 px-3 py-2">
          {broadcast.revealed.map((pick) => (
            <li key={pick.rosterId} className="flex flex-wrap justify-between gap-2 text-sm text-white/80">
              <span>1.{String(pick.pickSlot).padStart(2, '0')} {pick.displayName}</span><span>{pick.balls?.join(' · ')}</span>
            </li>
          ))}
        </ol>
      )}
      {view.seasonComplete && view.viewerRosterIds?.length && viewerOdds.length === 0 ? (
        <p className="rounded-xl border border-white/10 px-3 py-2 text-sm text-white/75">Your teams have 0 lottery entries.</p>
      ) : null}
      {viewerOdds.length > 0 && (
        <ul aria-label="Your lottery odds" className="space-y-1 rounded-xl border border-white/10 px-3 py-2">
          {viewerOdds.map((row) => (
            <li key={row.rosterId} className="flex flex-wrap justify-between gap-x-3 text-sm text-white/80">
              <span className="font-semibold">{row.displayName}</span>
              <span>{row.weight.toLocaleString()} combinations · {row.oddsPercent.toFixed(2)}% first-pick chance</span>
            </li>
          ))}
        </ul>
      )}
      {odds.length > 0 && (
        <details className={disclosureStyle}>
          <summary className={disclosureTitle}>Ball combinations and first-pick odds</summary>
          <p className="my-2 text-sm text-white/65">All teams share the same numbered drum. Each assigned four-ball combination gives the franchise one chance. After a franchise wins a pick, its combinations are removed.</p>
          <table className="w-full table-fixed text-sm">
            <thead className="text-white/65"><tr><th className="w-1/2 py-1 text-left">Franchise</th><th className="text-right">Combinations</th><th className="text-right">First pick</th></tr></thead>
            <tbody>
              {odds.map((row) => (
                <tr key={row.rosterId} className="border-t border-white/10 text-white/80">
                  <th scope="row" className="break-words py-1 pr-1 text-left font-normal">{row.displayName}</th>
                  <td className="text-right tabular-nums">{row.weight.toLocaleString()}</td>
                  <td className="text-right tabular-nums">{row.oddsPercent.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {result && (
        <details className={disclosureStyle} open={showOrder} onToggle={(event) => setShowOrder(event.currentTarget.open)}>
          <summary className={disclosureTitle}>Full rookie draft order</summary>
          <ol className="mt-2 space-y-1 text-sm text-white/75">
            {result.slotOrder.map((slot) => <li key={slot.rosterId}>1.{String(slot.slot).padStart(2, '0')} {slot.displayName}</li>)}
          </ol>
        </details>
      )}
      {isCommissioner && !hasStarted && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-sm text-white/75">
              Schedule in your time zone
              <input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)}
                className="mt-1 w-full min-w-0 rounded-lg border border-white/15 bg-transparent p-2 text-white [color-scheme:dark]" />
            </label>
            <button type="button" className={buttonStyle} disabled={busy || !start}
              onClick={() => void change('PATCH', { scheduledAt: new Date(start).toISOString() })}>Save date and time</button>
          </div>
          {scheduledAt && (
            <button type="button" className={buttonStyle} disabled={busy}
              onClick={() => void change('PATCH', { scheduledAt: null })}>Clear schedule</button>
          )}
          <button type="button" className={buttonStyle} disabled={busy || !canDraw} onClick={() => void change('POST')}>Draw lottery balls</button>
        </div>
      )}
      {isCommissioner && result && (
        view.chatPosted
          ? <p className="text-sm text-emerald-200">Results posted to league chat.</p>
          : <button type="button" disabled={busy} className={buttonStyle}
              onClick={() => void change('PATCH', { action: 'publish_results' })}>Post results to league chat</button>
      )}
      {error && <p role="status" className="text-sm text-amber-200">{error}</p>}
    </section>
  )
}
