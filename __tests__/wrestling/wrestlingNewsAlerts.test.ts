import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'

const h = vi.hoisted(() => ({
  audience: vi.fn(),
  count: vi.fn(),
  claim: vi.fn(),
  remove: vi.fn(),
  dispatch: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: h.audience, sportsDataCache: { count: h.count, create: h.claim, delete: h.remove } },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))

import {
  MAX_WRESTLING_PUSHES_PER_DAY,
  dispatchWrestlingNewsAlerts,
  shouldPushWrestlingStory,
} from '@/lib/wrestling/wrestlingNewsAlerts'

const NOW = new Date('2026-12-21T20:00:00Z')
const article = (title: string, url = 'https://www.espn.com/wwe/story/_/id/1') => ({
  title,
  description: null,
  url,
  source: 'ESPN',
  publishedAt: '2026-12-21T19:30:00Z',
})

beforeEach(() => {
  vi.resetAllMocks()
  h.audience.mockResolvedValue([{ userId: 'fan-1' }, { userId: 'fan-2' }])
  h.count.mockResolvedValue(0)
  h.claim.mockResolvedValue({})
  h.remove.mockResolvedValue({})
  h.dispatch.mockResolvedValue({ requested: 2, delivered: 2, suppressed: 0, failed: 0 })
})

describe('wrestling news dispatch', () => {
  it('plain news: bell and phone, never email or text, only to people who switched it on', async () => {
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('WWE announces WrestleMania 43 host city')], now: NOW })
    expect(r).toMatchObject({ sent: 1, pushed: 1, bellOnly: 0, audience: 2 })
    const call = h.dispatch.mock.calls[0][0]
    expect(call.userIds).toEqual(['fan-1', 'fan-2'])
    expect(call.category).toBe('wrestling')
    expect(call.skipChannels).toEqual({ email: true, sms: true })
  })

  it('a result headline never reaches a phone: bell only', async () => {
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('Cody Rhodes retains at WWE Survivor Series')], now: NOW })
    expect(r).toMatchObject({ sent: 1, pushed: 0, bellOnly: 1 })
    expect(h.dispatch.mock.calls[0][0].skipChannels).toEqual({ email: true, sms: true, push: true })
  })

  it('nobody switched it on: nothing claimed, nothing sent', async () => {
    h.audience.mockResolvedValue([])
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('WWE announces tour')], now: NOW })
    expect(r.sent).toBe(0)
    expect(h.claim).not.toHaveBeenCalled()
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('a story another run already sent is skipped', async () => {
    h.claim.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }))
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('WWE announces tour')], now: NOW })
    expect(r).toMatchObject({ sent: 0, alreadySent: 1 })
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('a failed send releases the claim so the next hour retries', async () => {
    h.dispatch.mockResolvedValue({ requested: 2, delivered: 1, suppressed: 0, failed: 1 })
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('WWE announces tour')], now: NOW })
    expect(r.sent).toBe(0)
    expect(h.remove).toHaveBeenCalledTimes(1)
  })

  it('past the daily push cap a story still reaches the bell', async () => {
    h.count.mockResolvedValue(MAX_WRESTLING_PUSHES_PER_DAY)
    const r = await dispatchWrestlingNewsAlerts({ articles: [article('AEW signs new TV deal')], now: NOW })
    expect(r).toMatchObject({ sent: 1, pushed: 0, bellOnly: 1 })
  })

  it('the cap counts pushes made earlier in the same run', async () => {
    h.count.mockResolvedValue(MAX_WRESTLING_PUSHES_PER_DAY - 1)
    const r = await dispatchWrestlingNewsAlerts({
      articles: [article('AEW signs new TV deal'), article('WWE announces tour', 'https://www.si.com/wrestling/2')],
      now: NOW,
    })
    expect(r).toMatchObject({ sent: 2, pushed: 1, bellOnly: 1 })
  })

  it('shouldPushWrestlingStory: never a spoiler, and only under the cap', () => {
    expect(shouldPushWrestlingStory({ spoiler: true }, 0)).toBe(false)
    expect(shouldPushWrestlingStory({ spoiler: false }, 0)).toBe(true)
    expect(shouldPushWrestlingStory({ spoiler: false }, MAX_WRESTLING_PUSHES_PER_DAY)).toBe(false)
  })
})
