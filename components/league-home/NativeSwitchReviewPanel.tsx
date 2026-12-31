'use client'

import { useEffect, useState } from 'react'
import type { ReviewCandidate, ReviewPlayer, SwitchReview } from '@/lib/league/nativeSwitchReview'
import type { SwitchReport } from './NativeReadinessCard'
import { ConfirmHostCommissioner } from './HostCommissionerOnly'

const control = 'min-h-[44px] rounded-lg border border-white/20 bg-slate-950 px-3 text-sm text-white'
const button = control + ' font-bold hover:border-white/50 disabled:opacity-50'

function Candidate({ player }: { player: ReviewCandidate }) {
  return (
    <span className="block break-words">
      <strong>{player.name}</strong> · {player.position} · {player.team || 'No current team'}
      <span className="block text-xs text-white/70">
        Player #{player.id}{player.year ? ' · Born ' + player.year : ''}{player.espnId ? ' · ESPN #' + player.espnId : ''}
      </span>
    </span>
  )
}

function PickPlayer({ row, selected, url, choose }: {
  row: ReviewPlayer; selected?: ReviewCandidate; url: string; choose: (player?: ReviewCandidate) => void
}) {
  const [query, setQuery] = useState(row.name.startsWith('Player ') ? '' : row.name)
  const [results, setResults] = useState<ReviewCandidate[]>([])
  const [status, setStatus] = useState('')
  useEffect(() => {
    setResults([])
    if (query.trim().length < 2) { setStatus('Enter at least two characters.'); return }
    const abort = new AbortController()
    setStatus('Searching…')
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(url + '?search=' + encodeURIComponent(query.trim()), { cache: 'no-store', signal: abort.signal })
        if (!res.ok) throw new Error()
        const result = await res.json() as { players: ReviewCandidate[] }
        if (abort.signal.aborted) return
        setResults(result.players)
        setStatus(result.players.length ? '' : 'No matches. Try a last name or the AllFantasy player ID.')
      } catch {
        if (!abort.signal.aborted) setStatus('Search failed. Try changing your search.')
      }
    }, 300)
    return () => { clearTimeout(timer); abort.abort() }
  }, [query, url])

  return (
    <div className="mt-2 min-w-0 space-y-2 text-sm">
      <p className="break-words font-bold">{row.teamName} · {row.name}</p>
      <p className="break-all text-xs text-white/70">
        {[row.position, row.club, 'Imported ID ' + row.sourceId].filter(Boolean).join(' · ')}
      </p>
      <p className="text-xs text-white/70">
        {row.issue === 'duplicate' ? 'Two imported players point to one roster spot.' :
          row.issue === 'ambiguous' ? 'More than one record matches. Check the player IDs.' : 'Choose the player who belongs on this team.'}
      </p>
      {selected ? (
        <div className="rounded-xl border border-emerald-300/40 p-3">
          <Candidate player={selected} />
          <button type="button" className="min-h-[44px] text-xs font-bold underline" onClick={() => choose()}>Clear selection</button>
        </div>
      ) : null}
      <label className="block text-xs font-bold">
        Search NFL players
        <input className={control + ' mt-1 w-full text-base'} type="search" maxLength={80} value={query}
          onChange={event => setQuery(event.target.value)} placeholder="Name or AllFantasy ID" />
      </label>
      <p className="text-xs text-white/70" role="status">{status}</p>
      <div className="max-h-56 space-y-1 overflow-y-auto">
        {results.map(p => (
          <button key={p.id} type="button" data-testid={'review-candidate-' + p.id}
            aria-pressed={selected?.id === p.id} className={button + ' block w-full py-2 text-left aria-pressed:border-emerald-300'}
            onClick={() => choose(p)}>
            <Candidate player={p} />
          </button>
        ))}
      </div>
    </div>
  )
}

