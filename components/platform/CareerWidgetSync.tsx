'use client'

import { useEffect } from 'react'
import { afterPageLoad } from '@/lib/core-app/afterPageLoad'
import { isInIosAppClient } from '@/lib/platform/iosApp'
import { refreshCareerWidget } from '@/lib/platform/careerWidgetBridge'

/** At most one server read per this long, however often the app is switched to and from. */
export const WIDGET_REFRESH_GAP_MS = 10 * 60 * 1000

/**
 * Keeps the iOS "Your career" widget current: refreshes it when the app opens and each time it comes
 * back to the foreground, from any screen. Before this the widget only moved when someone opened the
 * Career tab, so it sat on day-old figures for anyone who used the app without going there.
 *
 * On open it waits for the page: the widget is on the phone's home screen, not in front of the reader, and its read
 * took 1-3 s on the server while that was still rendering the page (2026-12-25).
 *
 * Renders nothing, and does nothing outside the iOS app. The widget itself never fetches; a widget
 * refresh while the app is closed needs native code and a new build.
 */
export function CareerWidgetSync() {
  useEffect(() => {
    if (!isInIosAppClient()) return
    let lastRun = 0
    let running = false

    const run = () => {
      if (document.visibilityState !== 'visible' || running) return
      const now = Date.now()
      if (lastRun && now - lastRun < WIDGET_REFRESH_GAP_MS) return
      lastRun = now
      running = true
      void refreshCareerWidget().finally(() => {
        running = false
      })
    }

    const cancel = afterPageLoad(run)
    document.addEventListener('visibilitychange', run)
    return () => {
      cancel()
      document.removeEventListener('visibilitychange', run)
    }
  }, [])

  return null
}
