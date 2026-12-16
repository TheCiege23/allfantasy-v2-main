'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import { CoreNavIcon } from './CoreNavIcon'
import './league-actions.css'

const copy = defineMessages({
  en: {
    manage: 'Manage', matchup: 'See matchup',
    waivers: 'Find a pickup', roster: 'Check roster', standings: 'Standings',
    team: 'My team', week: 'Matchup',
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
    manage: 'Gestionar', matchup: 'Ver duelo',
    waivers: 'Buscar refuerzo', roster: 'Ver plantilla', standings: 'Posiciones',
    team: 'Mi equipo', week: 'Duelo',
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
