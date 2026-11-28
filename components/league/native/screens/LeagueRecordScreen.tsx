'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { UserLeague } from '@/app/dashboard/types'
import type { LeagueRecordPayload } from '@/app/api/leagues/[leagueId]/my-record/handler'
import { Card, ScreenHead } from './NativeScreenParts'

/**
 * "Your career" and "Rankings" inside a league, for THIS league only (owner, 2026-11-28: "when a user chooses a
 * league, the career tab should be league specific. if they want to see their whole career for all leagues and
 * sports they should go to the career page on the core page or in settings. the same goes for rankings").
 *
 * A league with no finished games says so plainly: a new league's career is built as the season plays out. An
 * imported league shows its seasons from the same career ledger /core reads.
 */
export function LeagueRecordScreen({ league, mode }: { league: UserLeague; mode: 'career' | 'rankings' }) {
  const [data, setData] = useState<LeagueRecordPayload | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setData(null)
    setFailed(false)
    fetch(`/api/leagues/${encodeURIComponent(league.id)}/my-record`, { credentials: 'include', cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: LeagueRecordPayload) => {
        if (!cancelled) setData(j)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [league.id])

  const wholeHref = mode === 'career' ? '/core/career' : '/core/rankings'
  const wholeLabel = mode === 'career' ? 'Your whole career, every league and sport' : 'Your rankings across every league'

  return (
    <div className="nls" data-testid={`league-record-screen-${mode}`}>
      <ScreenHead eyebrow={league.name} title={mode === 'career' ? 'Your career in this league' : 'League rankings'} />
      {failed ? <p className="nls-error" role="alert">We could not load this right now. Try again shortly.</p> : null}
      {!data && !failed ? <p className="nls-empty" role="status">Loading…</p> : null}
      {data && mode === 'career' ? <CareerBody career={data.career} /> : null}
      {data && mode === 'rankings' ? <RankingsBody rankings={data.rankings} /> : null}
      <p className="nls-muted">
        <Link href={wholeHref} className="nls-link" data-testid="league-record-whole">{wholeLabel} →</Link>
      </p>
    </div>
  )
}

function CareerBody({ career }: { career: LeagueRecordPayload['career'] }) {
  if (!career || career.seasonsPlayed === 0) {
    return (
      <p className="nls-empty" data-testid="league-record-career-empty">
        We&apos;ll build your career here as your league plays out: your record, playoff trips and titles in this league
        show up as the season goes.
      </p>
    )
  }
  const record = `${career.wins}-${career.losses}${career.ties ? `-${career.ties}` : ''}`
  return (
    <>
      <div className="nls-tiles" data-testid="league-record-career-totals" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12 }}>
        <Card label="Record"><b className="nls-mono">{record}</b></Card>
        <Card label="Win %"><b className="nls-mono">{career.winRate != null ? `${Math.round(career.winRate * 100)}%` : '—'}</b></Card>
        <Card label="Playoffs"><b className="nls-mono">{career.playoffAppearances}</b></Card>
        <Card label="Titles"><b className="nls-mono">{career.championships}</b></Card>
      </div>
      <Card label={`Season by season · ${career.seasonsPlayed}`}>
        <ul className="nls-list" data-testid="league-record-seasons">
          {career.seasons.map((s) => (
            <li key={s.season} className="nls-toolbar">
              <b className="nls-grow">{s.season}</b>
              <span className="nls-mono">{s.wins}-{s.losses}{s.ties ? `-${s.ties}` : ''}</span>
              {s.championships ? <span className="nls-chip" data-tone="good">Champion</span> : s.playoffAppearances ? <span className="nls-chip">Playoffs</span> : null}
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}

function RankingsBody({ rankings }: { rankings: LeagueRecordPayload['rankings'] }) {
  if (!rankings || !rankings.available || rankings.rows.length === 0) {
    return (
      <p className="nls-empty" data-testid="league-record-rankings-empty">
        {rankings?.reason ?? 'Rankings start once the first week of this league is scored.'}
      </p>
    )
  }
  return (
    <Card label={rankings.week ? `After week ${rankings.week}` : 'This season'}>
      <ol className="nls-list" data-testid="league-record-rankings">
        {rankings.rows.map((r) => (
          <li key={r.rosterId} className="nls-toolbar" data-you={r.isYou || undefined}>
            <b className="nls-mono">{r.rank}</b>
            <span className="nls-grow">{r.isYou ? <b>{r.name} (you)</b> : r.name}</span>
            <span className="nls-mono">{r.record}</span>
            <span className="nls-mono nls-muted">{r.pointsFor.toFixed(1)} PF</span>
            {r.movement ? <span className="nls-chip" data-tone={r.movement > 0 ? 'good' : 'bad'}>{r.movement > 0 ? `▲${r.movement}` : `▼${Math.abs(r.movement)}`}</span> : null}
          </li>
        ))}
      </ol>
    </Card>
  )
}
