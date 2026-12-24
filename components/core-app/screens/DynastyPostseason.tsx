'use client'

import { useEffect, useState, useRef, type ReactNode } from 'react'
import { Trophy, Medal } from 'lucide-react'
import Link from 'next/link'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import { dynastyPostseasonMessages } from '@/lib/core-app/messages/dynastyPostseason'
import { gameTitle, standingLine, teamLabel, warPlan, type Game, type Postseason } from '@/lib/core-app/postseason'
import './dynasty-postseason.css'

type Draw = 'championship' | 'consolation'

/** A round's name, counted back from the final. Without a final on file it is only a number. */
function useRoundName(games: Game[], rounds: number[]) {
  const m = useMessages(dynastyPostseasonMessages)
  const last = rounds[rounds.length - 1]
  const named = games.some(g => g.placement === 1 && g.round === last)
  return (round: number) => {
    const left = rounds.length - 1 - rounds.indexOf(round)
    return (named && [m.roundFinal, m.roundSemi, m.roundQuarter][left]) || m.round(round)
  }
}

function RoundTrack({ games, draw, title }: { games: Game[]; draw: Draw; title: string }) {
  const m = useMessages(dynastyPostseasonMessages)
  const track = useRef<HTMLDivElement>(null)
  const [paths, setPaths] = useState<string[]>([])
  const rounds = [...new Set(games.map(g => g.round))].sort((a, b) => a - b)
  const roundName = useRoundName(games, rounds)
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
    <div className="af-post-track" tabIndex={0} aria-label={m.roundsLabel(title)}>
      <div className="af-post-grid" ref={track}>
        <svg aria-hidden="true">{paths.map((d, i) => <path pathLength="1" key={i} d={d} />)}</svg>
        {rounds.map(round => {
          const list = games.filter(g => g.round === round)
          const weeks = list.find(g => g.weeks?.length)?.weeks
          return (
            <div className="af-post-round" key={round}>
              <h4>{roundName(round)}{weeks ? <span> · {m.weeks(weeks)}</span> : null}</h4>
              <div>{list.map((g, index) => <GameCard key={index} game={g} draw={draw} />)}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function GameCard({ game, draw, showRound }: { game: Game; draw: Draw; showRound?: boolean }) {
  const m = useMessages(dynastyPostseasonMessages)
  const lower = draw === 'consolation'
  const label = [
    showRound ? (game.weeks?.length ? m.weeks(game.weeks) : m.round(game.round)) : null,
    m.game(game.no ?? null), gameTitle(game, lower, m),
  ].filter(Boolean).join(' · ')
  return (
    <article data-game={game.id} data-sources={game.sources?.join(' ')}
      data-mine={game.teams.some(t => t.mine)} data-final={game.placement === 1}>
      <small>{label}{game.live && !game.complete ? <em>{m.live}</em> : null}</small>
      {game.teams.map((t, side) => (
        <div key={side} data-winner={t.winner} data-viewer={t.mine} data-open={!t.name || undefined}>
          <span>
            {t.seed ? <i>#{t.seed}</i> : null}{t.seed ? ' ' : ''}{teamLabel(t, lower, m, game.bye)}{t.mine ? ' · ' + m.you : ''}
            {t.record ? <small>{t.record}</small> : null}
          </span>
          <b>{t.score?.toFixed(2)}{t.winner ? <> <span role="img" aria-label={m.won}>✓</span></> : ''}</b>
        </div>
      ))}
    </article>
  )
}

export function Bracket({ games, draw }: { games: Game[]; draw: Draw }) {
  const m = useMessages(dynastyPostseasonMessages)
  const title = draw === 'championship' ? m.championship : m.consolation
  const place = (g: Game) => g.side || (g.placement ?? 0) > 1
  const main = games.filter(g => !place(g))
  const places = games.filter(place)
  const mine = games.some(g => g.teams.some(t => t.mine))
  const Icon = draw === 'championship' ? Trophy : Medal
  return (
    <section className="af-post-board" aria-label={title} data-draw={draw}>
      <h3><Icon size={24} aria-hidden />{title}{mine && <span>{m.yourBracket}</span>}</h3>
      {!games.length && <p>{draw === 'championship' ? m.noChampionshipGames : m.noConsolationGames}</p>}
      {main.length > 0 && <RoundTrack games={main} draw={draw} title={title} />}
      {places.length > 0 && <>
        <h4>{m.placements} · {title}</h4>
        <div className="af-post-places">{places.map((g, i) => <GameCard key={i} game={g} draw={draw} showRound />)}</div>
      </>}
    </section>
  )
}

/** Both brackets, the one you are in first. An empty lower bracket is left out rather than announced. */
function Brackets({ championship, consolation }: { championship: Game[]; consolation: Game[] }) {
  const isMine = (games: Game[]) => games.some(g => g.teams.some(t => t.mine))
  const draws: Draw[] = isMine(consolation) && !isMine(championship) ? ['consolation', 'championship'] : ['championship', 'consolation']
  return <>{draws.map(draw => {
    const games = draw === 'championship' ? championship : consolation
    return draw === 'consolation' && !games.length ? null : <Bracket key={draw} draw={draw} games={games} />
  })}</>
}

export function DynastySchedule({ children, heading, leagueId, week, native, initialWeekly = false }: {
  heading?: ReactNode; initialWeekly?: boolean; children: ReactNode; leagueId: string; week?: number | null; native?: boolean
}) {
  const [weekly, setWeekly] = useState(initialWeekly)
  const m = useMessages(dynastyPostseasonMessages)
  return <>
    <div className="af-post-switch" role="group" aria-label={m.viewLabel}>
      <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>{m.viewPlayoffs}</button>
      <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>{m.viewWeekly}</button>
    </div>
    {heading}
    {weekly ? children : <DynastyPostseason leagueId={leagueId} week={week} native={native} fallback={children} under={children} />}
  </>
}

export function DynastyPostseason({ leagueId, plan = false, native = false, week, fallback, under }: {
  /** Shown only when there is no bracket to draw. */
  fallback?: ReactNode
  /** Shown under a projected bracket too: before the playoffs the weekly schedule is still the main thing. */
  under?: ReactNode
  leagueId: string; plan?: boolean; native?: boolean; week?: number | null
}) {
  const [state, setState] = useState<{ id: string; data: Postseason | null }>()
  const { language } = useOptionalLanguage()
  const m = useMessages(dynastyPostseasonMessages)
  const id = encodeURIComponent(leagueId)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/leagues/' + id + '/dynasty-postseason', { signal: controller.signal, cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setState({ id, data }) })
      .catch(() => { if (!controller.signal.aborted) setState({ id, data: null }) })
    return () => controller.abort()
  }, [id, week])
  if (state?.id !== id) return <p className="af-post" role="status">{m.checking}</p>
  if (!state.data) return <><p className="af-post">{m.unavailable}</p>{fallback}</>
  const data = { ...state.data, week: week ?? state.data.week }
  const href = (tab: string) => native ? '/league/' + id + '?tab=' + tab : '/core/' + tab + '?league=' + id
  if (plan) {
    const [goal, first, next, path] = warPlan(data, language)
    const closed = data.deadline != null && data.week != null && data.week > data.deadline
    const building = data.status === 'eliminated' || data.status === 'champion'
    return (
      <section className="af-post af-post-plan" aria-label={m.planLabel}>
        <small>{m.planKicker(data.week)}</small>
        <h2>{goal}</h2>
        <div className="af-post-steps">
          <Link href={href(native ? 'team' : 'my-team')}><b>01 · {m.stepRoster} →</b>{first}</Link>
          <Link href={href('waivers')}><b>02 · {m.stepWaivers} →</b>{next}</Link>
          <Link href={href('schedule')}><b>03 · {m.stepBrackets} →</b>
            {path || (building ? m.bracketsBuilding : m.bracketsPlaying)}
          </Link>
        </div>
        {closed && <p>{m.tradesClosed(data.deadline!)}</p>}
      </section>
    )
  }
  if (data.projected) {
    const { championship, consolation, seed, spots, bye } = data.projected
    return <>
      <section className="af-post af-post-playoffs" aria-label={m.projectedTitle} data-projected>
        <small>{m.kicker(data.start)}</small>
        <h2>{m.projectedTitle}</h2>
        {seed ? <p className="af-post-standing">{seed <= spots ? m.projectedIn(seed, bye) : m.projectedOut(seed, spots)}</p> : null}
        <p className="af-post-note">{m.projectedNote}</p>
        <Brackets championship={championship} consolation={consolation} />
      </section>
      {under}
    </>
  }
  if (!data.championship.length && !data.consolation.length && fallback) return <>
    <p className="af-post">{m.unpublished(data.start)}</p>
    {fallback}
  </>
  return (
    <section className="af-post af-post-playoffs" aria-label={m.title}>
      <small>{m.kicker(data.start)}</small>
      <h2>{m.title}</h2>
      {data.standing ? <p className="af-post-standing">{standingLine(data.standing, m)}</p> : null}
      <Brackets championship={data.championship} consolation={data.consolation} />
    </section>
  )
}
