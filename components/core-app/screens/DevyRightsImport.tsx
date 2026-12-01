'use client'

import { useRef, useState } from 'react'

/**
 * Load a league's devy rosters from the sheet it already keeps — for leagues imported from Sleeper
 * and the like, which carry no college players (support ticket gqog8u, 2026-12-01).
 *
 * Two steps on purpose: PREVIEW shows every row matched to a prospect and a team, or the reason it
 * cannot be; only then does SAVE write anything. Rules: lib/devy/importedDevyRights.ts.
 */

type RowStatus =
  | 'ready'
  | 'already_yours'
  | 'held_by_other_team'
  | 'player_not_found'
  | 'player_ambiguous'
  | 'already_in_nfl'
  | 'owner_not_found'
  | 'owner_missing'
  | 'not_your_team'
  | 'duplicate_in_sheet'

type Row = { line: number; player: string; status: RowStatus; message: string; options?: string[] }
type ImportResponse = {
  committed: boolean
  parseErrors: string[]
  plan: { rows: Row[]; counts: Record<RowStatus, number> }
  written: number
  failed: Array<{ line: number; player: string; reason: string }>
  isCommissioner: boolean
  error?: string
}

const TONE: Record<RowStatus, 'good' | 'muted' | 'bad'> = {
  ready: 'good',
  already_yours: 'muted',
  duplicate_in_sheet: 'muted',
  held_by_other_team: 'bad',
  player_not_found: 'bad',
  player_ambiguous: 'bad',
  already_in_nfl: 'muted',
  owner_not_found: 'bad',
  owner_missing: 'bad',
  not_your_team: 'muted',
}

const EXAMPLE = 'Player,Position,School,Owner\nArch Manning,QB,Texas,BostonTeaParty\nJeremiah Smith,WR,Ohio State,FarmBoss'

export default function DevyRightsImport({ leagueId, isCommissioner }: { leagueId: string; isCommissioner: boolean }) {
  const [open, setOpen] = useState(false)
  const [csv, setCsv] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResponse | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function send(commit: boolean) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/devy/import-rights`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv, commit }),
      })
      const json = (await res.json().catch(() => null)) as ImportResponse | null
      if (!res.ok || !json || json.error) {
        setError(json?.error ?? 'The import could not run just now. Nothing was saved.')
        return
      }
      setResult(json)
      // A save changes what the tab shows; reload it so the slots read the new rights.
      if (commit && json.written > 0) window.setTimeout(() => window.location.reload(), 1800)
    } catch {
      setError('The import could not run just now. Nothing was saved.')
    } finally {
      setBusy(false)
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setCsv(await file.text())
    setResult(null)
  }

  const ready = result?.plan.counts.ready ?? 0
  const problems = result ? result.plan.rows.filter((r) => TONE[r.status] === 'bad') : []

  return (
    <section className="af-devy-card" aria-labelledby="af-devy-import">
      <div className="af-devy-sec-head">
        <div className="af-devy-eyebrow" id="af-devy-import">
          Import devy rosters
        </div>
        {!open ? (
          <button type="button" className="af-devy-btn" onClick={() => setOpen(true)} data-testid="devy-import-open">
            Import from a sheet
          </button>
        ) : null}
      </div>
      <p className="af-devy-note">
        {isCommissioner
          ? 'Keep your devy rosters in a spreadsheet? Paste it here and every team’s college players are added at once. When one is drafted into the NFL he leaves the devy list — add him to the NFL roster on your league’s platform.'
          : 'Keep your devy players in a spreadsheet? Paste your rows here to add them to your team. Your commissioner can load every team at once.'}
      </p>

      {open ? (
        <div className="af-devy-import">
          <label className="af-devy-import-label" htmlFor="af-devy-import-text">
            One player per row, with a header row: <b>Player, Position, School, Owner</b>. Owner is the manager&rsquo;s
            username or team name{isCommissioner ? '' : ' — leave it blank for your own team'}. Copy straight out of
            Google Sheets or Excel, or choose a .csv file.
          </label>
          <textarea
            id="af-devy-import-text"
            className="af-devy-import-text"
            rows={8}
            value={csv}
            placeholder={EXAMPLE}
            onChange={(e) => {
              setCsv(e.target.value)
              setResult(null)
            }}
            spellCheck={false}
            data-testid="devy-import-text"
          />
          <div className="af-devy-import-actions">
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => onFile(e.target.files?.[0])} />
            <button type="button" className="af-devy-btn af-devy-btn--ghost" onClick={() => fileRef.current?.click()} disabled={busy}>
              Choose file
            </button>
            <button type="button" className="af-devy-btn" onClick={() => send(false)} disabled={busy || !csv.trim()} data-testid="devy-import-preview">
              {busy && !result ? 'Checking…' : 'Check my sheet'}
            </button>
          </div>

          {error ? <p className="af-devy-import-error" role="alert">{error}</p> : null}

          {result ? (
            <div className="af-devy-import-result" data-testid="devy-import-result">
              {result.parseErrors.map((e) => (
                <p key={e} className="af-devy-import-error">{e}</p>
              ))}
              {result.committed ? (
                <p className="af-devy-import-summary" data-tone="good">
                  Saved {result.written} devy player{result.written === 1 ? '' : 's'}.
                  {result.failed.length ? ` ${result.failed.length} could not be saved.` : ''}
                  {result.written > 0 ? ' Refreshing…' : ''}
                </p>
              ) : (
                <p className="af-devy-import-summary">
                  {ready} ready to add
                  {problems.length ? ` · ${problems.length} need${problems.length === 1 ? 's' : ''} fixing` : ''}
                  {result.plan.rows.length - ready - problems.length > 0
                    ? ` · ${result.plan.rows.length - ready - problems.length} skipped`
                    : ''}
                </p>
              )}
              <ul className="af-devy-import-rows">
                {result.plan.rows.map((r) => (
                  <li key={`${r.line}-${r.player}`} data-tone={TONE[r.status]}>
                    <span className="af-devy-import-line">Row {r.line}</span>
                    <span>{r.status === 'ready' ? r.message : `${r.player}: ${r.message}`}</span>
                    {r.options?.length ? <small>Could be: {r.options.join(' / ')}</small> : null}
                  </li>
                ))}
              </ul>
              {!result.committed && ready > 0 ? (
                <button type="button" className="af-devy-btn" onClick={() => send(true)} disabled={busy} data-testid="devy-import-save">
                  {busy ? 'Saving…' : `Add ${ready} player${ready === 1 ? '' : 's'}${problems.length ? ' (skip the rest)' : ''}`}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
