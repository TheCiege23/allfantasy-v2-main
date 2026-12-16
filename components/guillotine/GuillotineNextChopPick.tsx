'use client'

import { useState } from 'react'
import type { NextChopPickState } from '@/lib/guillotine/nextChopPickStore'

/**
 * "Who's next?" (lib/guillotine/nextChopPick.ts): a chopped manager picks the team the next chop
 * takes. Saved through POST /api/leagues/[id]/guillotine/summary. Only a chopped manager sees this card; the
 * leaderboard is the Ghost league card under the graveyard (./GuillotineGhostLeague.tsx), for everyone.
 *
 * And a second pick on the same card (2026-12-03, lib/guillotine/pickem.ts): "Top scorer", the surviving team that
 * scores the most that week. Same week, same lock, same save route (`action: 'top_scorer_pick'`); the two picks are
 * saved separately so changing one never re-sends the other. Both count toward the Ghost league's season points.
 */
type Status = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string }

export function GuillotineNextChopPick({
  leagueId,
  state: initial,
  onSaved,
}: {
  leagueId: string
  state: NextChopPickState | null | undefined
  /** The saved state, so the Ghost league card under the graveyard shows the new pick too. */
  onSaved?: (next: NextChopPickState) => void
}) {
  const [state, setState] = useState(initial ?? null)
  const [choice, setChoice] = useState<string>(initial?.myPick ?? '')
  const [topChoice, setTopChoice] = useState<string>(initial?.myTopPick ?? '')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [topStatus, setTopStatus] = useState<Status>({ kind: 'idle' })
  if (!state || !state.canPick) return null

  const save = async (action: 'next_chop_pick' | 'top_scorer_pick') => {
    const rosterId = action === 'next_chop_pick' ? choice : topChoice
    const set = action === 'next_chop_pick' ? setStatus : setTopStatus
    if (!state.week || !rosterId) return
    set({ kind: 'saving' })
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/guillotine/summary`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, week: state.week, rosterId }),
      })
      const d = (await res.json().catch(() => ({}))) as { error?: string; nextChopPick?: NextChopPickState | null }
      if (!res.ok) {
        set({ kind: 'error', message: d.error ?? 'Could not save your pick. Try again.' })
        return
      }
      if (d.nextChopPick) {
        setState(d.nextChopPick)
        onSaved?.(d.nextChopPick)
      }
      set({ kind: 'saved' })
    } catch {
      set({ kind: 'error', message: 'Could not reach the server. Try again.' })
    }
  }

  const pickedName = state.candidates.find((c) => c.rosterId === state.myPick)?.name ?? null
  const topPickedName = state.candidates.find((c) => c.rosterId === state.myTopPick)?.name ?? null

  return (
    <section className="gl gl-card rounded-2xl border p-4 sm:p-6" data-testid="guillotine-next-chop-pick">
      <h2 className="gl-text mb-1 text-lg font-semibold">Who’s next?</h2>
      <p className="gl-text2 mb-4 text-[13px]">Chopped managers pick the team the next chop takes, and the team that scores the most. One point for every one they call.</p>

      {state.canPick ? (
        state.week == null ? (
          <p className="gl-text2 text-sm" data-testid="guillotine-next-chop-closed">The chops are over for this season.</p>
        ) : (
          <div className="space-y-2">
            <label className="gl-text block text-[13px]" htmlFor="guillotine-next-chop-select">
              {/* An MLB two-week league picks for a period: weeks 3–4, locking when week 3 starts. */}
              {state.locksWeek != null && state.locksWeek !== state.week
                ? <>Your pick for weeks {state.locksWeek}–{state.week} <span className="gl-muted">(locks when week {state.locksWeek} starts)</span></>
                : <>Your pick for week {state.week} <span className="gl-muted">(locks when week {state.week} starts)</span></>}
            </label>
            <div className="flex flex-wrap gap-2">
              <select
                id="guillotine-next-chop-select"
                value={choice}
                onChange={(e) => { setChoice(e.target.value); setStatus({ kind: 'idle' }) }}
                className="gl-field min-h-[44px] rounded-lg border px-3 text-sm"
                data-testid="guillotine-next-chop-select"
              >
                <option value="">Choose a team…</option>
                {state.candidates.map((c) => (
                  <option key={c.rosterId} value={c.rosterId}>{c.name}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void save('next_chop_pick')}
                disabled={!choice || status.kind === 'saving' || choice === state.myPick}
                className="gl-btn-primary min-h-[44px] rounded-full px-5 text-sm font-semibold disabled:opacity-50"
                data-testid="guillotine-next-chop-save"
              >
                {status.kind === 'saving' ? 'Saving…' : state.myPick ? 'Change pick' : 'Lock in pick'}
              </button>
            </div>
            {pickedName ? <p className="gl-good text-[13px]" data-testid="guillotine-next-chop-mine">Your pick: {pickedName}</p> : null}
            {status.kind === 'error' ? <p role="alert" className="gl-warn text-[13px]">{status.message}</p> : null}

            <label className="gl-text block pt-2 text-[13px]" htmlFor="guillotine-top-scorer-select">
              Top scorer <span className="gl-muted">(the team still alive that scores the most; ties count)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <select
                id="guillotine-top-scorer-select"
                value={topChoice}
                onChange={(e) => { setTopChoice(e.target.value); setTopStatus({ kind: 'idle' }) }}
                className="gl-field min-h-[44px] rounded-lg border px-3 text-sm"
                data-testid="guillotine-top-scorer-select"
              >
                <option value="">Choose a team…</option>
                {state.candidates.map((c) => (
                  <option key={c.rosterId} value={c.rosterId}>{c.name}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void save('top_scorer_pick')}
                disabled={!topChoice || topStatus.kind === 'saving' || topChoice === state.myTopPick}
                className="gl-btn-primary min-h-[44px] rounded-full px-5 text-sm font-semibold disabled:opacity-50"
                data-testid="guillotine-top-scorer-save"
              >
                {topStatus.kind === 'saving' ? 'Saving…' : state.myTopPick ? 'Change pick' : 'Lock in pick'}
              </button>
            </div>
            {topPickedName ? <p className="gl-good text-[13px]" data-testid="guillotine-top-scorer-mine">Your top scorer: {topPickedName}</p> : null}
            {topStatus.kind === 'error' ? <p role="alert" className="gl-warn text-[13px]">{topStatus.message}</p> : null}
          </div>
        )
      ) : null}

      {state.canPick && state.lastResult ? (
        <p className="gl-text2 mt-3 text-[13px]" data-testid="guillotine-next-chop-last">
          Week {state.lastResult.week}: you picked {state.lastResult.pickedName} — {state.lastResult.correct ? 'called it.' : 'they survived.'}
        </p>
      ) : null}

      {state.canPick && state.lastTopResult ? (
        <p className="gl-text2 mt-1 text-[13px]" data-testid="guillotine-top-scorer-last">
          Week {state.lastTopResult.week} top scorer: you picked {state.lastTopResult.pickedName} — {state.lastTopResult.correct ? 'called it.' : `it was ${state.lastTopResult.topNames.join(' and ')}.`}
        </p>
      ) : null}

      <p className="gl-muted mt-3 text-[12px]">Your calls and streak are in the Ghost league, under the graveyard.</p>
    </section>
  )
}
