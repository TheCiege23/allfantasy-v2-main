'use client'

import Link from 'next/link'
import { playoffCounts } from '@/lib/core-app/playoffFilter'
import type { PlayoffBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { railRowMessages } from '@/lib/core-app/messages/railRow'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useMessages } from '@/components/i18n/useMessages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'

export type LeagueTask = {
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

type League = { id: string; name: string; isCommissioner?: boolean }

type Brackets = Readonly<Record<string, PlayoffBracketStatus>>

export function PlayoffSummary({ leagues, brackets, managing, scope }: {
  leagues: League[]
  brackets?: Brackets
  managing: boolean
  scope?: string | null
}) {
  const m = useMessages(railRowMessages)
  if (!brackets) return null
  const counts = playoffCounts(leagues.map(l => ({ bracket: brackets[l.id] })))
  if (!counts.active && !counts.champion && !counts.eliminated) return null
  const label = <><span>{m.playoffs}</span>
    <strong>{counts.active ? m.playoffRace(counts.active) : m.playoffFinished}</strong>
    {counts.contention > 0 && <small>{m.playoffFinals(counts.contention)}</small>}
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

export function RoleOverview({ viewer, selected, leagues, task, children, hasReviews, feature, brackets, homeScope }: {
  brackets?: Brackets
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
  useEffect(() => {
    try {
      const value = localStorage.getItem(storage)
      setChoice(value === 'manage' || value === 'team' ? { key: storage, manage: value === 'manage' } : null)
    } catch { /* Storage is optional. */ }
  }, [storage])
  const summary = (managing: boolean) => !selected && <PlayoffSummary leagues={managing ? managed : leagues}
    managing={managing} brackets={brackets} scope={homeScope} />
  if (!first) return <>{summary(false)}{children}{feature}</>
  const manage = choice?.key === storage ? choice.manage : priority?.severity === 'bad' || (!hasReviews && Boolean(priority || selected))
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
      {summary(manage)}
      {feature}
      {manage ? <section className="af-review af-run-overview" aria-label={m.manageLeagues}>
        <div className="af-review-row">
          <div>
            <span className="af-review-progress">{priority?.leagueName || (single ? first.name : m.running(managed.length))}</span>
            <strong>{priority?.title ?? m.leagueWork}</strong>
          </div>
          {action?.external
            ? <a className="af-review-go" target="_blank" rel="noopener noreferrer" href={action.href}>{action.label} ↗</a>
            : <Link className="af-review-go" prefetch={false} href={action?.href ?? hub}>{action?.label ?? m.openHub} →</Link>}
        </div>
      </section> : hasReviews || selected ? children : (
        <div className="af-team-quick">
          <Link href={selected ? '/core/my-team?league=' + encodeURIComponent(selected) : '/core/week'}>
            {selected ? m.roster : m.week} →
          </Link>
        </div>
      )}
    </>
  )
}
