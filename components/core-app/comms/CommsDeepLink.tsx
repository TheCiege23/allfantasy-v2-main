'use client'

import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

import { readChatDeepLink, stripChatDeepLink } from '@/lib/chat-notifications/conversationLink'
import { COMMS_OPEN_EVENT, type CommsOpenDetail } from './commsEvents'

/** The last address acted on, so two docks mounted across a screen change open the drawer once. */
let lastHandled: string | null = null

/**
 * Opens the chat drawer when the address asks for it: `/core?openChat=dms&thread=<id>`.
 *
 * This is the COLD half of a tapped message alert (lib/chat-notifications/conversationLink.ts):
 * the app was closed, so the alert starts it on /core with the conversation named in the address.
 * A running app never gets here; `openNotificationHref` opens the drawer without touching the
 * address at all.
 *
 * The keys are removed from the address once acted on, so a reload, a share of the link or the
 * back button does not reopen a conversation the reader has since closed.
 *
 * Renders nothing. It reads the address with `useSearchParams`, so `CommsDock` mounts it inside a
 * Suspense boundary: without one a statically built page that holds a dock would fail to build.
 */
export function CommsDeepLink() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const search = searchParams?.toString() ?? ''

  useEffect(() => {
    if (!pathname || (pathname !== '/core' && !pathname.startsWith('/core/'))) return
    const link = readChatDeepLink(search)
    if (!link) return
    const key = `${pathname}?${search}`
    if (lastHandled !== key) {
      lastHandled = key
      window.dispatchEvent(
        new CustomEvent<CommsOpenDetail>(COMMS_OPEN_EVENT, {
          detail: {
            tab: link.tab,
            ...(link.threadId ? { threadId: link.threadId } : {}),
            ...(link.leagueId ? { leagueId: link.leagueId } : {}),
          },
        }),
      )
    }
    try {
      window.history.replaceState(window.history.state, '', `${pathname}${stripChatDeepLink(search)}${window.location.hash}`)
    } catch {
      // An address that cannot be rewritten still opened the chat; a reload reopens it, nothing worse.
    }
  }, [pathname, search])

  return null
}