export function NativeSwitchReviewPanel({ report, review, onCancel, onSaved }: {
  report: SwitchReport; review: SwitchReview; onCancel: () => void; onSaved: (next: SwitchReport) => void
}) {
  const { players, scoring } = review
  const url = '/api/leagues/' + encodeURIComponent(report.leagueId) + '/native-readiness'
  const [selected, setSelected] = useState(() => new Map(players.map(row => [row.sourceId, row.selected])))
  const [index, setIndex] = useState(() => Math.max(0, players.findIndex(row => !row.selected)))
  const [points, setPoints] = useState(() => new Map(scoring?.categories.map(row => [row.key, String(row.points)])))
  const [filter, setFilter] = useState('')
  const [accepted, setAccepted] = useState(scoring?.accepted === true)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const player = players[index]
  const remaining = players.filter(row => !selected.get(row.sourceId))
  const adjustments: Record<string, number> = {}
  let invalid = false
  for (const row of scoring?.categories ?? []) {
    const value = points.get(row.key)
    if (!value?.trim() || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1000) invalid = true
    else if (Number(value) !== row.original) adjustments[row.key] = Number(value)
  }
  const save = async () => {
    setError('')
    setBusy(true)
    try {
      const matches = [...selected].flatMap(([sourceId, target]) => target ? [{ sourceId, nativeId: target.id }] : [])
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: review.version, matches, confirmCommissioner: confirmed,
          scoring: scoring ? { accepted, adjustments } : undefined }) })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Check the import again.'); return }
      onSaved(data)
    } catch {
      setError('Could not save the review. Check your connection and try again.')
    } finally { setBusy(false) }
  }

  return (
    <fieldset disabled={busy} data-testid="switch-review" className="mt-3 min-w-0 space-y-4 rounded-xl border border-white/15 bg-black/20 p-3 text-sm text-white">
      <legend className="px-1 font-black">Review this import</legend>
      <p className="text-xs leading-5 text-white/70">Save progress at any time. These choices take effect only when this league switches.</p>
      {player ? (
        <section>
          <h4 className="font-black">Player matches · {remaining.length} left</h4>
          <label className="mt-2 block text-xs font-bold">
            Imported roster spot
            <select className={control + ' mt-1 w-full max-w-full'} value={index} onChange={event => setIndex(Number(event.target.value))}>
              {players.map((p, i) => <option key={p.sourceId} value={i}>{selected.get(p.sourceId) ? '✓ ' : ''}{p.name} — {p.teamName}</option>)}
            </select>
          </label>
          <PickPlayer key={player.sourceId} row={player} url={url} selected={selected.get(player.sourceId)}
            choose={p => {
              const duplicate = players.find(other => other.sourceId !== player.sourceId && p && selected.get(other.sourceId)?.id === p.id)
              if (duplicate) { setError('Already selected for ' + duplicate.teamName + '.'); return }
              setError('')
              setSelected(prev => new Map(prev).set(player.sourceId, p))
            }} />
          {remaining.length > 0 && selected.get(player.sourceId) ? (
            <button type="button" className={button + ' mt-2'} onClick={() => setIndex(players.indexOf(remaining[0]!))}>Next unmatched player</button>
          ) : null}
        </section>
      ) : null}
      {scoring ? (
        <section className="space-y-2">
          <h4 className="font-black">Scoring for the next season</h4>
          {scoring.categories.some(row => row.key.startsWith('native_')) ? (
            <p data-testid="native-scoring-details" className="text-sm text-emerald-200">
              Imported scoring includes {scoring.categories.filter(row => row.key.startsWith('native_')).length} individual rules below. Their original values apply automatically.
            </p>
          ) : null}
          {scoring.detailRules?.length ? <p className="break-words text-xs text-amber-100">
            These rules need play details that may be missing from weekly totals. Check the game stats for {scoring.detailRules.join(', ')}.
          </p> : null}
          {scoring.missing ? <p>We couldn’t read the scoring rules. Start with AllFantasy defaults or edit the points below.</p> : null}
          {scoring.omitted.length ? <p className="break-words text-sm text-amber-100">Unavailable rules will be left out, including {scoring.omitted.join(', ')}.</p> : null}
          {scoring.approximated.length ? <p className="break-words text-sm text-amber-100">Combined rules share one value for {scoring.approximated.join(', ')}.</p> : null}
          {scoring.originalRules?.length ? (
            <details>
              <summary className="cursor-pointer py-3 text-sm font-bold">See imported point values</summary>
              <ul className="max-h-52 space-y-1 overflow-y-auto break-words px-2 text-xs text-white/70">
                {scoring.originalRules.map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            </details>
          ) : null}
          <p className="text-xs leading-5 text-white/70">{scoring.omitted.length ? 'Adjust a supported stat to replace a missing rule. ' : ''}Set a value to zero to turn it off. Past scores stay the same.</p>
          <label className="block text-xs font-bold">Find a scoring stat
            <input type="search" className={control + ' mt-1 w-full text-base'} placeholder="Passing, rushing, tackles…" value={filter} onChange={e => setFilter(e.target.value)} />
          </label>
          {!scoring.categories.some(row => row.label.toLowerCase().includes(filter.trim().toLowerCase())) ?
            <p className="text-xs text-white/70">No supported stat matches this search.</p> : null}
          <div className="max-h-64 overflow-y-auto rounded-xl border border-white/10 px-2">
            {scoring.categories.filter(row => row.label.toLowerCase().includes(filter.trim().toLowerCase())).map(row => (
              <label key={row.key} className="flex min-h-[56px] items-center justify-between gap-2 border-b border-white/10 py-1 text-xs">
                <span className="min-w-0 break-words">{row.label}
                  {row.key in adjustments ? <span className="block text-emerald-200">Was {row.original}</span> : null}
                </span>
                <input type="number" min="-1000" max="1000" step="any" className={control + ' w-24 text-base'}
                  data-testid={'review-points-' + row.key} value={points.get(row.key) ?? ''}
                  onChange={event => { setPoints(new Map(points).set(row.key, event.target.value)); setAccepted(false) }} />
              </label>
            ))}
          </div>
          {invalid ? <p role="alert">Enter points between −1000 and 1000 for each stat.</p> : null}
          <label className="flex min-h-[44px] items-start gap-2 text-sm">
            <input type="checkbox" data-testid="accept-scoring" className="mt-1 h-4 w-4 shrink-0" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
            <span>{scoring.omitted.length || scoring.approximated.length || scoring.missing ? 'Use these point values and accept the scoring changes listed above.' : 'Use my edited point values when switching.'}</span>
          </label>
        </section>
      ) : null}
      {report.confirmCommissioner ? <ConfirmHostCommissioner platformLabel={report.platformLabel ?? 'the original platform'} checked={confirmed} onChange={setConfirmed} /> : null}
      {error ? <p role="alert" className="text-sm text-amber-200">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="save-switch-review" disabled={invalid || (!!report.confirmCommissioner && !confirmed) || (!!scoring && !accepted && !scoring.missing && !scoring.omitted.length && !scoring.approximated.length && Object.keys(adjustments).length > 0)}
          className="af-readiness-primary min-h-[44px] rounded-lg px-4 text-xs font-extrabold disabled:opacity-50" onClick={save}>{busy ? 'Saving…' : 'Save review'}</button>
        <button type="button" className={button} onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
  )
}
