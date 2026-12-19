'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useEntitlements } from '@/hooks/useEntitlements'
import { CORE_DEPTH } from '@/lib/core-app/coreDepthAccess'
import { getDisplayPlanName } from '@/lib/subscription/feature-access'
import { defineMessages } from '@/lib/i18n/messages'
import { useMessages } from '@/components/i18n/useMessages'
import { CoreNavIcon } from '../CoreNavIcon'
import './home-access.css'

const copy = defineMessages({
  en: {
    title: 'Included tools', basic: 'Free tools', admin: 'Admin access', grace: 'Grace period',
    inactive: 'Paid tools are inactive.', unavailable: 'Couldn’t verify plan access.', retry: 'Retry',
    players: 'Player deep dives', trades: 'Trade breakdowns', history: 'Decision history',
    oversight: 'Commissioner insights', role: 'Commissioner insights require a league you run.',
    explore: 'Find players', evaluate: 'Evaluate trades', tools: 'Explore tools',
    playersHint: 'Market value and history', tradesHint: 'See what drives a grade',
    historyHint: 'Revisit logged decisions', oversightHint: 'Member activity and waiver oversight',
  },
  es: {
    title: 'Herramientas incluidas', basic: 'Herramientas gratis', admin: 'Acceso de administrador', grace: 'Período de gracia',
    inactive: 'Las herramientas de pago están inactivas.', unavailable: 'No se pudo verificar el acceso.', retry: 'Reintentar',
    players: 'Análisis de jugadores', trades: 'Análisis de intercambios', history: 'Historial de decisiones',
    oversight: 'Panel del comisionado', role: 'El panel del comisionado requiere una liga que administres.',
    explore: 'Buscar jugadores', evaluate: 'Evaluar intercambios', tools: 'Ver herramientas',
    playersHint: 'Valor de mercado e historial', tradesHint: 'Consulta el motivo de la nota',
    historyHint: 'Revisa tus decisiones', oversightHint: 'Actividad de miembros y gestión de reclamos',
  },
})

// Display only. The destinations still enforce their own entitlement and league checks.
export function HomeAccess({ runIds, children }: { runIds: string[]; children?: ReactNode }) {
  const m = useMessages(copy)
  const { snapshot, error, loading, refresh, canUse, isAdminBypassAccount } = useEntitlements()
  if (loading && !snapshot) return <>{children}</>
  if (!error && snapshot && (snapshot.status === 'expired' || snapshot.status === 'past_due')) {
    return <><div className="af-access-note">{m.inactive} <Link href="/core/tools">{m.tools} →</Link></div>{children}</>
  }
  const names = Array.isArray(snapshot?.plans) ? snapshot.plans.map(getDisplayPlanName) : undefined
  const free = snapshot?.status === 'none' && names?.length === 0 && !isAdminBypassAccount
  const active = snapshot?.status === 'active' || snapshot?.status === 'grace'
  if (error || !snapshot || (!free && (!active || !names?.length || names.some(n => !n)))) {
    return <>
      <div className="af-access-note">{m.unavailable} <button type="button" onClick={() => void refresh()}>{m.retry}</button></div>
      {children}
    </>
  }
  if (free) return <>
    <details className="af-access-basic">
      <summary>{m.basic}</summary>
      <Link href="/core/players">{m.explore}</Link>
      <Link href="/core/trades">{m.evaluate}</Link>
      <Link href="/core/tools">{m.tools}</Link>
    </details>
    {children}
  </>
  const oversight = canUse(CORE_DEPTH.commissioner_depth.featureId)
  const hub = runIds.length === 1 ? '/core/commissioner?league=' + encodeURIComponent(runIds[0]) : '/core/commissioner'
  const choices = [
    canUse(CORE_DEPTH.player_depth.featureId) && ['/core/players', m.players, m.playersHint],
    canUse(CORE_DEPTH.trade_depth.featureId) && ['/core/trades', m.trades, m.tradesHint],
    canUse(CORE_DEPTH.decision_history.featureId) && ['/core/decisions', m.history, m.historyHint],
    oversight && runIds.length > 0 && [hub, m.oversight, m.oversightHint],
  ].filter((item): item is string[] => !!item)
  if (!choices.length) return <>{children}</>
  return <>
    <nav className="af-home-access" aria-label={m.title} data-tier={isAdminBypassAccount ? 'admin' : snapshot.plans.includes('supreme') ? 'supreme' : oversight ? 'commissioner' : 'pro'}>
      <div className="af-access-heading">
        <strong>{isAdminBypassAccount ? m.admin : names?.join(' + ')}</strong>
        <span>{m.title}{snapshot.status === 'grace' ? ' · ' + m.grace : ''}</span>
      </div>
      <div className="af-access-links">
        {choices.map(([href, title, hint]) => <Link prefetch={false} key={href} href={href}>
          <CoreNavIcon size={22} navKey={href === hub ? 'commissioner' : href === '/core/players' ? 'players' : href === '/core/trades' ? 'trades' : 'decisions'} />
          <span><b>{title}</b><small>{hint}</small></span><span aria-hidden="true">↗</span>
        </Link>)}
      </div>
      {oversight && !runIds.length && <p>{m.role}</p>}
    </nav>
    {!oversight && children}
  </>
}
