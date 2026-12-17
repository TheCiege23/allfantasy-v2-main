'use client'

import { formatPickLabel } from '@/lib/live-draft-engine/DraftOrderService'
import type { DraftPickTradeGrade, DraftSlotPair } from '@/lib/live-draft-engine/draftPickTradeGrade'
import '@/components/core-app/af-core.css'
import '../draft-results/draft-outlook.css'

export function readSlotPair(raw: unknown): DraftSlotPair | null {
  if (!raw || typeof raw !== 'object') return null
  const { giveOverall, getOverall, teamCount, basis } = raw as DraftSlotPair
  if (![giveOverall, getOverall, teamCount].every(n => Number.isSafeInteger(n) && n > 0) ||
      giveOverall === getOverall || teamCount < 2 || !['rookie', 'combined', 'board'].includes(basis)) return null
  return { giveOverall, getOverall, teamCount, basis }
}

const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export function DraftSlotValueTable({ grade, slots, partnerName }: {
  grade: Extract<DraftPickTradeGrade, { graded: true }>
  slots: DraftSlotPair
  partnerName?: string | null
}) {
  const net = Math.round(grade.getValue) - Math.round(grade.giveValue)
  return (
    <section className="af-core d3-slots" data-testid="draft-trade-grade" aria-label="Draft slot values">
      <header>
        <h4>Pick values</h4>
        <span>{slots.basis === 'board' ? 'Remaining board' : slots.basis === 'combined' ? 'Combined draft' : 'Rookie market'}</span>
      </header>
      <table aria-label="League value by draft slot">
        <thead><tr><th>Side</th><th>Pick</th><th>Overall</th><th>Value</th></tr></thead>
        <tbody>
          {(['give', 'get'] as const).map(side => {
            const overall = side === 'give' ? slots.giveOverall : slots.getOverall
            return <tr key={side}>
              <th scope="row">{side === 'give' ? 'Send' : 'Get'}</th>
              <td>{formatPickLabel(overall, slots.teamCount)}</td>
              <td>#{overall}</td>
              <td>{format.format(side === 'give' ? grade.giveValue : grade.getValue)}</td>
            </tr>
          })}
        </tbody>
        <tfoot><tr><th scope="row" colSpan={3}>Net league value</th>
          <td data-net={Math.sign(net)}>{net > 0 ? '+' : ''}{format.format(net)}</td>
        </tr></tfoot>
      </table>
      <p>League grade: You <b>{grade.letter}</b> · {partnerName?.trim() || 'Them'} <b>{grade.partnerLetter}</b>
        {grade.label ? ' — ' + grade.label : ''}</p>
    </section>
  )
}
