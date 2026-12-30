'use client'

import Link from 'next/link'
import { playoffActions, type PlayoffData, type PlayoffLeague } from '@/lib/core-app/playoffActions'
import { matchesPlayoffFilter, playoffCounts } from '@/lib/core-app/playoffFilter'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'

export type LeagueTask = {
  /** Scoped reminder only. Never auto-switch away from the team view. */
  fallback?: boolean
  leagueId: string | null
  leagueName: string | null
  title: string
  severity: 'bad' | 'warn' | 'info'
  action: { label: string; href: string; external: boolean } | null
}

export const LeagueTaskContext = createContext<((task: LeagueTask | null) => void) | null>(null)

// Publish just the leading item from the existing scoped Home read without blocking the shell.
export function PublishLeagueTask({ task }: { task: LeagueTask }) {
  const publish = useContext(LeagueTaskContext)
  useEffect(() => {
    if (!publish) return
    publish(task)
    return () => publish(null)
  }, [publish, task])
  return null
}

export function welcomeName(username?: string | null, displayName?: string | null) {
  for (const raw of [username, displayName]) {
    const name = raw?.trim()
    if (name && !name.includes('@')) return name
  }
  return null
}

export function WelcomeLine({ username, displayName }: { username?: string | null; displayName?: string | null }) {
  const m = useMessages(journeyMessages)
  const name = welcomeName(username, displayName)
  return <p className="af-hello">{m.welcome}{name && <>, <bdi>{name}</bdi></>}</p>
}

type League = PlayoffLeague

type Brackets = Readonly<Record<string, PlayoffBracketStatus>>

export function PlayoffSummary({ leagues, brackets, managing, scope, championshipWeek }: {
  leagues: League[]
  brackets?: Brackets
  /** Named only while one of these football leagues is still in play. */
  championshipWeek?: boolean
  managing: boolean
  scope?: string | null
}) {
  const m = useMessages(railRowMessages)
  if (!brackets) return null
  const counts = playoffCounts(leagues.map(l => ({ bracket: brackets[l.id] })))
  if (!counts.active && !counts.champion && !counts.eliminated) return null
  const named = championshipWeek && leagues.some(l => l.sport === 'NFL' && matchesPlayoffFilter('active', null, brackets[l.id]))
  const finals = counts.contention
  const label = <><span>{named ? m.championshipWeek : m.playoffs}</span>
    <strong>{finals ? m.titleGames(finals) : counts.active ? m.playoffRace(counts.active) : m.playoffFinished}</strong>
    {finals > 0 && counts.active > finals && <small>{m.playoffMore(counts.active - finals)}</small>}
  </>
  if (!counts.active) return <div className="af-title-race">{label}</div>
  const params = new URLSearchParams({ playoffs: 'active' })
  if (managing) params.set('commissioner', '1')
  if (scope) params.set('playoffScope', scope)
  return <Link className="af-title-race" href={'/core/leagues?' + params} prefetch={false}>
    {label}
    <b>{m.playoffView} <span aria-hidden="true">→</span></b>
  </Link>
}

function PlayoffActions({ leagues, brackets, lineup, playoff, managing }: {
  leagues: League[]
  brackets: Brackets
  lineup?: string[] | null
  playoff?: PlayoffData
  managing: boolean
}) {
  const m = useMessages(railRowMessages)
  const clocks = playoff?.clocks
  const [expanded, setExpanded] = useState(false)
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!clocks?.length) return
    const refresh = () => setNow(Date.now())
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [clocks])
  const actions = playoffActions(leagues, brackets, lineup, clocks ?? [], now)
  if (!actions.length) return null
  const format = new Intl.DateTimeFormat(m.dateLocale, {
    weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  return <section className="af-playoff-actions" aria-label={m.playoffActions}>
    {(expanded ? actions : actions.slice(0, 3)).map(({ league, kind, at, href }) => (
      <Link key={kind + league.id} href={href} prefetch={false} data-action={kind}>
        <span>
          <strong>{kind === 'lineup' && managing ? m.yourLineup : m.playoffAction(kind)}</strong>
          <bdi>{league.name}</bdi>
          {kind === 'lineup' && playoff?.issues[league.id] && <small> · {m.playoffProblem(playoff.issues[league.id])}</small>}
        </span>
        {at && <time dateTime={new Date(at).toISOString()}>
          {kind === 'lineup' && <>{m.starterKickoff} </>}{format.format(at)}
        </time>}
        <span aria-hidden="true">→</span>
      </Link>
    ))}
    {actions.length > 3 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? m.fewerActions : m.moreActions(actions.length - 3)}
    </button>}
  </section>
}

