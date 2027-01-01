import type { CommissionerHubData } from '@/lib/core-app/commissionerHub'
import type { TaskCard } from './tasks'
import type { CalendarEvent } from './calendar'
import type { HubChart } from './charts'
import type { CommissionerFormatCard } from './formatCards'

export function commissionerAgendaData(data: CommissionerHubData): CalendarEvent[] {
  return data.calendar.events.filter((event) =>
    (event.status === 'soon' || event.status === 'upcoming') && Boolean(event.at || event.week != null),
  ).slice(0, 4)
}

export type CommissionerSnapshotData = {
  latestDay: string
  decision: TaskCard | null
  roto: boolean
  native: boolean
  format?: string
  balance?: HubChart | null
  formatCards?: CommissionerFormatCard[]
}

export function commissionerSnapshotData(data: CommissionerHubData, now: Date): CommissionerSnapshotData {
  const decision = [...data.tasks.cards, ...data.tasks.overflow].find(({ id, comparison }) => id.startsWith('review:trade-flag:') && comparison) ?? null
  return { latestDay: now.toISOString().slice(0, 10), decision, roto: Boolean(data.roto), native: data.league.native, format: data.visualFormat, balance: data.charts.balance, formatCards: data.formatCards.slice(0, 3) }
}
