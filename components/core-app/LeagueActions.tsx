'use client'

import { createContext, useContext, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowRight, ChevronDown, ShieldCheck } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import { journeyMessages } from '@/lib/core-app/messages/coreJourney'
import { leagueSections } from '@/lib/core-app/coreJourney'
import { CoreNavIcon } from './CoreNavIcon'
import type { CoreNavKey } from './AfCoreShell'
import './league-actions.css'

const copy = defineMessages({
  en: {
    starters: 'View starters', compare: 'Compare lineups', pickups: 'See pickups', manage: 'Manage', sections: 'All sections', lineup: 'Review lineup', matchup: 'See matchup',
    waivers: 'Find a pickup', trades: 'Review trades', roster: 'Check roster', standings: 'Standings',
    team: 'My team', week: 'Matchup', wire: 'Waivers', market: 'Trades',
    slots: (n: number) => n === 1 ? '1 open starter slot' : n + ' open starter slots',
    filled: (n: number) => n + ' starter slots filled',
    games: (n: number) => n === 1 ? '1 league matchup' : n + ' league matchups',
    claims: (n: number) => n === 1 ? '1 claim pending' : n + ' claims pending',
    review: 'Review claims', offers: 'View offers',
    incoming: (n: number) => n + ' incoming', outgoing: (n: number) => n + ' sent',
    approvals: (n: number) => n === 1 ? '1 needs approval' : n + ' need approval',
    none: 'No offers to review', available: 'Available players',
  },
  es: {
    starters: 'Ver titulares', compare: 'Comparar alineaciones', pickups: 'Ver refuerzos', manage: 'Gestionar', sections: 'Secciones', lineup: 'Revisar alineación', matchup: 'Ver duelo',
    waivers: 'Buscar refuerzo', trades: 'Ver intercambios', roster: 'Ver plantilla', standings: 'Posiciones',
    team: 'Mi equipo', week: 'Duelo', wire: 'Waivers', market: 'Intercambios',
    slots: (n: number) => n === 1 ? '1 puesto titular libre' : n + ' puestos titulares libres',
    filled: (n: number) => n + ' puestos titulares ocupados',
    games: (n: number) => n === 1 ? '1 duelo de liga' : n + ' duelos de liga',
    claims: (n: number) => n === 1 ? '1 solicitud pendiente' : n + ' solicitudes pendientes',
    review: 'Ver solicitudes', offers: 'Ver ofertas',
    incoming: (n: number) => n + ' recibidas', outgoing: (n: number) => n + ' enviadas',
    approvals: (n: number) => n === 1 ? '1 por aprobar' : n + ' por aprobar',
    none: 'Sin ofertas por revisar', available: 'Jugadores disponibles',
  },
})

type Screen = 'my-team' | 'matchup' | 'waivers' | 'trades'
const labels = { 'my-team': 'team', matchup: 'week', waivers: 'wire', trades: 'market' } as const
const actions = { 'my-team': 'roster', matchup: 'matchup', waivers: 'waivers', trades: 'trades', standings: 'standings' } as const
const targets = {
  'my-team': ['matchup', 'waivers'], matchup: ['my-team', 'standings'],
  waivers: ['my-team', 'trades'], trades: ['my-team', 'waivers'],
} as const
type Item = { key: CoreNavKey; href: string; label: string; badge?: { text: string } }

const jumpLabels = { 'my-team': 'starters', matchup: 'compare', waivers: 'pickups', trades: 'offers' } as const

function openTarget(target: HTMLElement) {
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true
  }
  const focus = target instanceof HTMLDetailsElement ? target.querySelector('summary') ?? target : target
  if (focus === target) focus.tabIndex = -1
  focus.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
}

