'use client'

import { contractStatusLabel, formatCapMoney, yearsLeftIncludingThisSeason } from '@/lib/salary-cap/capMoney'
import PlayerName from '@/components/core-app/player-card/PlayerName'
import { formatTagWindowEnd } from '@/lib/salary-cap/tagWindow'
import { useState } from 'react'
import { FileText, ArrowLeft } from 'lucide-react'
import { RestrictedFreeAgents } from './RestrictedFreeAgents'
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
  const teams = summary.leagueTeams ?? []
  const mine = summary.myRosterId
  const [team, setTeam] = useState(mine ?? (teams.length ? '' : 'own'))
  const [query, setQuery] = useState('')
  const [ending, setEnding] = useState(false)
  const own = team === mine || !teams.length
  const editable = own && summary.canManageContracts !== false
  const visible = own ? summary.contracts.map(c => ({ ...c, teamName: '' }))
    : teams.filter(t => !team || t.rosterId === team).flatMap(t => t.contracts.map(c => ({ ...c, teamName: t.teamName })))
  const contracts = visible.filter(c => (!ending || c.yearsRemaining === 0) &&
    [c.playerName ?? c.playerId, c.position, c.teamName].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.salary - a.salary)
  const tagCandidates = editable ? contracts.filter(c => c.canPreviewTag) : []
  const extensions = editable ? contracts.filter(c => c.extension) : []
  const options = editable ? contracts.filter(c => c.rookieOptionSalary != null) : []
  const cfg = summary.config
  const year = summary.league?.capYear ?? summary.ledger?.capYear
  const end = cfg.offseasonPhaseEndsAt
  const sport = summary.league?.sport
  const playerName = (contract: SalaryCapSummary['contracts'][number]) => {
    const name = contract.playerName ?? contract.playerId ?? 'Player'
    if (!sport || !contract.playerId || /^draft-\d+$/.test(contract.playerId)) return name
    return <PlayerName sport={sport} name={name} leagueId={leagueId} position={contract.position}
      {...(sport === 'NFL' ? { sleeperId: contract.playerId.replace(/^sleeper:/, '') } : { externalId: contract.playerId })} />
  }

  // An offer waiting on this manager has a deadline, so it goes above the list. Decided once: moving it after they answer would drop the confirmation.
  const [answerFirst] = useState(() => !!summary.myRosterId && !!summary.tenders?.some(t => t.status === 'offered' && t.ownerRosterId === summary.myRosterId))
  const freeAgents = <RestrictedFreeAgents summary={summary} leagueId={leagueId} onUpdated={onUpdated} />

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
      {answerFirst && freeAgents}

      <section className="rounded-2xl border border-[var(--line)] bg-white/[0.03] p-4 sm:p-6">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
          <FileText className="h-5 w-5 text-[var(--good)]" />
          Contracts
        </h2>

        {teams.length > 0 && <>
          <div className="cap-filters">
            <label>Team
              <select value={team} onChange={e => setTeam(e.target.value)}>
                <option value="">All teams</option>
                {teams.map(t => <option key={t.rosterId} value={t.rosterId}>
                  {t.rosterId === mine ? 'My team · ' : ''}{t.teamName}
                </option>)}
              </select>
            </label>
            <label>Find a contract
              <input type="search" value={query} placeholder="Player, position or team" onChange={e => setQuery(e.target.value)} />
            </label>
            <button type="button" aria-pressed={ending} onClick={() => setEnding(!ending)}>Expiring only</button>
          </div>
          <p className="cap-tally" role="status">
            {contracts.length} {contracts.length === 1 ? 'contract' : 'contracts'}
            {contracts.length > 0 && <> · {formatCapMoney(contracts.reduce((total, c) => total + c.salary, 0))} in salary
              {' · '}{contracts.filter(c => !c.yearsRemaining).length} ending after {year}</>}
            {!editable && ' · Read only'}
          </p>
        </>}
        {contracts.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">{visible.length ? 'No contracts match these filters.' : 'No active contracts.'}</p>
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
                    {!team && <span>{c.teamName} · </span>}
                    <span>{c.position ?? '—'}</span>
                    <span>· {yrs} {yrs === 1 ? 'yr' : 'yrs'} left</span>
                    {year && <span>· Ends {year + c.yearsRemaining}</span>}
                    {c.practiceSquad ? <span>· Practice squad</span> : null}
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
                      {c.practiceSquad && <div className="text-xs text-[var(--muted)]">Practice squad</div>}
                      {!team && <div className="text-xs text-[var(--muted)]">{c.teamName}</div>}
                    </td>
                    <td className="py-2 pr-2 text-[var(--text2)]">{c.position ?? '—'}</td>
                    <td className="py-2 pr-2 text-right tabular-nums text-[var(--text)]">{formatCapMoney(c.salary)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums text-[var(--text)]">
                      {yearsLeftIncludingThisSeason(c)}{year && <small className="block text-[var(--muted)]">Ends {year + c.yearsRemaining}</small>}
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

        <div className="cap-dates">
          <p><strong>Extensions</strong> {!cfg.extensionsEnabled ? 'Off' : cfg.extensionWindowEndsAt
            ? <>{Date.parse(cfg.extensionWindowEndsAt) <= Date.now() ? 'Closed' : 'Final season, until'} {formatTagWindowEnd(cfg.extensionWindowEndsAt)}</>
            : 'Final season, before renewal'}</p>
          {cfg.rookieOptionEnabled && <p><strong>Rookie options</strong> Final rookie season, before renewal</p>}
          <p><strong>Franchise tag</strong> {!cfg.franchiseTagEnabled ? 'Off' :
            <>{cfg.tagWindowOpen ? 'Open' : 'Closed'}{end && <> · {Date.parse(end) <= Date.now() ? 'Ended' : 'Deadline'} {formatTagWindowEnd(end)}</>}</>}</p>
          {cfg.restrictedFreeAgencyEnabled && <p><strong>Restricted free agency</strong> {cfg.tenderWindowOpen ? 'Open' : 'Opens after the season'}
            {cfg.tenderWindowOpen && end && <> · Tenders and offers until {formatTagWindowEnd(end)}</>}</p>}
        </div>
      </section>
      {!answerFirst && freeAgents}
      {extensions.length > 0 && <ExtensionForm leagueId={leagueId} contracts={extensions} onUpdated={onUpdated}
        minimum={Math.max(1, cfg.contractMinYears - 1)} year={year} />}
      {options.length > 0 && <RookieOptionForm leagueId={leagueId} contracts={options} onUpdated={onUpdated} year={year} />}
      {tagCandidates.length > 0 && <FranchiseTagForm leagueId={leagueId} contracts={tagCandidates} onUpdated={onUpdated} />}
    </div>
  )
}

