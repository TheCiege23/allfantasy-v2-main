import { currentChatHref, readChatDeepLinkFromHref, stripChatDeepLink } from '@/lib/chat-notifications/conversationLink'
import { COMMS_OPEN_EVENT, openDetailFor, type CommsOpenDetail } from './commsEvents'

/**
 * While a chat drawer is on the page, a tap on any link TO the chat opens it right there instead of
 * leaving the page (owner, 2026-12-23: the Messages buttons opened the old inbox).
 *
 * One listener rather than a special link component, because the links are everywhere: the top bar,
 * the phone menu, a profile's Message button, the search results, a saved alert in the bell. Each
 * stays an ordinary link with a real address, so it still works with no drawer on the page, in a
 * new tab and before the page's script has loaded.
 *
 * It listens on `window` in the capture phase so it answers before Next's own link handler, which
 * then sees the tap is handled and does not navigate. The link's other click handlers still run
 * (the phone menu closing itself). Two drawers can be mounted at once across a screen change; the
 * second sees the tap already handled and leaves it.
 */
export function openChatLinksInPlace(): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return
    // A new tab or window was asked for: that needs the address, not this page's drawer.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!anchor || anchor.hasAttribute('download')) return
    const target = anchor.getAttribute('target')
    if (target && target !== '_self') return

    const href = currentChatHref(anchor.getAttribute('href') ?? '')
    const link = readChatDeepLinkFromHref(href)
    if (!link) return
    // A link that also goes somewhere (`/core/trades?openChat=…`, `/core?league=…`) still goes there.
    const [path, search = ''] = href.split('#')[0]!.split('?')
    if (path !== '/core' || stripChatDeepLink(search) !== '') return

    event.preventDefault()
    window.dispatchEvent(new CustomEvent<CommsOpenDetail>(COMMS_OPEN_EVENT, { detail: openDetailFor(link) }))
  }
  window.addEventListener('click', onClick, true)
  return () => window.removeEventListener('click', onClick, true)
}
