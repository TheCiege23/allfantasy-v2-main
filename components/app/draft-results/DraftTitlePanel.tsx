'use client'

import { useState } from 'react'
import type { DraftTitleOutlook } from '@/lib/post-draft-manager-ranking/draftTitleOutlook'

const percent = (n: number) => n > 0 && n < 0.05 ? '<0.1%' : n.toFixed(1) + '%'

export function DraftTitlePanel({ outlook, managers }: {
  outlook?: DraftTitleOutlook
  managers: readonly { rosterId: string; displayName: string }[]
}) {
  const [byGain, setByGain] = useState(false)
  if (!outlook) return null
  if (!outlook.available) return <p className="d3-note">{outlook.reason}</p>
  const names = new Map(managers.map(m => [m.rosterId, m.displayName]))
  const rows = [...outlook.estimates].sort((a, b) => byGain ? b.change - a.change : b.odds - a.odds)
  const top = Math.max(1, ...rows.map(r => r.odds))
  const auction = outlook.baseline === 'equal'
  return (
    <section className="d3-title" aria-label="Draft-day title estimates">
      <div className="d3-top">
        <div><span className="d3-ink">Draft day</span><h2>Title odds</h2></div>
        <div className="d3-toggle" role="group" aria-label="Sort title estimates">
          <button type="button" aria-pressed={!byGain} onClick={() => setByGain(false)}>Odds</button>
          <button type="button" aria-pressed={byGain} onClick={() => setByGain(true)}>Gain</button>
        </div>
      </div>
      <p className="d3-copy">How often each roster wins in {outlook.samples.toLocaleString('en-US')} simulated seasons. The letter grades the change from {auction ? 'equal odds' : 'taking players in ADP order'}.</p>
      <table aria-label="Title odds by team">
        <thead><tr><th>Team</th><th>Title</th><th>Gain</th><th>Grade</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.rosterId}>
              <th scope="row">{names.get(r.rosterId) ?? 'Team'}
                <span className="d3-track" aria-hidden="true"><span style={{ width: (r.odds / top) * 100 + '%' }} /></span>
              </th>
              <td>{percent(r.odds)}</td>
              <td data-net={Math.abs(r.change) < 0.05 ? 0 : Math.sign(r.change)}>
                {Math.abs(r.change) < 0.05 ? '0.0' : (r.change > 0 ? '+' : '') + r.change.toFixed(1)}
              </td>
              <td><b>{r.grade}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>How it works · {outlook.confidence} confidence</summary>
        <p>Gain is in percentage points. A B means close to the baseline. The same gain counts more in a larger league. The manager grades below also consider roster construction.</p>
        <p>Each team plays every opponent once, then {outlook.playoffTeams} teams enter the playoffs. Earlier average draft positions (ADP) add more strength. Each week varies by 20% of league-average strength.</p>
        <p>{auction ? 'Each manager starts with equal odds. Nomination order has no value.' : 'The comparison keeps the same pick owners and assigns the known players in ADP order. Locked keepers stay put.'} Missing draft-day values are neutral.</p>
        <p>These estimates use draft prices alone. They exclude injuries, lineup choices and later trades. Accuracy against real championships is still unverified.</p>
      </details>
    </section>
  )
}
