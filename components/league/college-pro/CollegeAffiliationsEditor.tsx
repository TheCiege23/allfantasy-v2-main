'use client'

import { useState } from 'react'
import type { PairTeam } from '@/lib/league/collegePro/leaguePair'
import type { CollegeAffiliations } from '@/lib/league/collegePro/affiliations'

const pageSize = 15

export function CollegeAffiliationsEditor({ leagueId, pro, college, saved }: {
  leagueId: string; pro: PairTeam[]; college: PairTeam[]; saved: CollegeAffiliations
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [draft, setDraft] = useState<CollegeAffiliations>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const preview = { ...saved, ...draft }
  const changed = Object.keys(draft).length
  const matches = college.filter((team) => team.name.toLowerCase().includes(query.trim().toLowerCase()))
  const remaining = college.filter((team) => !preview[team.key]).length
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize)
  async function save() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/league/college-pro-affiliations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, affiliations: draft }),
      })
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        throw new Error(result?.error ?? 'Could not save team assignments.')
      }
      setDraft({})
      setMessage('Team assignments saved.')
      window.dispatchEvent(new Event('college-pro-pair-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save team assignments.')
    } finally {
      setBusy(false)
    }
  }
  return <details className="my-3 rounded-lg border border-subtle p-3">
    <summary className="cursor-pointer font-semibold text-primary">Assign College teams</summary>
    <p className="my-2 text-xs text-secondary">Each College team can join one Pro franchise. A franchise can have several College teams. Scoring settings stay in the Matchup view.</p>
    <label className="block text-xs text-secondary">Find a College team
      <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0) }}
        className="my-1 block min-h-11 w-full rounded-lg border border-subtle bg-surface px-3 text-sm text-primary" />
    </label>
    <p className="text-xs text-secondary">{remaining} of {college.length} College teams unassigned</p>
    <ul className="divide-y divide-subtle">
      {visible.map((team) => <li key={team.key} className="py-1">
        <label className="grid items-center gap-1 text-sm text-primary sm:grid-cols-2">
          <span className="min-w-0 break-words">{team.name}</span>
          <select aria-label={`Pro franchise for ${team.name}`} disabled={busy} value={preview[team.key] ?? ''}
            onChange={(event) => setDraft((prior) => ({ ...prior, [team.key]: event.target.value || null }))}
            className="min-h-11 min-w-0 rounded-lg border border-subtle bg-surface px-2">
            <option value="">Unassigned</option>
            {pro.map((franchise) => <option key={franchise.key} value={franchise.key}>{franchise.name}</option>)}
          </select>
        </label>
      </li>)}
      {!visible.length && <li className="py-2 text-sm text-secondary">No matching College teams.</li>}
    </ul>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" className="min-h-11 rounded border border-subtle px-3 disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <button type="button" className="min-h-11 rounded border border-subtle px-3 disabled:opacity-40" disabled={(page + 1) * pageSize >= matches.length} onClick={() => setPage(page + 1)}>Next</button>
      <button type="button" className="min-h-11 rounded bg-cyan-700 px-3 font-semibold text-white disabled:opacity-40" disabled={!changed || busy} onClick={() => void save()}>
        {busy ? 'Saving…' : changed ? `Save ${changed} assignments` : 'Save assignments'}
      </button>
    </div>
    <p role="status" className="mt-2 text-xs text-secondary">{message}</p>
  </details>
}
