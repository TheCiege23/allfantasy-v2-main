'use client'

import { useEffect, useState } from 'react'
import type { CalendarEvent } from '@/lib/core-app/commissioner/calendar'
import { getAppIntlLocale } from '@/lib/i18n/appLocale'

export function CommissionerAgenda({ events }: { events: CalendarEvent[] }) {
  const [local, setLocal] = useState(false)
  useEffect(() => setLocal(true), [])
  const [next, ...upcoming] = events
  function when(event: CalendarEvent) {
    if (!event.at || event.allDay || !local) return event.whenLabel
    return new Date(event.at).toLocaleString(getAppIntlLocale(), {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })
  }
  return <section className="af-ch-agenda" aria-label="League deadlines">
    <h2>Next deadline</h2>
    {next ? <>
      <div className="af-ch-agenda-next">
        <strong>{next.title}</strong>
        {next.at && !next.allDay ? <time dateTime={next.at}>{when(next)}</time> : <span>{when(next)}</span>}
      </div>
      {upcoming.length > 0 && <details>
        <summary>Upcoming deadlines</summary>
        <ol>{upcoming.map((event) => <li key={event.id}>
          <strong>{event.title}</strong>
          {event.at && !event.allDay ? <time dateTime={event.at}>{when(event)}</time> : <span>{when(event)}</span>}
        </li>)}</ol>
      </details>}
    </> : <p>No upcoming deadlines are on file.</p>}
  </section>
}