export function CoreLeagueActions({ target, active, sections, translate, needsLineup, hasOffer }: {
  target?: HTMLElement | null; active: Screen; sections: { id: string; items: Item[] }[]; translate: (label: string) => string
  needsLineup: boolean; hasOffer: boolean
}) {
  const m = useMessages(copy)
  const nav = useMessages(journeyMessages)
  const groups = leagueSections(sections)
  const links = groups.flatMap(group => group.links)
  const find = (key: string) => links.find(link => link.key === key)
  const manage = find('commissioner')
  const order = needsLineup && active === 'my-team' ? ['waivers', 'matchup'] as const :
    hasOffer && active === 'waivers' ? ['trades', 'my-team'] as const : targets[active]
  const next = order.find(find)
  return (
    <nav className="league-flow" aria-label={nav.areas} onKeyDown={e => {
      if (e.key !== 'Escape') return
      const details = e.currentTarget.querySelector('details')
      if (details?.open) { details.open = false; details.querySelector('summary')?.focus() }
    }}>
      <div className="league-flow-row">
        <strong aria-current="page"><CoreNavIcon navKey={active} size={18} />{m[labels[active]]}</strong>
        {target && !(active === 'my-team' && needsLineup) && !(active === 'trades' && hasOffer) ?
          <button type="button" className="league-flow-go" onClick={() => openTarget(target)}>
            {m[jumpLabels[active]]}<ArrowDown size={16} aria-hidden />
          </button> : next && <Link className="league-flow-go" href={find(next)!.href} data-core-nav="" prefetch={false}>
          {next === 'my-team' && needsLineup ? m.lineup : m[actions[next]]}<ArrowRight size={16} aria-hidden />
        </Link>}
        {manage && <Link className="league-flow-manage" href={manage.href} data-core-nav="" prefetch={false}>
          <ShieldCheck size={17} aria-hidden />{m.manage}
        </Link>}
      </div>
      <details onClick={e => { if ((e.target as Element).closest('a')) e.currentTarget.open = false }}>
        <summary>{m.sections}<ChevronDown size={16} aria-hidden /></summary>
        <div className="league-flow-grid">
          {groups.map(group => <div key={group.id}>
            <strong>{nav[group.id]}</strong>
            {group.links.map(item => <Link key={item.key} href={item.href} prefetch={false} data-core-nav=""
              aria-current={active === item.key ? 'page' : undefined}>
              <CoreNavIcon navKey={item.key} size={16} />{translate(item.label)}{item.badge && <b>{item.badge.text}</b>}
            </Link>)}
          </div>)}
        </div>
      </details>
    </nav>
  )
}

export const LeagueActionContext = createContext<{
  tabs: readonly { id: string }[]
  select: (tab: string) => void
  commissioner: boolean
} | null>(null)

type Facts =
  | { screen: 'my-team'; slots: number; open: number; automatic: boolean }
  | { screen: 'matchup'; games: number | null; final: boolean }
  | { screen: 'waivers'; pending: number; review: () => void }
  | { screen: 'trades'; incoming: number; outgoing: number; approvals: number; review: () => void }

export function LeagueActions(props: Facts & { fallback?: ReactNode }) {
  const ctx = useContext(LeagueActionContext)
  const m = useMessages(copy)
  if (!ctx) return <>{props.fallback}</>
  const tab = (...ids: string[]) => ids.find(id => ctx.tabs.some(t => t.id === id))
  const roster = tab('roster', 'team', 'squad')
  const matchup = tab('matchups', 'matchup', 'fixtures')
  const wire = tab('waivers', 'players')
  const manage = ctx.commissioner && tab('commissioner')
  let status: string
  let action: string | undefined
  let click: (() => void) | undefined
  function jump(to: string | undefined, label: string) {
    if (to) { action = label; click = () => ctx?.select(to) }
  }
  switch (props.screen) {
    case 'my-team':
      status = props.automatic ? m.team : props.open ? m.slots(props.open) : m.filled(props.slots)
      if (!props.automatic && props.open && wire) jump(wire, m.waivers)
      else jump(matchup, m.matchup)
      break
    case 'matchup':
      status = props.games ? m.games(props.games) : m.week
      if (props.final && tab('standings', 'table')) jump(tab('standings', 'table'), m.standings)
      else jump(roster, m.roster)
      break
    case 'waivers':
      status = props.pending ? m.claims(props.pending) : m.available
      if (props.pending) { action = m.review; click = props.review }
      else jump(roster, m.roster)
      break
    case 'trades': {
      const parts = [ctx.commissioner && props.approvals > 0 && m.approvals(props.approvals),
        props.incoming > 0 && m.incoming(props.incoming), props.outgoing > 0 && m.outgoing(props.outgoing)]
      status = parts.filter(Boolean).join(' · ') || m.none
      if (props.incoming || props.outgoing || (ctx.commissioner && props.approvals)) { action = m.offers; click = props.review }
      else jump(roster, m.roster)
      break
    }
  }
  if (!click && !manage) return null
  return <div className="league-flow league-flow-row">
    <strong><CoreNavIcon navKey={props.screen} size={18} />{status}</strong>
    {click && <button type="button" className="league-flow-go" onClick={click}
      data-testid={props.screen === 'waivers' && props.pending ? 'players-claims-toggle' : undefined}>
      {action}<ArrowRight size={16} aria-hidden /></button>}
    {manage && <button type="button" className="league-flow-manage" onClick={() => ctx.select(manage)}>
      <ShieldCheck size={17} aria-hidden />{m.manage}</button>}
  </div>
}
