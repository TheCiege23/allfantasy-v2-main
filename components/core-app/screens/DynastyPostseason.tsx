'use client'

import { useEffect, useState, useRef, type ReactNode } from 'react'
import { Trophy, Medal } from 'lucide-react'
import Link from 'next/link'
import { warPlan, type Game, type Postseason } from '@/lib/core-app/postseason'
import './dynasty-postseason.css'

function RoundTrack({ games, title }: { games: Game[]; title: string }) {
  const track = useRef<HTMLDivElement>(null)
  const [paths, setPaths] = useState<string[]>([])
  const rounds = [...new Set(games.map(g => g.round))].sort((a, b) => a - b)
  useEffect(() => {
    const root = track.current
    if (!root || typeof ResizeObserver === 'undefined') return
    const cards = Array.from(root.querySelectorAll<HTMLElement>('article'))
    const observer = new ResizeObserver(() => {
      const origin = root.getBoundingClientRect()
      const lines: string[] = []
      for (const target of cards) {
        const to = target.getBoundingClientRect()
        for (const id of target.dataset.sources?.split(' ') ?? []) {
          const source = id && cards.find(c => c.dataset.game === id)
          if (!source) continue
          const from = source.getBoundingClientRect()
          // Never draw through an intervening round.
          if (to.left <= from.right || to.left - from.right > 50) continue
          const x = from.right - origin.left
          const end = to.left - origin.left
          lines.push('M ' + x + ' ' + (from.top + from.height / 2 - origin.top) +
            ' H ' + (x + end) / 2 + ' V ' + (to.top + to.height / 2 - origin.top) + ' H ' + end)
        }
      }
      setPaths(lines)
    })
    observer.observe(root)
    cards.forEach(card => observer.observe(card))
    return () => observer.disconnect()
  }, [games])
  return (
    <div className="af-post-track" tabIndex={0} aria-label={title + ' rounds'}>
      <div className="af-post-grid" ref={track}>
        <svg aria-hidden="true">{paths.map((d, i) => <path pathLength="1" key={i} d={d} />)}</svg>
        {rounds.map(round => (
          <div className="af-post-round" key={round}>
            <h4>Round {round}</h4>
            <div>{games.filter(g => g.round === round).map((g, index) =>
              <GameCard key={index} game={g} />
            )}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function GameCard({ game }: { game: Game }) {
  return (
    <article data-game={game.id} data-sources={game.sources?.join(' ')}
      data-mine={game.teams.some(t => t.mine)} data-final={game.placement === 1}>
      <small>{game.label}</small>
      {game.teams.map((t, side) => (
        <div key={side} data-winner={t.winner} data-viewer={t.mine}>
          <span>{t.seed ? '#' + t.seed + ' ' : ''}{t.name}{t.mine ? ' · You' : ''}</span>
          <b>{t.score?.toFixed(2)}{t.winner ? ' ✓' : ''}</b>
        </div>
      ))}
    </article>
  )
}

export function Bracket({ games, title }: { games: Game[]; title: string }) {
  const main = games.filter(g => !g.placement || g.placement === 1)
  const places = games.filter(g => (g.placement ?? 0) > 1)
  const mine = games.some(g => g.teams.some(t => t.mine))
  const Icon = title === 'Championship' ? Trophy : Medal
  return (
    <section className="af-post-board" aria-label={title} data-draw={title}>
      <h3><Icon size={24} aria-hidden />{title}{mine && <span>Your bracket</span>}</h3>
      {!games.length && <p>No {title.toLowerCase()} games on file yet.</p>}
      {main.length > 0 && <RoundTrack games={main} title={title} />}
      {places.length > 0 && <>
        <h4>Placement games · {title} bracket</h4>
        <div className="af-post-places">{places.map((g, i) =>
          <GameCard key={i} game={{ ...g, label: 'Round ' + g.round + ' · ' + g.label }} />
        )}</div>
      </>}
    </section>
  )
}

export function DynastySchedule({ children, heading, leagueId, week, native, initialWeekly = false }: {
  heading?: ReactNode; initialWeekly?: boolean; children: ReactNode; leagueId: string; week?: number | null; native?: boolean
}) {
  const [weekly, setWeekly] = useState(initialWeekly)
  return <>
    <div className="af-post-switch" role="group" aria-label="Schedule view">
      <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>Playoffs</button>
      <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>Weekly schedule</button>
    </div>
    {heading}
    {weekly ? children : <DynastyPostseason leagueId={leagueId} week={week} native={native} fallback={children} />}
  </>
}

export function DynastyPostseason({ leagueId, plan = false, native = false, week, fallback }: {
  fallback?: ReactNode; leagueId: string; plan?: boolean; native?: boolean; week?: number | null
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
  if (!state.data) return <><p className="af-post">Playoff results are unavailable right now.</p>{fallback}</>
  const data = { ...state.data, week: week ?? state.data.week }
  const href = (tab: string) => native ? '/league/' + id + '?tab=' + tab : '/core/' + tab + '?league=' + id
  if (plan) {
    const [goal, first, next, path] = warPlan(data)
    const closed = data.deadline != null && data.week != null && data.week > data.deadline
    const building = data.status === 'eliminated' || data.status === 'champion'
    return (
      <section className="af-post af-post-plan" aria-label="Your game plan">
        <small>Dynasty game plan {data.week ? ' · Week ' + data.week : ''}</small>
        <h2>{goal}</h2>
        <div className="af-post-steps">
          <Link href={href(native ? 'team' : 'my-team')}><b>01 · Review roster →</b>{first}</Link>
          <Link href={href('waivers')}><b>02 · Check waivers →</b>{next}</Link>
          <Link href={href('schedule')}><b>03 · See brackets →</b>
            {path || (building ? 'Check final placements and confirm draft order rules.' : 'Check the next round and any byes before making a move.')}
          </Link>
        </div>
        {closed && <p>Trades closed after week {data.deadline}. Save trade targets for the offseason.</p>}
      </section>
    )
  }
  if (!data.championship.length && !data.consolation.length && fallback) return <>
    <p className="af-post">Brackets have not been published yet.{data.start ? ' Playoffs start in week ' + data.start + '.' : ''}</p>
    {fallback}
  </>
  return (
    <section className="af-post af-post-playoffs" aria-label="Playoff brackets">
      <small>Dynasty{data.start ? ' · Starts week ' + data.start : ''}</small>
      <h2>Playoff brackets</h2>
      <Bracket title="Championship" games={data.championship} />
      <Bracket title="Consolation" games={data.consolation} />
    </section>
  )
}
