// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MESSAGES_HREF,
  conversationHref,
  currentChatHref,
  readChatDeepLink,
  readChatDeepLinkFromHref,
  startDmHref,
  stripChatDeepLink,
} from '@/lib/chat-notifications/conversationLink'
import { openNotificationHref } from '@/lib/push-notifications/openNotificationHref'
import { COMMS_DOCK_ATTR, COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { isAllowedDeepLink } from '@/lib/routing/DeepLinkHandler'

/*
 * A "new message" alert used to link to /messages?thread=…, a separate inbox page, and a tap
 * reloaded the whole app onto it (owner, 2026-12-23: a blue screen, then the app would not open).
 * The link now names the app's home and the conversation; the app opens its chat drawer on it.
 */

describe('the link an alert carries', () => {
  it('opens the home screen with the conversation named, never the old inbox page', () => {
    expect(conversationHref('thread-1', 'msg-1')).toBe('/core?openChat=dms&thread=thread-1&message=msg-1')
    expect(conversationHref('thread-1', null, 'group')).toBe('/core?openChat=huddle&thread=thread-1')
    expect(conversationHref('thread-1', 'msg-1')).not.toContain('/messages')
  })

  it('is a link the app allows itself to open', () => {
    expect(isAllowedDeepLink(conversationHref('thread-1', 'msg-1'))).toBe(true)
  })

  it('reads back what it wrote', () => {
    expect(readChatDeepLinkFromHref(conversationHref('t-9', 'm-2', 'group'))).toEqual({
      tab: 'huddle',
      threadId: 't-9',
      messageId: 'm-2',
      leagueId: null,
      username: null,
    })
  })
})

describe('reading a link', () => {
  it('needs a tab it knows', () => {
    expect(readChatDeepLink('thread=t1')).toBeNull()
    expect(readChatDeepLink('openChat=settings&thread=t1')).toBeNull()
    expect(readChatDeepLink('openChat=dm&thread=t1')?.tab).toBe('dms')
    expect(readChatDeepLink('openChat=league&chatLeague=lg-1')).toEqual({ tab: 'league', threadId: null, messageId: null, leagueId: 'lg-1', username: null })
  })

  it('drops an id that is not an id, and still opens the tab', () => {
    expect(readChatDeepLink('openChat=dms&thread=%3Cscript%3E')).toEqual({ tab: 'dms', threadId: null, messageId: null, leagueId: null, username: null })
    expect(readChatDeepLink(`openChat=dms&thread=${'a'.repeat(200)}`)?.threadId).toBeNull()
  })

  it('only reads links to the home screen, and only in-app ones', () => {
    expect(readChatDeepLinkFromHref('/league/lg-1?openChat=dms&thread=t1')).toBeNull()
    expect(readChatDeepLinkFromHref('//evil.example/core?openChat=dms&thread=t1')).toBeNull()
    expect(readChatDeepLinkFromHref('https://allfantasy.ai/core?openChat=dms&thread=t1')).toBeNull()
    expect(readChatDeepLinkFromHref('/core')).toBeNull()
    expect(readChatDeepLinkFromHref('/core?openChat=dms&thread=t1#x')?.threadId).toBe('t1')
  })

  it('takes its own keys out of the address and leaves the rest', () => {
    expect(stripChatDeepLink('openChat=dms&thread=t1&message=m1')).toBe('')
    expect(stripChatDeepLink('?tab=team&openChat=dms&thread=t1&league=lg-1')).toBe('?tab=team&league=lg-1')
  })
})

describe('"Message @someone" and the plain Messages button', () => {
  it('name the chat, and the person', () => {
    expect(MESSAGES_HREF).toBe('/core?openChat=dms')
    expect(startDmHref(' @alex_77 ')).toBe('/core?openChat=dms&with=alex_77')
    expect(startDmHref('  ')).toBe(MESSAGES_HREF)
    expect(readChatDeepLinkFromHref(startDmHref('alex_77'))).toMatchObject({ tab: 'dms', username: 'alex_77', threadId: null })
    expect(isAllowedDeepLink(startDmHref('alex_77'))).toBe(true)
  })

  it('drops a name that is not one, and only means anything for DMs', () => {
    expect(readChatDeepLink('openChat=dms&with=%3Cimg%20src%3Dx%3E')?.username).toBeNull()
    expect(readChatDeepLink(`openChat=dms&with=${'a'.repeat(65)}`)?.username).toBeNull()
    expect(readChatDeepLink('openChat=huddle&with=alex')?.username).toBeNull()
  })

  it('leaves the address with the rest of the chat keys', () => {
    expect(stripChatDeepLink('openChat=dms&with=alex')).toBe('')
  })
})

describe('an address in the old inbox', () => {
  it('becomes the same place in the chat', () => {
    expect(currentChatHref('/messages')).toBe('/core?openChat=dms')
    expect(currentChatHref('/messages?tab=groups')).toBe('/core?openChat=huddle')
    expect(currentChatHref('/messages?thread=t2&message=m2')).toBe('/core?openChat=dms&thread=t2&message=m2')
    expect(currentChatHref('/messages?tab=groups&thread=g1')).toBe('/core?openChat=huddle&thread=g1')
    expect(currentChatHref('/messages?start=alex')).toBe('/core?openChat=dms&with=alex')
  })

  it('turns its Chimmy screen into the full-page Chimmy, question and league included', () => {
    expect(currentChatHref('/messages?tab=ai')).toBe('/chimmy/chat')
    expect(currentChatHref('/messages?tab=ai&prompt=Start+him%3F&leagueId=l1')).toBe('/chimmy/chat?prompt=Start+him%3F&leagueId=l1')
  })

  it('leaves everything that is not the inbox alone', () => {
    for (const same of ['/messages-archive', '/chimmy/chat?prompt=hi', '/core?openChat=dms', '/league/l1?tab=trades', 'https://evil.example/messages', '']) {
      expect(currentChatHref(same)).toBe(same)
    }
  })
})

describe('opening a tapped alert in a running app', () => {
  afterEach(() => document.documentElement.removeAttribute(COMMS_DOCK_ATTR))

  function listen() {
    const seen: unknown[] = []
    const on = (e: Event) => seen.push((e as CustomEvent).detail)
    window.addEventListener(COMMS_OPEN_EVENT, on)
    return { seen, stop: () => window.removeEventListener(COMMS_OPEN_EVENT, on) }
  }

  it('opens the chat drawer on the conversation, without changing the page', () => {
    document.documentElement.setAttribute(COMMS_DOCK_ATTR, '')
    const push = vi.fn()
    const { seen, stop } = listen()
    expect(openNotificationHref('/core?openChat=dms&thread=t1&message=m1', push)).toBe(true)
    stop()
    expect(seen).toEqual([{ tab: 'dms', threadId: 't1' }])
    expect(push).not.toHaveBeenCalled()
  })

  it('opens an alert sent before the change, which still names the old inbox', () => {
    document.documentElement.setAttribute(COMMS_DOCK_ATTR, '')
    const push = vi.fn()
    const { seen, stop } = listen()
    expect(openNotificationHref('/messages?thread=t2&message=m2', push)).toBe(true)
    stop()
    expect(seen).toEqual([{ tab: 'dms', threadId: 't2' }])
    expect(push).not.toHaveBeenCalled()
  })

  it('goes to the link when this screen has no chat drawer to open', () => {
    const push = vi.fn()
    const { seen, stop } = listen()
    expect(openNotificationHref('/core?openChat=dms&thread=t1', push)).toBe(true)
    stop()
    expect(seen).toEqual([])
    expect(push).toHaveBeenCalledWith('/core?openChat=dms&thread=t1')
  })

  it('goes to any other in-app link as before', () => {
    document.documentElement.setAttribute(COMMS_DOCK_ATTR, '')
    const push = vi.fn()
    expect(openNotificationHref('/league/lg-1?tab=trades', push)).toBe(true)
    expect(push).toHaveBeenCalledWith('/league/lg-1?tab=trades')
  })

  it('refuses a link that leaves the app, and says so', () => {
    const push = vi.fn()
    for (const bad of ['https://evil.example/core', '//evil.example', '/\\evil.example', '', null, 42]) {
      expect(openNotificationHref(bad, push)).toBe(false)
    }
    expect(push).not.toHaveBeenCalled()
  })
})
