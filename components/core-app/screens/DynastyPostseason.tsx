'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { warPlan, type Game, type Postseason } from '@/lib/core-app/postseason'
import './dynasty-postseason.css'

export function Bracket({ games, title }: { games: Game[]; title: string }) {
  const rounds = [...new Set(games.map(g => g.round))].sort((a, b) => a - b)
  return (
    <section className="af-post-board" aria-label={title}>
      <h3>{title}</h3>
      {!games.length ? <p>No {title.toLowerCase()} games on file yet.</p> : (
        <div className="af-post-track" tabIndex={0} aria-label={title + ' rounds'}>
          {rounds.map(round => (
            <div className="af-post-round" key={round}>
              <h4>Round {round}</h4>
              <div>{games.filter(g => g.round === round).map((g, index) => (
                <article key={index} data-mine={g.teams.some(t => t.mine)}>
                  <small>{g.label}</small>
                  {g.teams.map((t, side) => (
                    <div key={side} data-winner={t.winner}>
                      <span>{t.name}{t.mine ? ' · You' : ''}</span>
                      <b>{t.score?.toFixed(1)}{t.winner ? ' ✓' : ''}</b>
                    </div>
                  ))}
                </article>
              ))}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function DynastyPostseason({ leagueId, plan = false, native = false, week }: {
  leagueId: string; plan?: boolean; native?: boolean; week?: number | null
}) {
  const [state, setState] = useState<{ id: string; data: Postseason | null }>()
  const id = encodeURIComponent(leagueId)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/leagues/' + id + '/dynasty-postseason', { signal: controller.signal, cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setState({ id, data }) })
      .catch(() => { if (!controller.signal.aborted) setState({ id, data: null }) })
    return () => controller.abort()
  }, [id, week])
  if (state?.id !== id) return <p className="af-post" role="status">Checking playoff results…</p>
  if (!state.data) return <p className="af-post">Playoff results are unavailable right now.</p>
  const data = { ...state.data, week: week ?? state.data.week }
  const href = (tab: string) => native ? '/league/' + id + '?tab=' + tab : '/core/' + tab + '?league=' + id
  if (plan) {
    const [goal, first, next] = warPlan(data)
    const closed = data.deadline != null && data.week != null && data.week > data.deadline
    const building = data.status === 'eliminated' || data.status === 'champion'
    return (
      <section className="af-post" aria-label="Your game plan">
        <small>DYNASTY GAME PLAN {data.week ? ' · WEEK ' + data.week : ''}</small>
        <h2>{goal}</h2>
        <div className="af-post-steps">
          <Link href={href(native ? 'team' : 'my-team')}><b>01 · Review roster →</b>{first}</Link>
          <Link href={href('waivers')}><b>02 · Check waivers →</b>{next}</Link>
          <Link href={href('schedule')}><b>03 · See brackets →</b>
            {closed ? 'Trades closed after week ' + data.deadline + '. Save trade targets for the offseason.' :
              building ? 'Check final placements and confirm draft order rules.' : 'Check the next round and any byes before making a move.'}
          </Link>
        </div>
      </section>
    )
  }
  return (
    <section className="af-post" aria-label="Playoff brackets">
      <small>POSTSEASON {data.start ? ' · STARTS WEEK ' + data.start : ''}</small>
      <h2>Playoff brackets</h2>
      <Bracket title="Championship" games={data.championship} />
      <Bracket title="Consolation" games={data.consolation} />
    </section>
  )
}