export function RoleOverview({ viewer, selected, leagues, task, children, hasReviews, feature, brackets, championshipWeek, homeScope, lineup, playoff }: {
  lineup?: string[] | null
  playoff?: PlayoffData
  brackets?: Brackets
  championshipWeek?: boolean
  homeScope?: string | null
  viewer: string
  selected?: string | null
  leagues: League[]
  task: LeagueTask | null
  children: ReactNode
  hasReviews: boolean
  /** The league's own row: under the switch for someone who runs it, after the week's decision for everyone else. */
  feature?: ReactNode
}) {
  const m = useMessages(journeyMessages)
  const managed = leagues.filter(l => l.isCommissioner && (!selected || l.id === selected))
  const first = managed[0]
  const priority = task?.leagueId && managed.some(l => l.id === task.leagueId) ? task : null
  const storage = 'af-focus-v1:' + JSON.stringify([viewer, selected ?? null])
  const [choice, setChoice] = useState<{ key: string; manage: boolean } | null>(null)
  // Keep the server default, then restore this viewer's choice before the hydrated view paints.
  useLayoutEffect(() => {
    try {
      const value = localStorage.getItem(storage)
      setChoice(value === 'manage' || value === 'team' ? { key: storage, manage: value === 'manage' } : null)
    } catch { /* Storage is optional. */ }
  }, [storage])
  const summary = (managing: boolean) => {
    if (selected || !brackets) return null
    const visible = managing ? managed : leagues
    return <>
      <PlayoffSummary leagues={visible} managing={managing} brackets={brackets} scope={homeScope} championshipWeek={championshipWeek} />
      <PlayoffActions key={String(managing)} leagues={visible} managing={managing}
        brackets={brackets} lineup={lineup} playoff={playoff} />
    </>
  }
  if (!first) return <>{summary(false)}{children}{feature}</>
  const manage = choice?.key === storage ? choice.manage : priority?.severity === 'bad' || (!hasReviews && Boolean((priority && !priority.fallback) || selected))
  function choose(value: boolean) {
    setChoice({ key: storage, manage: value })
    try { localStorage.setItem(storage, value ? 'manage' : 'team') } catch { /* In-memory preference. */ }
  }
  const single = managed.length === 1
  const hub = single ? '/core/commissioner?league=' + encodeURIComponent(first.id) : '/core/commissioner'
  const action = priority?.action
  return (
    <>
      <div className="af-focus-switch" role="group" aria-label={m.focus}>
        <button type="button" aria-pressed={!manage} onClick={() => choose(false)}>
          {selected ? m.myTeam : m.myTeams}
        </button>
        <button type="button" aria-pressed={manage} onClick={() => choose(true)}>
          {single ? m.manageLeague : m.manageLeagues}
          {priority && !manage && <span aria-label={m.attention}> •</span>}
        </button>
      </div>
      {selected && feature}
      {manage && <section className="af-review af-run-overview" aria-label={m.manageLeagues} data-severity={priority?.severity}>
        <div className="af-review-row">
          <div>
            <span className="af-review-progress">{single ? first.name : m.running(managed.length)}</span>
            <h2>{priority?.title ?? m.leagueWork}</h2>
            {!single && priority?.leagueName && <p><bdi>{priority.leagueName}</bdi></p>}
          </div>
          {action?.external
            ? <a className="af-review-go" target="_blank" rel="noopener noreferrer" href={action.href}>{action.label} ↗</a>
            : <Link className="af-review-go" prefetch={false} href={action?.href ?? hub}>{action?.label ?? m.openHub} →</Link>}
        </div>
      </section>}
      {summary(manage)}
      {!selected && feature}
      {!manage && (hasReviews || selected ? children : (
        <div className="af-team-quick">
          <Link href={selected ? '/core/my-team?league=' + encodeURIComponent(selected) : '/core/week'}>
            {selected ? m.roster : m.week} →
          </Link>
        </div>
      ))}
    </>
  )
}
