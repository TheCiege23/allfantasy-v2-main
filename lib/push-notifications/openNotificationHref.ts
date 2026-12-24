import { currentChatHref, readChatDeepLinkFromHref } from '@/lib/chat-notifications/conversationLink'
import { COMMS_DOCK_ATTR, COMMS_OPEN_EVENT, openDetailFor, type CommsOpenDetail } from '@/components/core-app/comms/commsEvents'

/**
 * Open the screen a tapped alert points at, from inside the running app.
 *
 * A chat alert (`/core?openChat=dms&thread=…`) on a page that already has the chat drawer opens
 * the drawer on that conversation and goes nowhere: no route change, no page load, the screen
 * behind it stays as it was. Anything else is handed to the router.
 *
 * An alert sent before 2026-12-23 still names the old inbox (`/messages?thread=…`); it opens the
 * same conversation in the chat.
 *
 * Returns false for a link that is not an in-app path, so the caller can refuse it.
 */
export function openNotificationHref(target: unknown, push: (href: string) => void): boolean {
  if (typeof target !== 'string') return false
  const href = currentChatHref(target)
  if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/\\')) return false

  const chat = readChatDeepLinkFromHref(href)
  if (chat && typeof document !== 'undefined' && document.documentElement.hasAttribute(COMMS_DOCK_ATTR)) {
    window.dispatchEvent(new CustomEvent<CommsOpenDetail>(COMMS_OPEN_EVENT, { detail: openDetailFor(chat) }))
    return true
  }
  push(href)
  return true
}
