'use client'

import { useEffect, useState } from 'react'

/**
 * "Which team is yours?" right after joining a league that was brought over from another platform.
 *
 * The join could not match the new member to one of the imported teams by name, so it made them a
 * member with no team (`claimPrompt` from POST /api/leagues/join). The open teams and the claim both
 * ride the existing /api/leagues/{id}/claim-roster endpoint. One choice, one button.
 */

type OpenTeam = { rosterId: string; teamName: string | null; ownerName: string | null }

export function ImportedTeamPick({ leagueId, onDone }: { leagueId: string; onDone: (claimed: boolean) => void }) {
  const [teams, setTeams] = useState<OpenTeam[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/claim-roster`, { cache: 'no-store' })
      .then(async (res) => ({ ok: res.ok, data: ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown> }))
      .then(({ ok, data }) => {
        if (!alive) return
        // Already has a team, or nothing is open: there is nothing to pick, so carry on to the league.
        if (!ok || data.alreadyClaimed || !Array.isArray(data.rosters) || data.rosters.length === 0) {
          onDone(Boolean(data.alreadyClaimed))
          return
        }
        setTeams(
          (data.rosters as Array<Record<string, unknown>>)
            .filter((r) => typeof r?.rosterId === 'string')
            .map((r) => ({
              rosterId: r.rosterId as string,
              teamName: typeof r.teamName === 'string' ? r.teamName : null,
              ownerName: typeof r.ownerName === 'string' ? r.ownerName : null,
            })),
        )
      })
      .catch(() => {
        if (alive) onDone(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId])

  const claim = async () => {
    if (!picked || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/claim-roster`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterId: picked }),
      })
      const data = ((await res.json().catch(() => ({}))) ?? {}) as { ok?: boolean; error?: string }
      if (res.ok && data.ok) {
        onDone(true)
        return
      }
      setError(typeof data.error === 'string' && data.error ? data.error : 'That team could not be claimed. Pick another.')
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (teams === null) {
    return (
      <p className="text-sm" style={{ color: 'var(--muted)' }} role="status">
        Loading teams…
      </p>
    )
  }

  return (
    <div data-testid="imported-team-pick">
      <div className="grid gap-2" role="radiogroup" aria-label="Your team">
        {teams.map((t) => (
          <button
            key={t.rosterId}
            type="button"
            role="radio"
            aria-checked={picked === t.rosterId}
            onClick={() => setPicked(t.rosterId)}
            className={`rounded-lg border px-3 py-2 text-left text-sm ${picked === t.rosterId ? 'border-cyan-400 bg-cyan-400/10' : ''}`}
            style={picked === t.rosterId ? { color: 'var(--text)' } : { borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            <span className="font-medium">{t.teamName || 'Unnamed team'}</span>
            {t.ownerName ? <span style={{ color: 'var(--muted)' }}> · {t.ownerName}</span> : null}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => void claim()}
        disabled={!picked || busy}
        data-testid="imported-team-pick-confirm"
        className="mt-3 w-full rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'This is my team'}
      </button>
      {error ? (
        <p className="mt-3 text-sm" style={{ color: 'var(--destructive)' }} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export default ImportedTeamPick
