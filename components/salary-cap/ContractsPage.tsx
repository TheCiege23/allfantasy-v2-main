'use client'

import { contractStatusLabel, formatCapMoney, yearsLeftIncludingThisSeason } from '@/lib/salary-cap/capMoney'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { useState } from 'react'
import { FileText, ArrowLeft } from 'lucide-react'
import type { SalaryCapSummary } from './types'

export function ContractsPage({
  summary,
  leagueId,
  onBack,
  onUpdated,
}: {
  summary: SalaryCapSummary
  leagueId: string
  /** Absent inside the league workspace, whose sidebar already navigates (SalaryCapHome `shellNav`). */
  onBack?: () => void
  onUpdated?: () => void
}) {
  const [team, setTeam] = useState('')
  const leagueContracts = summary.leagueContracts ?? []
  const teams = new Map(leagueContracts.map(c => [c.rosterId, c.team]))
  const contracts = summary.contracts
  const tagCandidates = contracts.filter(c => c.canPreviewTag)
  const sport = summary.league?.sport
  const playerName = (contract: SalaryCapSummary['contracts'][number]) => {
    const name = contract.playerName ?? 'Player'
    if (!sport || !contract.playerId || /^draft-\d+$/.test(contract.playerId)) return name
    return <PlayerName sport={sport} name={name} leagueId={leagueId} position={contract.position}
      {...(sport === 'NFL' ? { sleeperId: contract.playerId.replace(/^sleeper:/, '') } : { externalId: contract.playerId })} />
  }

  return (
    <div className="space-y-6">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-[var(--text2)] hover:text-[var(--text)]"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
      ) : null}

      <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
          <FileText className="h-5 w-5 text-[var(--good)]" />
          Contracts
        </h2>

        {contracts.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No active contracts.</p>
        ) : (
          <>
          {/* Phone (2026-11-23): one line per contract. The 600px table showed only the Player column at 390px. */}
          <ul className="space-y-2 sm:hidden" data-testid="salary-cap-contracts-list">
            {contracts.map((c) => {
              const yrs = yearsLeftIncludingThisSeason(c)
              return (
                <li key={c.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface2)] px-3 py-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words font-semibold text-[var(--text)]">{playerName(c)}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-[var(--text)]">{formatCapMoney(c.salary)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text2)]">
                    <span>{c.position ?? '—'}</span>
                    <span>· {yrs} {yrs === 1 ? 'yr' : 'yrs'} left</span>
                    {c.status !== 'active' ? (
                      <span className={`rounded px-1.5 py-0.5 ${c.status === 'tagged' ? 'bg-[var(--warn-soft)] text-[var(--warn)]' : 'bg-[var(--chip)] text-[var(--text2)]'}`}>{contractStatusLabel(c.status)}</span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-[var(--text2)]">
                  <th className="pb-2 pr-2">Player</th>
                  <th className="pb-2 pr-2">Pos</th>
                  <th className="pb-2 pr-2 text-right">Salary</th>
                  <th className="pb-2 pr-2 text-right">Yrs left</th>
                  <th className="pb-2 pr-2">Source</th>
                  <th className="pb-2 pr-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr key={c.id} className="border-b border-[var(--line)]">
                    <td className="py-2 pr-2 font-medium text-[var(--text)]">
                      {playerName(c)}
                    </td>
                    <td className="py-2 pr-2 text-[var(--text2)]">{c.position ?? '—'}</td>
                    <td className="py-2 pr-2 text-right tabular-nums text-[var(--text)]">{formatCapMoney(c.salary)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums text-[var(--text)]">
                      {yearsLeftIncludingThisSeason(c)}
                    </td>
                    <td className="py-2 pr-2 text-[var(--text2)] text-xs">
                      {c.source.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2 pr-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs ${
                          c.status === 'tagged'
                            ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                            : c.status === 'option_exercised'
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'bg-[var(--chip)] text-[var(--text2)]'
                        }`}
                      >
                        {contractStatusLabel(c.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        <p className="mt-4 text-xs text-[var(--muted)]">
          You can extend a player in his final contract year. One franchise tag per team, if your league uses it.
        </p>
      </section>
      {leagueContracts.length > 0 && <details className="rounded-2xl border border-[var(--line)] p-4">
        <summary className="min-h-11 cursor-pointer font-semibold">League contracts</summary>
        <select aria-label="Filter by team" className="min-h-11 w-full rounded-lg bg-[var(--surface2)] px-3 sm:w-auto" value={team} onChange={e => setTeam(e.target.value)}>
          <option value="">All teams</option>
          {[...teams].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <ul className="mt-3 divide-y divide-[var(--line)]">
          {leagueContracts.filter(c => !team || c.rosterId === team).map(c => <li key={c.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
            <div className="min-w-0 break-words"><strong>{c.playerName}</strong> {c.position}<p>{c.team}</p></div>
            <span>{formatCapMoney(c.salary)} · through {c.lastSeason}</span>
          </li>)}
        </ul>
      </details>}
      {summary.contracts.some(c => c.extension) && <ExtensionForm leagueId={leagueId} contracts={summary.contracts} onUpdated={onUpdated} />}
      {tagCandidates.length > 0 && <FranchiseTagForm leagueId={leagueId} contracts={tagCandidates} onUpdated={onUpdated} />}
    </div>
  )
}

function FranchiseTagForm({ leagueId, contracts, onUpdated }: {
  leagueId: string
  contracts: SalaryCapSummary['contracts']
  onUpdated?: () => void
}) {
  const [selection, setSelection] = useState('')
  const [preview, setPreview] = useState<{ tagCost: number; capYear: number } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const contractId = contracts.find(c => c.id === selection)?.id ?? contracts[0]?.id ?? ''
  const endpoint = '/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/franchise-tag'

  async function checkTag(apply: boolean) {
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch(apply ? endpoint : endpoint + '?contractId=' + encodeURIComponent(contractId), apply ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contractId }),
      } : undefined)
      const data = await res.json()
      if (!res.ok || (apply ? !data.ok : !data.eligible)) {
        setPreview(null)
        setMessage(data.error ?? data.reason ?? 'This franchise tag is unavailable.')
        return
      }
      if (apply) {
        setPreview(null)
        setSaved(true)
        setMessage('Franchise tag scheduled.')
        onUpdated?.()
      } else {
        setPreview({ tagCost: data.tagCost, capYear: data.capYear })
      }
    } catch {
      setMessage('The franchise tag could not be checked. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="cap-tag-heading" className="space-y-3 rounded-xl border border-[var(--line)] p-4">
      <h3 id="cap-tag-heading" className="font-semibold">Franchise tag</h3>
      <label className="grid max-w-sm gap-1 text-sm">
        Expiring player
        <select value={contractId} disabled={busy || saved} onChange={e => { setSelection(e.target.value); setPreview(null); setMessage('') }}
          className="min-h-11 w-full rounded-lg border border-[var(--line)] bg-[var(--surface2)] px-3">
          {contracts.map(c => <option key={c.id} value={c.id}>{c.playerName ?? c.playerId}</option>)}
        </select>
      </label>
      {preview && <p className="text-sm">{formatCapMoney(preview.tagCost)} for one season in {preview.capYear}.</p>}
      <button type="button" disabled={busy || saved} onClick={() => void checkTag(!!preview)}
        className="min-h-11 rounded-lg border border-[var(--line)] px-3 text-sm font-semibold disabled:opacity-50">
        {preview ? 'Confirm franchise tag' : 'Preview franchise tag'}
      </button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  )
}

function ExtensionForm({ leagueId, contracts, onUpdated }: { leagueId: string; contracts: SalaryCapSummary['contracts']; onUpdated?: () => void }) {
  const available = contracts.filter(c => c.extension)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const current = available.find(c => c.id === selected) ?? available[0]
  if (!current?.extension) return null
  const { extensionPrice, maxExtensionYears } = current.extension
  return <details className="rounded-2xl border border-[var(--line)] p-4">
    <summary className="min-h-11 cursor-pointer font-semibold">Extend a contract</summary>
    <form className="grid gap-3 text-sm" onSubmit={async e => {
      e.preventDefault()
      const newYears = Number(new FormData(e.currentTarget).get('newYears'))
      setBusy(true)
      setMessage('')
      try {
        const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/extension', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contractId: current.id, newYears, newSalary: extensionPrice }),
        })
        if (!response.ok) throw Error((await response.json()).error || 'Could not extend this contract.')
        setMessage('Contract extended.')
        onUpdated?.()
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not extend this contract.') }
      finally { setBusy(false) }
    }}>
      <label>Player<select className="block min-h-11 w-full bg-[var(--surface2)]" value={current.id} onChange={e => setSelected(e.target.value)}>
        {available.map(c => <option key={c.id} value={c.id}>{c.playerName ?? c.playerId}</option>)}
      </select></label>
      <label>Additional seasons<select className="block min-h-11 w-full bg-[var(--surface2)]" name="newYears">
        {Array.from({length: maxExtensionYears}, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select></label>
      <p>This uses your one extension this season. The new salary of {formatCapMoney(extensionPrice)} applies immediately and in each added season.</p>
      <button disabled={busy} className="min-h-11 rounded-lg border border-[var(--line)] font-semibold">{busy ? 'Saving…' : 'Confirm extension'}</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>
}
