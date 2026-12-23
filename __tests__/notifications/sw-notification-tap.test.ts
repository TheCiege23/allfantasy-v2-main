import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

/*
 * What a tap on a push does, in the real service worker file.
 *
 * Owner, 2026-12-23: tapping a message alert showed "a blue screen", then the app would not open.
 * The worker used to reload the open app onto the alert's link (`client.navigate`). It now brings
 * the app forward and asks the PAGE to show the link, and only loads it itself when nothing answers.
 */

type Client = {
  url: string
  focused?: boolean
  visibilityState?: string
  focus: () => Promise<Client>
  navigate: (url: string) => Promise<Client | null>
  postMessage: (message: unknown, transfer: Array<{ postMessage: (m: unknown) => void }>) => void
}

function worker(windows: Client[]) {
  const handlers: Record<string, (event: unknown) => void> = {}
  const opened: string[] = []
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: {
      addEventListener: (name: string, fn: (event: unknown) => void) => { handlers[name] = fn },
      registration: { showNotification: () => Promise.resolve() },
      location: { origin: 'https://allfantasy.ai' },
    },
    clients: { matchAll: async () => windows, openWindow: async (u: string) => { opened.push(u) } },
    URL, Date, console, setTimeout, MessageChannel,
  })
  const tap = async (data: Record<string, unknown> | undefined, action = '') => {
    let done: Promise<unknown> = Promise.resolve()
    handlers.notificationclick!({ action, notification: { close: () => {}, data }, waitUntil: (p: Promise<unknown>) => { done = p } })
    await done
  }
  return { tap, opened, handlers }
}

/** An open app window. `answer` is what its page says when asked to show a link (`null`: says nothing). */
function appWindow(answer: boolean | null, over: Partial<Client> = {}) {
  const log = { focused: 0, navigated: [] as string[], asked: [] as unknown[] }
  const client: Client = {
    url: 'https://allfantasy.ai/core',
    focused: false,
    visibilityState: 'visible',
    focus: async () => { log.focused += 1; return client },
    navigate: async (url) => { log.navigated.push(url); return client },
    postMessage: (message, transfer) => {
      log.asked.push(message)
      if (answer !== null) transfer[0]!.postMessage({ ok: answer })
    },
    ...over,
  }
  return { client, log }
}

const LINK = '/core?openChat=dms&thread=t1&message=m1'

describe('tapping an alert', () => {
  it('asks the open app to show the link, and does not reload it', async () => {
    const { client, log } = appWindow(true)
    const w = worker([client])
    await w.tap({ url: LINK, type: 'direct_message' })
    expect(log.focused).toBe(1)
    expect(log.asked).toEqual([{ type: 'AF_NOTIFICATION_NAVIGATE', url: LINK }])
    expect(log.navigated).toEqual([])
    expect(w.opened).toEqual([])
  })

  it('sends the page a path, even when the alert carried a full address', async () => {
    const { client, log } = appWindow(true)
    await worker([client]).tap({ url: `https://allfantasy.ai${LINK}` })
    expect(log.asked).toEqual([{ type: 'AF_NOTIFICATION_NAVIGATE', url: LINK }])
  })

  it('loads the link itself when the page refuses it', async () => {
    const { client, log } = appWindow(false)
    const w = worker([client])
    await w.tap({ url: LINK })
    expect(log.navigated).toEqual([LINK])
    expect(w.opened).toEqual([])
  })

  it('loads the link itself when the page never answers (an old page, or one still starting)', async () => {
    const { client, log } = appWindow(null)
    const w = worker([client])
    await w.tap({ url: LINK })
    expect(log.asked).toHaveLength(1)
    expect(log.navigated).toEqual([LINK])
  })

  it('opens the app when it is not running', async () => {
    const w = worker([])
    await w.tap({ url: LINK })
    expect(w.opened).toEqual([LINK])
  })

  it('picks the window the person is looking at', async () => {
    const hidden = appWindow(true, { visibilityState: 'hidden' })
    const front = appWindow(true, { focused: true })
    await worker([hidden.client, front.client]).tap({ url: LINK })
    expect(front.log.asked).toHaveLength(1)
    expect(hidden.log.asked).toHaveLength(0)
  })

  it('never hands the link to a window of another site', async () => {
    const other = appWindow(true, { url: 'https://example.com/' })
    const w = worker([other.client])
    await w.tap({ url: LINK })
    expect(other.log.asked).toEqual([])
    expect(other.log.navigated).toEqual([])
    expect(w.opened).toEqual([LINK])
  })

  it('still opens the link when the window cannot be brought forward', async () => {
    const { client, log } = appWindow(true, { focus: async () => { throw new Error('not allowed') } })
    await worker([client]).tap({ url: LINK })
    expect(log.asked).toHaveLength(1)
  })

  it('falls back to opening the app when the window closed underneath it', async () => {
    const { client } = appWindow(null, { navigate: async () => { throw new Error('gone') } })
    const w = worker([client])
    await w.tap({ url: LINK })
    expect(w.opened).toEqual([LINK])
  })

  it('opens the home screen for an alert with no link, and nothing on Dismiss', async () => {
    const w = worker([])
    await w.tap(undefined)
    await w.tap({ url: LINK }, 'dismiss')
    expect(w.opened).toEqual(['/core'])
  })

  it('does not throw when an alert is swiped away without data', () => {
    const w = worker([])
    expect(() => w.handlers.notificationclose!({ notification: {} })).not.toThrow()
  })
})
