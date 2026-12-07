'use client'

import { useState } from 'react'
import { parseRotoTotalsTable, parseYahooUsageTable } from '@/lib/decision-os/trade/importedCategoryPaste'

type Template = {
  format: 'roto' | 'each' | 'most' | 'points'
  canConfirmPlayoffRules: boolean
  teams: { externalId: string; teamName: string }[]
  slots: string[]
  statFields: string[]
  snapshot: { leagueId: string; platform: string; season: number; asOf: string }
}

export function TradeCategorySnapshot({ leagueId }: { leagueId: string }) {
  const endpoint = '/api/league/trades-panel?mode=category-snapshot&leagueId=' + encodeURIComponent(leagueId)
  const [template, setTemplate] = useState<Template | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState(false)
  const [paste, setPaste] = useState('')
  const [kind, setKind] = useState<'totals' | 'usage'>('totals')
  const [team, setTeam] = useState('')

  async function request(method: 'GET' | 'POST' | 'DELETE') {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(endpoint, method === 'POST' ?
        { method, headers: { 'Content-Type': 'application/json' }, body: draft } : { method, cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'League data could not be saved.')
      if (method === 'GET') {
        setTemplate(result.template)
        setDraft(JSON.stringify(result.snapshot ?? result.template.snapshot, null, 2))
        setSaved(Boolean(result.snapshot))
      } else if (method === 'POST') {
        setSaved(true)
        setMessage('Saved for your trade reviews. Re-run the review to use this snapshot.')
      } else {
        setSaved(false)
        setDraft(JSON.stringify(template?.snapshot ?? {}, null, 2))
        setMessage('Removed your snapshot.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'League data could not be loaded.')
    } finally {
      setBusy(false)
    }
  }

  function bracketTemplate() {
    try {
      const current = JSON.parse(draft)
      setDraft(JSON.stringify({ ...current, bracket: current.bracket ?? {
        currentWeek: null, reseed: null, tiebreaker: null,
        rounds: [{ week: null, length: null }], seeds: [{ id: '', seed: null }],
        games: [{ id: '', week: null, home: null, away: null, winner: 'UNDECIDED', next: null }],
      } }, null, 2))
      setError('')
    } catch {
      setError('Restore valid JSON before adding the bracket.')
    }
  }

  function addPlayoffRules(reseed: boolean) {
    try {
      const current = JSON.parse(draft)
      setDraft(JSON.stringify({ ...current, playoffRules: { reseed, tiebreaker: 'higher_seed' } }, null, 2))
      setError('')
      setMessage('Added the rules. Save the snapshot, then re-run the review.')
    } catch {
      setError('Restore valid JSON before adding playoff rules.')
    }
  }

  function addTable() {
    if (!template) return
    setError('')
    setMessage('')
    try {
      const current = JSON.parse(draft)
      if (kind === 'totals') {
        const totals = parseRotoTotalsTable(paste, template.teams, template.statFields)
        if (!totals) throw new Error('Include the Team column, one row per team, and the raw stat columns shown below.')
        setDraft(JSON.stringify({ ...current, totals }, null, 2))
        setMessage('Added the totals table. Review and save the snapshot.')
      } else {
        const usage = parseYahooUsageTable(paste, template.slots)
        if (!team || !usage) throw new Error('Choose the team and copy the full Maximum Games table, including its header.')
        setDraft(JSON.stringify({ ...current, usage: { ...current.usage, [team]: usage } }, null, 2))
        setMessage('Added the cap table. Copy the table for each team before saving.')
      }
      setPaste('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The pasted table could not be read.')
    }
  }

  return <details className="rounded-lg border border-white/10 p-3 text-sm" onToggle={(event) => {
    if (event.currentTarget.open && !template && !busy) void request('GET')
  }}>
    <summary className="cursor-pointer font-medium">Add missing league data</summary>
    <p className="my-2 text-white/75">Use your host’s standings, cap tables or playoff bracket. Data you supply is visible only in your reviews.</p>
    {busy && <p role="status">Loading league data…</p>}
    {template && <fieldset disabled={busy} className="space-y-2">
      {template.canConfirmPlayoffRules && <div className="space-y-2 text-xs text-white/75">
        <p>If the commissioner confirms that the higher seed wins playoff ties, choose whether the league reseeds after each round.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="af-btn af-btn--ghost" onClick={() => addPlayoffRules(false)}>Fixed bracket</button>
          <button type="button" className="af-btn af-btn--ghost" onClick={() => addPlayoffRules(true)}>Reseed after each round</button>
        </div>
      </div>}
      {template.format === 'roto' ? <>
        <label className="block">
          <span>Table to copy</span>
          <select className="ml-2 rounded border border-white/20 bg-black p-1" value={kind} onChange={(event) => {
            setKind(event.target.value === 'usage' ? 'usage' : 'totals')
            setPaste('')
          }}>
            <option value="totals">Raw season standings totals</option>
            {template.snapshot.platform === 'yahoo' && <option value="usage">Yahoo Maximum Games</option>}
          </select>
        </label>
        {kind === 'usage' ? <label className="block">Team
          <select className="ml-2 rounded border border-white/20 bg-black p-1" value={team} onChange={(event) => setTeam(event.target.value)}>
            <option value="">Choose a team</option>
            {template.teams.map((row) => <option value={row.externalId} key={row.externalId}>{row.teamName}</option>)}
          </select>
        </label> : <p className="text-xs text-white/65">Include every team and these raw stats {template.statFields.join(', ')}. Combined counts such as H/AB, FGM/FGA, FTM/FTA and SV/SA can stay in one column.</p>}
        <textarea aria-label="Paste host table" className="block w-full rounded border border-white/20 bg-black/30 p-2"
          rows={4} value={paste} onChange={(event) => setPaste(event.target.value)} />
        <button type="button" className="af-btn af-btn--ghost" disabled={!paste.trim()} onClick={addTable}>Add table to snapshot</button>
      </> : template.format !== 'points' && <p className="text-xs text-white/65">Use the seeded championship bracket with current period, results and the next matchup for each game. Use the team IDs listed below.</p>}
      <details open={template.format !== 'roto'} className="space-y-2">
        <summary className="cursor-pointer">Snapshot file and team IDs</summary>
        <details>
          <summary className="cursor-pointer text-xs">Team IDs</summary>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-xs">{template.teams.map((row) => <div className="contents" key={row.externalId}>
            <dt>{row.teamName}</dt><dd className="font-mono">{row.externalId}</dd>
          </div>)}</dl>
        </details>
        {(template.format === 'each' || template.format === 'most') && <div className="space-y-2 text-xs text-white/70">
          <button type="button" className="af-btn af-btn--ghost" onClick={bracketTemplate}>Add bracket template</button>
          <p>Use <code>higher_seed</code> or <code>regular_season_head_to_head</code> with higher seed as the fallback. List championship matchups only. A future matchup can leave its teams blank. Link the games that feed it with <code>next</code>.</p>
          <p>For a round spanning several scoring periods, optional <code>partial</code> totals hold completed periods fixed. Include <code>completed</code>, <code>home</code>, and <code>away</code> with the raw category totals from those periods.</p>
        </div>}
        <label className="block">Load a league snapshot JSON file
          <input type="file" accept=".json,application/json" className="ml-2" onChange={async (event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            if (file.size > 128_000) { setError('This snapshot exceeds 128 KB.'); return }
            try { setDraft(await file.text()); setError('') } catch { setError('This file could not be read.') }
          }} />
        </label>
        <textarea aria-label="League snapshot JSON" spellCheck={false}
          className="block w-full rounded border border-white/20 bg-black/30 p-2 font-mono text-xs" rows={9}
          value={draft} onChange={(event) => setDraft(event.target.value)} />
        {template.format === 'roto' && <p className="text-xs text-white/65">
          If the host limits are missing, use <code>lineup</code> with <code>mode</code>, <code>gamesPlayedCaps</code> per starting seat, and <code>seasonPitchingOuts</code> for MLB.
          Totals and cap usage must be from today. Update <code>asOf</code> to when you collected them. For a season appearance minimum that ranks teams last, use <code>lineup.minimum</code> with <code>stat</code>, <code>count</code> and the affected category IDs.
        </p>}
      </details>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="af-btn af-btn--primary" onClick={() => void request('POST')}>Save for trade review</button>
        {saved && <button type="button" className="af-btn af-btn--ghost" onClick={() => void request('DELETE')}>Remove snapshot</button>}
      </div>
    </fieldset>}
    {error && <p className="my-2" role="alert">{error}</p>}
    {message && <p className="my-2" role="status">{message}</p>}
  </details>
}
