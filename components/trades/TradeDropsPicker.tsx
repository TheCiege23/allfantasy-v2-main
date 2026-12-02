'use client'

/**
 * "Choose who to drop" for a trade that would put your team over the roster limit (dynasty walkthrough item 6).
 * Every trade screen shows it when the offer or the acceptance comes back `DROPS_NEEDED`, then sends the same
 * request again with the chosen players (`proposerDrops` on an offer, `drops` on an acceptance). Nobody is dropped
 * until the trade actually goes through; a declined, vetoed or expired trade costs nothing.
 */
import { useState } from 'react'
import type { TradeDropsNeeded } from '@/lib/league-trade-engine/tradeDropsClient'
import './trade-drops-picker.css'

export function TradeDropsPicker(props: {
  needed: TradeDropsNeeded
  busy?: boolean
  /** "Accept" or "Send offer": what the confirm button does once the drops are chosen. */
  confirmLabel: string
  onConfirm: (dropIds: string[]) => void
  onCancel: () => void
}) {
  const { needed, busy, confirmLabel, onConfirm, onCancel } = props
  const [chosen, setChosen] = useState<string[]>([])
  const toggle = (id: string) =>
    setChosen((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= needed.dropsNeeded ? cur : [...cur, id]))
  const ready = chosen.length === needed.dropsNeeded

  return (
    <div className="af-trade-drops" role="group" aria-label="Choose players to drop" data-testid="trade-drops-picker">
      <p className="af-trade-drops-msg">{needed.message}</p>
      <p className="af-trade-drops-note">They are dropped only if the trade goes through, and go on waivers.</p>
      {needed.candidates.length ? (
        <ul className="af-trade-drops-list">
          {needed.candidates.map((c) => {
            const on = chosen.includes(c.id)
            const full = !on && chosen.length >= needed.dropsNeeded
            return (
              <li key={c.id}>
                <label className="af-trade-drops-row" data-on={on || undefined}>
                  <input type="checkbox" checked={on} disabled={busy || full} onChange={() => toggle(c.id)} />
                  <span className="af-trade-drops-name">{c.name}</span>
                  {c.position || c.team ? (
                    <span className="af-trade-drops-meta">{[c.position, c.team].filter(Boolean).join(' · ')}</span>
                  ) : null}
                </label>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="af-trade-drops-note">No player on your roster can be dropped for this trade.</p>
      )}
      <div className="af-trade-drops-actions">
        <span className="af-trade-drops-count" aria-live="polite">
          {chosen.length} of {needed.dropsNeeded} chosen
        </span>
        <button type="button" className="af-trade-drops-btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="af-trade-drops-btn"
          data-variant="primary"
          disabled={!ready || busy}
          onClick={() => onConfirm(chosen)}
        >
          {busy ? 'Working…' : `Drop and ${confirmLabel.toLowerCase()}`}
        </button>
      </div>
    </div>
  )
}
