'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { localWeekRange } from '@/lib/core-app/localWeekRange'
import { messagesFor } from '@/lib/i18n/messages'
import { coreWidgetsMessages } from '@/lib/core-app/messages/coreWidgets'
import { coreLocale } from '@/lib/core-app/messages/coreLocale'

/** Resolve after hydration so the server timezone cannot set the viewer's calendar. */
export function WeekDateRange() {
  const { language } = useOptionalLanguage()
  const m = messagesFor(coreWidgetsMessages, language)
  const [range, setRange] = useState<{ label: string; timezone: string } | null>(null)
  useEffect(() => {
    const update = () => {
      const { start, end } = localWeekRange(new Date())
      const format = new Intl.DateTimeFormat(coreLocale(language).intlLocale, { month: 'short', day: 'numeric', year: 'numeric' })
      setRange({ label: format.formatRange(start, end), timezone: format.resolvedOptions().timeZone })
    }
    update()
    const interval = window.setInterval(update, 60_000)
    return () => window.clearInterval(interval)
  }, [language])
  return <span title={range?.timezone}>{range?.label ?? m.weekRangeFallback}</span>
}
