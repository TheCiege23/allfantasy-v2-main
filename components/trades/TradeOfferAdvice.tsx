'use client'

import { useEffect, useState } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { tradePartsMessages } from '@/lib/core-app/messages/tradeParts'
import { tradeAdviceSchema, type TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'
import { TradeGameLogs } from './TradeGameLogs'
import type { LoadedTrade, TradeRef } from '@/lib/decision-os/trade/tradeRecord'
import { TradeAdvicePanel } from './TradeAdvicePanel'
import type { OpenCounter } from './TradeIdeas'
import { TradeGoalPicker, type TradeOption } from './TradeOptionsPanel'
import type { TradeGoal } from '@/lib/decision-os/trade/tradeAlternatives'

export function TradeOfferAdvice({ leagueId, trade, onDraft, onCounter, simple = false }: {
  leagueId: string; trade: TradeRef; onDraft?: (option: TradeOption) => void; onCounter?: OpenCounter
  /** One button and the answer. The goal picker stays on the fuller list. */
  simple?: boolean
}) {
  const m = useMessages(tradePartsMessages)
  const [advice, setAdvice] = useState<TradeAdvice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [goal, setGoal] = useState<TradeGoal | ''>('')
  const [logs, setLogs] = useState<{ sport: string; players: { name: string; position: string | null }[] } | null>(null)

  const [watch, setWatch] = useState<{ state: 'watching' | 'closed'; checkedAt: string; changes: string[] } | null>(null)
  const [watchBusy, setWatchBusy] = useState(false)
  const watchRef = JSON.stringify({ leagueId, trade })
  const showWatch = advice !== null

  useEffect(() => {
    setWatch(null)
    if (!showWatch) return
    const controller = new AbortController()
    const read = async () => {
      const response = await fetch('/api/trades/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...JSON.parse(watchRef), action: 'read' }), signal: controller.signal })
      if (response.ok && !controller.signal.aborted) setWatch((await response.json()).watch ?? null)
    }
    void read().catch(() => undefined)
    const timer = window.setInterval(() => { if (!document.hidden) void read().catch(() => undefined) }, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [showWatch, watchRef])

  async function toggleWatch() {
    setWatchBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/trades/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, trade, action: watch?.state === 'watching' ? 'stop' : 'start' }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Watch could not be updated.')
      setWatch(result.watch ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Watch could not be updated.')
    } finally {
      setWatchBusy(false)
    }
  }

  async function review() {
    setLoading(true)
    setAdvice(null)
    setLogs(null)
    setError(null)
    try {
      const response = await fetch('/api/trades/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, trade, ...(goal ? { goal } : {}) }),
      })
      const result = await response.json()
      const parsed = tradeAdviceSchema.safeParse(result.advice ?? result.receipt?.tradeAdvice)
      if (!response.ok || !parsed.success) throw new Error(result.refusal?.reason ?? result.error ?? 'This offer could not be reviewed with the current league data.')
      setAdvice(parsed.data)
      const offer = result.trade as LoadedTrade | undefined
      if (offer) setLogs({ sport: offer.sport, players: [...offer.sideA.gives, ...offer.sideB.gives].flatMap((asset) =>
        asset.kind === 'player' ? [{ name: asset.name, position: asset.position }] : []) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The offer could not be reviewed.')
    } finally {
      setLoading(false)
    }
  }

  return <div className="af-trp-ask w-full">
    <fieldset disabled={loading} className="flex flex-wrap items-center gap-2">
      {simple ? null : <TradeGoalPicker goal={goal} allowSaved onChange={(value) => { setGoal(value); setAdvice(null) }} />}
      <button className="af-btn af-btn--ghost" type="button" onClick={() => void review()}>
        {loading ? m.askChecking : advice ? m.askAgain : m.ask}
      </button>
    </fieldset>
    {error ? <p role="alert" className="mt-2 text-sm">{error}</p> : null}
    {advice ? <>
      <TradeAdvicePanel advice={advice} onDraft={onDraft} onCounter={onCounter} />
      <div className="mt-3 text-sm" aria-live="polite">
        <button type="button" className="af-btn af-btn--ghost" disabled={watchBusy} onClick={() => void toggleWatch()}>
          {watch?.state === 'watching' ? 'Stop watching' : 'Watch for changes'}
        </button>
        {watch && <p className="mt-1">Last checked {new Date(watch.checkedAt).toLocaleString()}</p>}
        {!!watch?.changes.length && <ul className="mt-1 list-disc pl-5">{watch.changes.map((change) => <li key={change}>{change}</li>)}</ul>}
      </div>
    </> : null}
    {advice && logs && <TradeGameLogs {...logs} leagueId={leagueId} />}
  </div>
}
