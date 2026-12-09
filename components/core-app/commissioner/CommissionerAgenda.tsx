'use client'

import { useEffect, useState } from 'react'
import type { CalendarEvent } from '@/lib/core-app/commissioner/calendar'
import { commissionerToolsMessages } from '@/lib/core-app/messages/commissionerTools'
import { getIntlLocale } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'

export function CommissionerAgenda({ events, language }: { events: CalendarEvent[]; language: string }) {
  const m = messagesFor(commissionerToolsMessages, language)
  const [local, setLocal] = useState(false)
  useEffect(() => setLocal(true), [])
  const [next, ...upcoming] = events
  function when(event: CalendarEvent) {
    if (!event.at || event.allDay || !local) return event.whenLabel
    return new Date(event.at).toLocaleString(getIntlLocale(language), {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })
  }
  return <section className="af-ch-agenda" aria-label={m.calendarDeadlines}>
    <h2>{m.calendarNextDeadline}</h2>
    {next ? <>
      <div className="af-ch-agenda-next">
        <strong>{next.title}</strong>
        {next.at && !next.allDay ? <time dateTime={next.at}>{when(next)}</time> : <span>{when(next)}</span>}
      </div>
      {upcoming.length > 0 && <details>
        <summary>{m.calendarUpcomingDeadlines}</summary>
        <ol>{upcoming.map((event) => <li key={event.id}>
          <strong>{event.title}</strong>
          {event.at && !event.allDay ? <time dateTime={event.at}>{when(event)}</time> : <span>{when(event)}</span>}
        </li>)}</ol>
      </details>}
    </> : <p>{m.calendarNoUpcomingDeadlines}</p>}
  </section>
}
