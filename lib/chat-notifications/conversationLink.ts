/**
 * The link a DM or huddle alert opens, and the reader for it.
 *
 * 🛑 A CHAT ALERT USED TO OPEN `/messages?thread=…`: THE OLD INBOX PAGE, NOT THE CHAT (2026-12-23).
 * People chat in the drawer on /core. Tapping "new message" on a phone therefore threw away the
 * running app and loaded a different, heavier page from the network, and an installed app shows
 * nothing but its background colour while a page loads. Owner: "the app crashed. First a blue
 * screen, then I tried to close and reopen and the app wouldn't open".
 *
 * The link now names the chat itself: `/core?openChat=dms&thread=<id>`. A running app opens its
 * drawer on that conversation with no page load at all (`openNotificationHref`), and a closed one
 * starts on /core, its own start page, with the drawer opened by `CommsDeepLink`.
 *
 * A plain module with no imports: the server builds the link, the browser reads it.
 */

export type ChatDeepLinkTab = 'league' | 'chimmy' | 'huddle' | 'dms'

export type ChatDeepLink = {
  tab: ChatDeepLinkTab
  /** A DM or huddle to open. The drawer moves to the other tab itself if the kind was wrong. */
  threadId: string | null
  messageId: string | null
  leagueId: string | null
  /** Someone to open a DM with, by username: the "Message" button on a profile. Nothing is sent. */
  username: string | null
}

/** The query keys the link uses; removed from the address once the drawer has opened. */
export const CHAT_DEEP_LINK_KEYS = ['openChat', 'thread', 'message', 'chatLeague', 'with'] as const

/** Where every plain "Messages" button goes: the chat, open on your DMs. */
export const MESSAGES_HREF = '/core?openChat=dms'

const TABS: readonly ChatDeepLinkTab[] = ['league', 'chimmy', 'huddle', 'dms']

/** An id as the app writes them (cuid, uuid, `league:<id>`): never a path, a URL or markup. */
function cleanId(value: string | null): string | null {
  if (!value) return null
  const v = value.trim()
  return v.length > 0 && v.length <= 128 && /^[A-Za-z0-9_:.-]+$/.test(v) ? v : null
}

/** A username as people type it (sign-up allows letters, digits and `_`; imported ones allow more). */
function cleanUsername(value: string | null): string | null {
  const v = (value ?? '').trim().replace(/^@+/, '')
  return v.length > 0 && v.length <= 64 && !/[\s<>"'`\\/?#&]/.test(v) ? v : null
}

/** "Message @username": opens the DM with them, reusing the one you already have. */
export function startDmHref(username: string): string {
  const u = username.trim().replace(/^@+/, '')
  return u ? `${MESSAGES_HREF}&with=${encodeURIComponent(u)}` : MESSAGES_HREF
}

export function conversationHref(
  threadId: string,
  messageId?: string | null,
  kind: 'dm' | 'group' = 'dm',
): string {
  const base = `/core?openChat=${kind === 'group' ? 'huddle' : 'dms'}&thread=${encodeURIComponent(threadId)}`
  return messageId ? `${base}&message=${encodeURIComponent(messageId)}` : base
}

/** What a query string asks the chat drawer to open, or null when it asks for nothing. */
export function readChatDeepLink(search: string | URLSearchParams | null | undefined): ChatDeepLink | null {
  if (!search) return null
  let params: URLSearchParams
  try {
    params = typeof search === 'string' ? new URLSearchParams(search) : search
  } catch {
    return null
  }
  const raw = (params.get('openChat') ?? '').trim().toLowerCase()
  const tab = raw === 'dm' ? 'dms' : raw === 'af_huddle' || raw === 'huddles' ? 'huddle' : (raw as ChatDeepLinkTab)
  if (!TABS.includes(tab)) return null
  return {
    tab,
    threadId: cleanId(params.get('thread')),
    messageId: cleanId(params.get('message')),
    leagueId: cleanId(params.get('chatLeague')),
    username: tab === 'dms' ? cleanUsername(params.get('with')) : null,
  }
}

/**
 * An address in the old inbox (`/messages`), as the same place in the chat. Alerts saved or already
 * sitting on a phone still carry `/messages?thread=…`, and those have to open the chat as well.
 *
 * `?tab=ai` was the old inbox's Chimmy screen: it becomes the full-page Chimmy with its question and
 * league. Anything that is not the inbox is left alone.
 */
export function currentChatHref(href: string): string {
  const match = /^\/messages\/?(?:\?([^#]*))?(?:#.*)?$/.exec(href)
  if (!match) return href
  const params = new URLSearchParams(match[1] ?? '')
  const tab = params.get('tab')
  if (tab === 'ai') {
    params.delete('tab')
    const rest = params.toString()
    return rest ? `/chimmy/chat?${rest}` : '/chimmy/chat'
  }
  const threadId = cleanId(params.get('thread'))
  if (threadId) return conversationHref(threadId, cleanId(params.get('message')), tab === 'groups' ? 'group' : 'dm')
  const username = cleanUsername(params.get('start'))
  if (username) return startDmHref(username)
  return tab === 'groups' ? '/core?openChat=huddle' : MESSAGES_HREF
}

/**
 * The same, from a whole in-app address. Only `/core` carries a drawer link: `/league/<id>?openChat=`
 * is the league page's own parameter and is left to it.
 */
export function readChatDeepLinkFromHref(href: string | null | undefined): ChatDeepLink | null {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return null
  const q = href.indexOf('?')
  if (q < 0) return null
  const path = href.slice(0, q)
  if (path !== '/core' && !path.startsWith('/core/')) return null
  const hash = href.indexOf('#', q)
  return readChatDeepLink(href.slice(q + 1, hash < 0 ? undefined : hash))
}

/** `search` without the drawer's keys, as `?a=b` or ''. */
export function stripChatDeepLink(search: string): string {
  const params = new URLSearchParams(search)
  for (const key of CHAT_DEEP_LINK_KEYS) params.delete(key)
  const rest = params.toString()
  return rest ? `?${rest}` : ''
}
