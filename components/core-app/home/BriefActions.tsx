'use client'

import { createContext, useContext, type ReactNode } from 'react'
import Link from 'next/link'
import { useMessages } from '@/components/i18n/useMessages'
import { homeGlanceMessages } from '@/lib/core-app/messages/homeGlance'
import type { HomeGlance } from '@/lib/core-app/homeGlance'
import { activityHref } from '@/lib/core-app/homeActivity'
import { comparePriorities, rowPriorities, type Priority } from '@/lib/core-app/managerPriorities'
import { useViewerZone } from '../useViewerZone'

export const BriefContext = createContext<{ glance: HomeGlance; now: number } | null>(null)

export function activityReason(p: Priority, m: typeof homeGlanceMessages.en, gap: boolean, timeZone: string) {
  const time = p.at == null ? null : new Intl.DateTimeFormat(m.clockLocale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short',
  }).format(p.at)
  if (p.kind === 'trade') return m.offers(p.impact) + '. ' + (time ? m.expires(time) : m.expiryUnknown)
  return (gap ? m.waiverImpact : m.claims(p.impact) + '.') + ' ' + (time ? m.run(time) : m.runUnknown)
}

/** Reuse the exact Home snapshot, including clocks and hidden-section choices.
 * Keep the independent injury suggestion and use recent trades only as fallback. */
export function BriefActions({ showTrades, showWaivers, recent }: {
  showTrades: boolean; showWaivers: boolean; recent: ReactNode
}) {
  const context = useContext(BriefContext)
  const m = useMessages(homeGlanceMessages)
  const zone = useViewerZone()
  if (!context) return recent
  const candidates = context.glance.needs.flatMap(group => [group.league, ...group.islands])
    .flatMap(row => rowPriorities(row, context.now).map(priority => ({ row, priority })))
    .sort((a, b) => comparePriorities(a.priority, b.priority))
  const trade = showTrades && candidates.find(c => c.priority.kind === 'trade')
  const waiver = showWaivers && candidates.find(c => c.priority.kind === 'waiver')
  return <>
    {candidates.filter(c => c === trade || c === waiver).map(({ row, priority }) => (
      <Link key={priority.kind} className="af-brief-note" href={activityHref(priority.kind === 'trade' ? 'trade' : 'waiver', row.id)}>
        <b>{row.name}</b>
        <span>{activityReason(priority, m, row.reasons.some(r => r.kind === 'waiver'), zone)} →</span>
      </Link>
    ))}
    {!trade && recent}
  </>
}
