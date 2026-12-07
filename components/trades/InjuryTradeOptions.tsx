'use client'

import { useState } from 'react'
import { tradeOptionsSchema, type TradeGoal, type TradeOptions } from '@/lib/decision-os/trade/tradeAlternatives'
import { TradeGoalPicker, TradeOptionsPanel, type TradeOption } from './TradeOptionsPanel'

export function InjuryTradeOptions({ leagueId, onDraft }: { leagueId: string; onDraft?: (option: TradeOption) => void }) {
  const [goal, setGoal] = useState<TradeGoal>('win-now')
  const [busy, setBusy] = useState(false)
  const [options, setOptions] = useState<TradeOptions | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function search() {
    setBusy(true)
    setOptions(null)
    setError(null)
    try {
      const player = new URLSearchParams(window.location.search).get('replacePlayer')
      const response = await fetch('/api/trades/injury-options', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, goal, ...(player ? { player } : {}) }) })
      const body = await response.json()
      const parsed = tradeOptionsSchema.safeParse(body.options)
      if (!response.ok || !parsed.success) throw new Error(body.error ?? 'Could not find replacement options.')
      setOptions(parsed.data)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not find replacement options.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="af-tc-dos">
    <h3 className="af-label">Replace an injured player</h3>
    <fieldset disabled={busy} className="mt-3 flex flex-wrap items-center gap-3">
      <TradeGoalPicker goal={goal} onChange={(value) => { if (value) setGoal(value); setOptions(null) }} />
      <button type="button" className="af-btn af-btn--ghost" onClick={() => void search()}>
        {busy ? 'Checking your roster…' : 'Find replacements'}
      </button>
    </fieldset>
    {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
    {options && <TradeOptionsPanel options={options} onDraft={onDraft} />}
  </section>
}
