'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

import { openNotificationHref } from '@/lib/push-notifications/openNotificationHref'

/**
 * Mounted once in the ROOT layout, renders nothing: the page's half of a tapped web push.
 *
 * The service worker (public/sw.js, `openNotificationTarget`) brings the open app forward and
 * posts `AF_NOTIFICATION_NAVIGATE` with the alert's link. This opens it in place (the chat drawer
 * for a chat alert, the router for anything else) and answers on the port it was handed. Until
 * 2026-12-23 the worker reloaded the whole app onto the link instead, and an installed app showed
 * only its background colour until that load finished (the owner's "blue screen").
 *
 * 🛑 ANSWER ONLY AFTER ACTING. With no answer inside a second the worker falls back to loading the
 * link itself, so "yes" must mean the link is being opened, and a link this refuses must say no.
 */
export function NotificationTapRouter() {
  const router = useRouter()

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null
      if (!data || data.type !== 'AF_NOTIFICATION_NAVIGATE') return
      let ok = false
      try {
        ok = openNotificationHref(data.url, (href) => router.push(href))
      } catch {
        ok = false
      }
      try {
        event.ports?.[0]?.postMessage({ ok })
      } catch {
        // The worker stopped waiting; it has already loaded the link itself.
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [router])

  return null
}
