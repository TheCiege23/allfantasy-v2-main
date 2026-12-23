'use client'

import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

import { readChatDeepLink, stripChatDeepLink } from '@/lib/chat-notifications/conversationLink'
import { COMMS_OPEN_EVENT, openDetailFor, type CommsOpenDetail } from './commsEvents'

/**
 * The last address acted on, so two docks mounted across a screen change open the drawer once.
 *
 * ⚠ FOR A MOMENT, NOT FOR GOOD. This is a plain string in the module, so it outlives the page: with
 * no time limit, "Messages" on /settings opened the chat the first time and never again, because
 * the second tap carries the same address.
 */
const SAME_ARRIVAL_MS = 1500
let lastHandled: { key: string; at: number } | null = null

/**
 * Opens the chat drawer when the address asks for it: `/core?openChat=dms&thread=<id>`.
 *
 * This is the COLD half of a tapped message alert (lib/chat-notifications/conversationLink.ts):
 * the app was closed, so the alert starts it on /core with the conversation named in the address.
 * "Messages" and "Message @someone" on a page with no chat drawer arrive here too. A page that
 * already has the drawer never does: `openNotificationHref` and `openChatLinksInPlace` open it
 * without touching the address at all.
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
    if (lastHandled?.key !== key || Date.now() - lastHandled.at > SAME_ARRIVAL_MS) {
      lastHandled = { key, at: Date.now() }
      window.dispatchEvent(new CustomEvent<CommsOpenDetail>(COMMS_OPEN_EVENT, { detail: openDetailFor(link) }))
    }
    try {
      window.history.replaceState(window.history.state, '', `${pathname}${stripChatDeepLink(search)}${window.location.hash}`)
    } catch {
      // An address that cannot be rewritten still opened the chat; a reload reopens it, nothing worse.
    }
  }, [pathname, search])

  return null
}
