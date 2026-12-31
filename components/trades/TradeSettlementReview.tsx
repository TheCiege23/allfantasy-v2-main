'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import { useState } from 'react'
import type { TradeRef } from '@/lib/decision-os/trade/tradeRecord'
import type { readSettlementTradeContext } from '@/lib/decision-os/trade/settlementTradeContext'

type Settlement = NonNullable<Awaited<ReturnType<typeof readSettlementTradeContext>>>

export function TradeSettlementReview({ leagueId, trade }: { leagueId: string; trade: TradeRef }) {
  const [result, setResult] = useState<Settlement | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle')

  async function load() {
    setStatus('loading')
    try {
      const response = await fetch('/api/trades/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, trade, mode: 'settlement' }),
      })
      const data = await response.json()
      if (!response.ok || !data.ok) throw new Error('Settlement details could not be loaded.')
      setResult(data.settlement)
      setStatus(data.settlement ? 'idle' : 'missing')
    } catch {
      setStatus('error')
    }
  }

  if (!result) return <div>
    <button type="button" className="af-btn af-btn--ghost" disabled={status === 'loading'} onClick={() => void load()}>
      {status === 'loading' ? 'Loading settlement…' : 'View trade at settlement'}
    </button>
    {status === 'missing' && <p role="status">The original settlement context is unavailable for this trade.</p>}
    {status === 'error' && <p role="alert">Settlement details could not be loaded.</p>}
  </div>

  const league = result.league
  const quote = result.quote
  return <details open>
    <summary>Trade at settlement</summary>
    <p>{new Date(result.executedAt).toLocaleString()} · {league.sport} · {league.type.label}
      {league.week ? ` · Week ${league.week}` : ''}{league.playoffTeams ? ` · ${league.playoffTeams} playoff spots` : ''}</p>
    {quote ? <>
      <p>Prices recorded {new Date(quote.asOf).toLocaleString()}{quote.grade ? ` · Proposer ${quote.grade} / Receiver ${quote.partnerGrade}` : ''}</p>
      <p>{quote.basis}</p>
      {quote.lines.length > 0 && <ul>{quote.lines.map((line, index) =>
        <li key={index}>{line.side === 'give' ? 'Proposer sent' : 'Receiver sent'} {line.name} · {line.leagueValue ?? 'Unavailable'}</li>)}</ul>}
      {mayShowFantasyCalc(league.sport) ? <FantasyCalcCredit /> : null}
    </> : <p>Prices were unavailable when this trade settled.</p>}
    {league.categoryScoring?.categories.length ? <p>Scoring categories · {league.categoryScoring.categories.map((category) => category.label).join(', ')}</p> : null}
    {result.standings.length > 0 && <details>
      <summary>Standings at settlement</summary>
      <ul>{result.standings.map((team) => <li key={team.id}>{team.teamName ?? 'League team'} · {team.wins}–{team.losses}–{team.ties}</li>)}</ul>
    </details>}
  </details>
}