function ExtensionForm({ leagueId, contracts, minimum, year, onUpdated }: {
  leagueId: string
  contracts: SalaryCapSummary['contracts']
  minimum: number
  year?: number
  onUpdated?: () => void
}) {
  const [selection, setSelection] = useState('')
  const [years, setYears] = useState(minimum)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const player = contracts.find(c => c.id === selection) ?? contracts[0]
  const terms = player.extension!
  const salary = terms.extensionPrice

  async function extend() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/extension', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId: player.id, newYears: years, newSalary: salary }),
      })
      const result = await response.json()
      if (response.ok && result.ok) {
        setMessage('Extension saved.')
        onUpdated?.()
        return
      }
      setMessage(result.error ?? 'Extension unavailable.')
    } catch {
      setMessage('Could not verify the extension. Refresh before trying again.')
    }
    setBusy(false)
  }

  return (
    <section className="space-y-3 rounded-xl border border-[var(--line)] p-4" aria-labelledby="cap-extend">
      <h3 id="cap-extend">Extend a contract</h3>
      <div className="cap-filters">
        <label>Player to extend
          <select disabled={busy} value={player.id} onChange={e => { setSelection(e.target.value); setMessage('') }}>
            {contracts.map(c => <option key={c.id} value={c.id}>{c.playerName ?? c.playerId}</option>)}
          </select>
        </label>
        <label>Added seasons
          <select disabled={busy} value={years} onChange={e => { setYears(Number(e.target.value)); setMessage('') }}>
            {Array.from({ length: terms.maxExtensionYears - minimum + 1 }, (_, i) =>
              <option key={i} value={minimum + i}>{minimum + i}</option>)}
          </select>
        </label>
        <button className="cap-action" type="button" disabled={busy} onClick={() => void extend()}>Confirm extension</button>
      </div>
      <p>{formatCapMoney(salary)} per season starting now{year && <> through {year + years}</>}. This uses your team’s one extension this season.</p>
      {message && <p role="status">{message}</p>}
    </section>
  )
}

function RookieOptionForm({ leagueId, contracts, year, onUpdated }: {
  leagueId: string
  contracts: SalaryCapSummary['contracts']
  year?: number
  onUpdated?: () => void
}) {
  const [selection, setSelection] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const player = contracts.find(c => c.id === selection) ?? contracts[0]

  async function exercise() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) + '/salary-cap/rookie-option', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contractId: player.id }),
      })
      const result = await response.json()
      if (response.ok && result.ok) {
        setMessage('Option picked up.')
        onUpdated?.()
      } else setMessage(result.error ?? 'This option is unavailable.')
    } catch {
      setMessage('Could not verify the option. Refresh before trying again.')
    }
    setBusy(false)
  }

  return (
    <section className="space-y-3 rounded-xl border border-[var(--line)] p-4" aria-labelledby="cap-option">
      <h3 id="cap-option">Pick up a rookie option</h3>
      <div className="cap-filters">
        <label>Rookie
          <select disabled={busy} value={player.id} onChange={e => { setSelection(e.target.value); setMessage('') }}>
            {contracts.map(c => <option key={c.id} value={c.id}>{c.playerName ?? c.playerId}</option>)}
          </select>
        </label>
        <button className="cap-action" type="button" disabled={busy} onClick={() => void exercise()}>Keep for {year ? year + 1 : 'next season'}</button>
      </div>
      <p>{formatCapMoney(player.rookieOptionSalary)} for one more season. Your team’s extension stays available.</p>
      {message && <p role="status">{message}</p>}
    </section>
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
