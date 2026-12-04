'use client'

/**
 * "Join a chopped league" — quick join into a free, system-run public Guilly league that fills and
 * starts by itself, plus the "Open chopped leagues" list (sport, seats filled, draft time) with Join
 * buttons. Data: GET/POST /api/leagues/public-chopped. 🛑 Free: no dues, no prizes, no entry fee.
 */
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

type SportRow = { sport: string; available: boolean; reason: string | null }
type LeagueRow = {
  leagueId: string
  name: string
  sport: string
  filled: number
  size: number
  fillDeadline: string
  draftAt: string | null
  draftScheduledAt: string | null
  joinable: boolean
  mine: boolean
}
type Overview = { sports: SportRow[]; leagues: LeagueRow[] }

const REASON_TEXT: Record<string, string> = {
  season_too_far: 'season not started yet',
  too_late_in_season: 'too late in the season',
  calendar_unknown: 'schedule not available',
}

function formatWhen(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** The draft line for a league row. Exported for tests. */
export function draftLine(l: Pick<LeagueRow, 'filled' | 'size' | 'draftAt' | 'draftScheduledAt' | 'fillDeadline'>): string {
  if (l.draftScheduledAt && l.draftAt) return `Drafts ${formatWhen(l.draftAt)}`
  return `Drafts 10 min after it fills, or by ${formatWhen(l.fillDeadline)}`
}

export function OpenChoppedLeagues({ id = 'open-chopped' }: { id?: string }) {
  const router = useRouter()
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sport, setSport] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/leagues/public-chopped', { cache: 'no-store' })
      if (!res.ok) throw new Error('load failed')
      const next = (await res.json()) as Overview
      setData(next)
      setSport((cur) => cur ?? next.sports.find((s) => s.available)?.sport ?? null)
    } catch {
      setError('Could not load open chopped leagues.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const join = async (joinSport: string, key: string, leagueId?: string) => {
    setBusy(key)
    setError(null)
    try {
      const res = await fetch('/api/leagues/public-chopped', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sport: joinSport, ...(leagueId ? { leagueId } : {}) }),
      })
      const body = (await res.json().catch(() => ({}))) as { href?: string; error?: string }
      if (res.status === 401) {
        router.push(`/login?callbackUrl=${encodeURIComponent(`/find-league#${id}`)}`)
        return
      }
      if (!res.ok || !body.href) throw new Error(body.error || 'Could not join a league.')
      router.push(body.href)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join a league.')
      setBusy(null)
    }
  }

  const offered = data?.sports.filter((s) => s.available) ?? []
  const closed = data?.sports.filter((s) => !s.available) ?? []

  return (
    <section id={id} className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--border)' }} data-testid="open-chopped-leagues">
      <div className="space-y-1">
        <h2 className="text-base font-bold" style={{ color: 'var(--text)' }}>
          Join a chopped league
        </h2>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Free public Guilly leagues: 12 teams, lowest score is chopped each week. It drafts by itself once it fills, and the
          computer picks for anyone who is away. No entry fee, no prizes.
        </p>
      </div>

      {data && offered.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {offered.map((s) => (
            <button
              key={s.sport}
              type="button"
              onClick={() => setSport(s.sport)}
              aria-pressed={sport === s.sport}
              className="min-h-[38px] rounded-lg border px-3 py-2 text-sm font-medium"
              style={{ borderColor: sport === s.sport ? 'rgb(34, 211, 238)' : 'var(--border)', color: 'var(--text)' }}
            >
              {s.sport}
            </button>
          ))}
          <button
            type="button"
            disabled={!sport || busy != null}
            onClick={() => sport && join(sport, 'quick')}
            className="min-h-[38px] rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-60"
            data-testid="quick-join-chopped"
          >
            {busy === 'quick' ? 'Joining…' : `Join a chopped ${sport ?? ''} league`}
          </button>
        </div>
      ) : null}
      {data && offered.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          No sport is in a window where a new chopped league can start right now.
        </p>
      ) : null}
      {closed.length > 0 ? (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          Not open now: {closed.map((s) => `${s.sport} (${REASON_TEXT[s.reason ?? ''] ?? 'unavailable'})`).join(', ')}
        </p>
      ) : null}

      {error ? (
        <p className="text-sm" style={{ color: 'rgb(248, 113, 113)' }} role="alert">
          {error}
        </p>
      ) : null}

      {data && data.leagues.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
            Open chopped leagues
          </h3>
          <ul className="space-y-2">
            {data.leagues.map((l) => (
              <li
                key={l.leagueId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" style={{ color: 'var(--text)' }}>
                    {l.name} · {l.sport}
                  </p>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    {l.filled}/{l.size} seats filled · {draftLine(l)}
                  </p>
                </div>
                {l.mine ? (
                  <button
                    type="button"
                    onClick={() => router.push(`/league/${l.leagueId}`)}
                    className="min-h-[34px] rounded-lg border px-3 py-1.5 text-sm"
                    style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                  >
                    Open
                  </button>
                ) : l.joinable ? (
                  <button
                    type="button"
                    disabled={busy != null}
                    onClick={() => join(l.sport, l.leagueId, l.leagueId)}
                    className="min-h-[34px] rounded-lg bg-cyan-500 px-3 py-1.5 text-sm font-semibold text-black disabled:opacity-60"
                  >
                    {busy === l.leagueId ? 'Joining…' : 'Join'}
                  </button>
                ) : (
                  <span className="text-xs" style={{ color: 'var(--muted)' }}>
                    Closed
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            The quick-join button puts you in the fullest open league for that sport, so leagues fill and start sooner.
          </p>
        </div>
      ) : null}
    </section>
  )
}
