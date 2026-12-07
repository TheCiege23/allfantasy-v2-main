'use client'

import { useState } from 'react'
import { tradeAdviceSchema, type TradeAdvice } from '@/lib/decision-os/trade/tradeAdvice'
import { TradeGameLogs } from './TradeGameLogs'
import type { LoadedTrade, TradeRef } from '@/lib/decision-os/trade/tradeRecord'
import { TradeAdvicePanel } from './TradeAdvicePanel'
import { TradeGoalPicker, type TradeOption } from './TradeOptionsPanel'
import type { TradeGoal } from '@/lib/decision-os/trade/tradeAlternatives'

export function TradeOfferAdvice({ leagueId, trade, onDraft }: { leagueId: string; trade: TradeRef; onDraft?: (option: TradeOption) => void }) {
  const [advice, setAdvice] = useState<TradeAdvice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [goal, setGoal] = useState<TradeGoal | ''>('')
  const [logs, setLogs] = useState<{ sport: string; players: { name: string; position: string | null }[] } | null>(null)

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

  return <div className="w-full">
    <fieldset disabled={loading} className="flex flex-wrap items-center gap-2">
      <TradeGoalPicker goal={goal} allowSaved onChange={(value) => { setGoal(value); setAdvice(null) }} />
      <button className="af-btn af-btn--ghost" type="button" onClick={() => void review()}>
        {loading ? 'Checking your league…' : advice ? 'Refresh recommendation' : 'Should I accept?'}
      </button>
    </fieldset>
    {error ? <p role="alert" className="mt-2 text-sm">{error}</p> : null}
    {advice ? <TradeAdvicePanel advice={advice} onDraft={onDraft} /> : null}
    {advice && logs && <TradeGameLogs {...logs} leagueId={leagueId} />}
  </div>
}
