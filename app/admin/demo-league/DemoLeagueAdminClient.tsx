'use client'

import { useCallback, useEffect, useState } from 'react'
import { secondsFor } from '@/lib/demo-league/replayPlayback'

type Recording = {
  recording: { fromWeek: number; toWeek: number; startedAt: string } | null
  recorded: Array<{ season: number; week: number; moments: number; firstAt: string; lastAt: string }>
  recordableWeeks: number[]
  supported: boolean
}

type State =
  | { configured: false }
  | { configured: true; replay?: { week: number; steps: number } | null; source: { leagueId: string; setAt: string }; league: { id: string; name: string | null; platform: string; sport: string; season: number } | null; frozen?: { week: number; season: number | null; capturedAt: string } | null; finishedWeeks?: number[]; recording?: Recording | null }

const NO_RECORDING: Recording = { recording: null, recorded: [], recordableWeeks: [], supported: false }

function weeksLabel(from: number, to: number): string {
  return from === to ? `Week ${from}` : `Weeks ${from}–${to}`
}

export default function DemoLeagueAdminClient() {
  const [state, setState] = useState<State | null>(null)
  const [leagueId, setLeagueId] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [freezeWeek, setFreezeWeek] = useState('')
  const [recordFrom, setRecordFrom] = useState('')
  const [recordTo, setRecordTo] = useState('')

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/demo-league', { credentials: 'include', cache: 'no-store' })
    const json = await res.json().catch(() => null)
    if (res.ok) setState(json as State)
    else setMessage((json as { error?: string } | null)?.error ?? `Could not load (${res.status})`)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (method: 'PUT' | 'DELETE') => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/demo-league', {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ leagueId: leagueId.trim() }) : undefined,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setMessage((json as { error?: string } | null)?.error ?? `Failed (${res.status})`)
        return
      }
      setState(json as State)
      setMessage(method === 'PUT' ? 'Demo source saved. /demo now shows this league, anonymized.' : 'Demo turned off.')
      setLeagueId('')
    } finally {
      setBusy(false)
    }
  }

  /** `week` null goes back to the live league. */
  const freeze = async (week: number | null) => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/demo-league', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ week }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setMessage((json as { error?: string } | null)?.error ?? `Failed (${res.status})`)
        return
      }
      setState(json as State)
      setMessage(week == null ? 'Back to live. /demo follows the league again.' : `Frozen. /demo now stays on Week ${week}.`)
      setFreezeWeek('')
    } finally {
      setBusy(false)
    }
  }

  /** Builds the frozen week's replay again. The frozen week, its scores and its rosters stay as they are. */
  const refreshReplay = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/demo-league', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replay: 'refresh' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setMessage((json as { error?: string } | null)?.error ?? `Failed (${res.status})`)
        return
      }
      setState(json as State)
      setMessage('Replay refreshed. The frozen week did not change.')
    } finally {
      setBusy(false)
    }
  }

  /** `range` null stops the recording. What was already recorded is kept either way. */
  const record = async (range: { fromWeek: number; toWeek: number } | null) => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/demo-league', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ record: range }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setMessage((json as { error?: string } | null)?.error ?? `Failed (${res.status})`)
        return
      }
      setState(json as State)
      setMessage(range == null ? 'Recording stopped. What was recorded is kept.' : `Recording ${weeksLabel(range.fromWeek, range.toWeek)}. It stops by itself after Week ${range.toWeek}.`)
      setRecordFrom('')
      setRecordTo('')
    } finally {
      setBusy(false)
    }
  }

  const frozen = state?.configured ? state.frozen ?? null : null
  const finishedWeeks = state?.configured ? state.finishedWeeks ?? [] : []
  // A failed read is not "this league cannot be recorded": the panel says which one it is.
  const recUnread = Boolean(state?.configured && state.recording == null)
  const rec = state?.configured ? state.recording ?? NO_RECORDING : NO_RECORDING
  const canStart = rec.supported && rec.recordableWeeks.length > 0
  const lastWeekChoices = rec.recordableWeeks.filter((w) => !recordFrom || w >= Number(recordFrom))

  return (
    <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.04] p-5" data-testid="demo-league-admin">
      <h2 className="text-lg font-black">Current source</h2>
      {state == null ? (
        <p className="mt-2 text-sm text-white/60">Loading…</p>
      ) : state.configured ? (
        <div className="mt-2 text-sm leading-6 text-white/80">
          <p>
            <span className="font-semibold">{state.league?.name ?? 'League not found'}</span>{' '}
            {state.league ? `· ${state.league.platform} · ${state.league.sport} ${state.league.season}` : ''}
          </p>
          <p className="text-white/50">League ID {state.source.leagueId} · set {new Date(state.source.setAt).toLocaleString()}</p>
          <p className="mt-1 text-white/50">Only you see the real name here. Visitors see “AllFantasy Demo League”.</p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-white/60">Not set — /demo shows “demo unavailable”.</p>
      )}

      <label className="mt-5 block text-sm font-semibold" htmlFor="demo-league-id">
        League ID — AllFantasy or provider (Sleeper, ESPN, Fantrax…). Must be one you commission.
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id="demo-league-id"
          value={leagueId}
          onChange={(e) => setLeagueId(e.target.value)}
          placeholder="e.g. 1313549607426334720 or an AllFantasy league id"
          className="min-h-11 flex-1 rounded-xl border border-white/15 bg-black/30 px-3 text-sm text-white placeholder:text-white/35"
        />
        <button
          type="button"
          disabled={busy || !leagueId.trim()}
          onClick={() => void save('PUT')}
          className="min-h-11 rounded-xl bg-cyan-500 px-5 text-sm font-black text-slate-950 disabled:opacity-50"
        >
          Use as demo source
        </button>
      </div>
      {state?.configured ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void save('DELETE')}
          className="mt-3 min-h-10 rounded-xl border border-rose-400/40 px-4 text-sm font-semibold text-rose-200 disabled:opacity-50"
        >
          Turn the demo off
        </button>
      ) : null}
      {state?.configured ? (
        <div className="mt-6 border-t border-white/10 pt-5" data-testid="demo-league-freeze">
          <h2 className="text-lg font-black">Freeze on one week</h2>
          <p className="mt-2 text-sm leading-6 text-white/70">
            {frozen
              ? `Frozen on Week ${frozen.week}${frozen.season ? `, ${frozen.season}` : ''} · taken ${new Date(frozen.capturedAt).toLocaleString()}. Visitors see that week’s final scores every day.`
              : 'Live: /demo follows the league as it is right now. Freeze it to show one finished week all year.'}
          </p>
          <p className="mt-1 text-sm leading-6 text-white/50">
            Rosters are saved as they are today, so freeze a week soon after it ends.
          </p>
          {frozen ? (
            <p className="mt-1 text-sm leading-6 text-white/70" data-testid="demo-league-replay">
              {state.replay
                ? `Replay on: visitors can watch Week ${state.replay.week} play out in about ${secondsFor(state.replay.steps)} seconds.`
                : 'No replay for this week. A week gets one when it was recorded while it was played.'}
            </p>
          ) : null}
          {frozen && state.replay ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void refreshReplay()}
              className="mt-2 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white/85 disabled:opacity-50"
            >
              Refresh the replay
            </button>
          ) : null}
          {finishedWeeks.length === 0 ? (
            <p className="mt-3 text-sm text-white/60">No finished weeks to freeze yet.</p>
          ) : (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor="demo-freeze-week">Week to freeze</label>
              <select
                id="demo-freeze-week"
                value={freezeWeek}
                onChange={(e) => setFreezeWeek(e.target.value)}
                className="min-h-11 flex-1 rounded-xl border border-white/15 bg-black/30 px-3 text-sm text-white"
              >
                <option value="">Choose a finished week</option>
                {finishedWeeks.map((w) => (
                  <option key={w} value={w}>Week {w}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !freezeWeek}
                onClick={() => void freeze(Number(freezeWeek))}
                className="min-h-11 rounded-xl bg-cyan-500 px-5 text-sm font-black text-slate-950 disabled:opacity-50"
              >
                Freeze on this week
              </button>
            </div>
          )}
          {frozen ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void freeze(null)}
              className="mt-3 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white/85 disabled:opacity-50"
            >
              Go back to live
            </button>
          ) : null}
        </div>
      ) : null}
      {state?.configured ? (
        <div className="mt-6 border-t border-white/10 pt-5" data-testid="demo-league-record">
          <h2 className="text-lg font-black">Record a week</h2>
          <p className="mt-2 text-sm leading-6 text-white/70">
            {rec.recording
              ? `Recording ${weeksLabel(rec.recording.fromWeek, rec.recording.toWeek)} since ${new Date(rec.recording.startedAt).toLocaleString()}. It stops by itself when Week ${rec.recording.toWeek} is over.`
              : recUnread
                ? 'Could not check the recording. Reload this page to try again.'
                : canStart
                  ? 'Off. Turn it on to save how a week plays out, score by score, for a replay later.'
                  : rec.supported
                    ? 'Off. No weeks left to record this season.'
                    : 'Not available for this league. Only a Sleeper NFL league can be recorded.'}
          </p>
          {rec.recording || canStart ? (
            <p className="mt-1 text-sm leading-6 text-white/50">Visitors see nothing new until you freeze the demo on a recorded week. That turns its replay on.</p>
          ) : null}
          {rec.recording ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void record(null)}
              className="mt-3 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white/85 disabled:opacity-50"
            >
              Stop recording
            </button>
          ) : !canStart ? null : (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label className="block text-xs font-semibold text-white/70" htmlFor="demo-record-from">First week</label>
                <select
                  id="demo-record-from"
                  value={recordFrom}
                  onChange={(e) => {
                    setRecordFrom(e.target.value)
                    if (!recordTo || Number(recordTo) < Number(e.target.value)) setRecordTo(e.target.value)
                  }}
                  className="mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-sm text-white"
                >
                  <option value="">Choose a week</option>
                  {rec.recordableWeeks.map((w) => (
                    <option key={w} value={w}>Week {w}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1">
                <label className="block text-xs font-semibold text-white/70" htmlFor="demo-record-to">Last week</label>
                <select
                  id="demo-record-to"
                  value={recordTo}
                  onChange={(e) => setRecordTo(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-sm text-white"
                >
                  <option value="">Choose a week</option>
                  {lastWeekChoices.map((w) => (
                    <option key={w} value={w}>Week {w}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={busy || !recordFrom || !recordTo}
                onClick={() => void record({ fromWeek: Number(recordFrom), toWeek: Number(recordTo) })}
                className="min-h-11 rounded-xl bg-cyan-500 px-5 text-sm font-black text-slate-950 disabled:opacity-50"
              >
                Start recording
              </button>
            </div>
          )}
          {rec.recorded.length > 0 ? (
            <ul className="mt-4 space-y-1 text-sm leading-6 text-white/70" data-testid="demo-league-recorded">
              {rec.recorded.map((r) => (
                <li key={`${r.season}-${r.week}`}>
                  <span className="font-semibold text-white/85">Week {r.week}, {r.season}</span>
                  {` · ${r.moments.toLocaleString()} ${r.moments === 1 ? 'moment' : 'moments'} · ${new Date(r.firstAt).toLocaleString()} to ${new Date(r.lastAt).toLocaleString()}`}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {message ? <p className="mt-3 text-sm text-amber-100" role="status">{message}</p> : null}
    </section>
  )
}
