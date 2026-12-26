/** /af-legacy counts a typed Sleeper username the same way /check does (2026-12-24). */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ record: vi.fn(), resolve: vi.fn() }))
vi.mock('@/lib/analytics/recordFunnelEvent', () => ({ recordFunnelEvent: mocks.record }))
vi.mock('@/lib/legacy-user-resolver', () => ({ resolveOrCreateLegacyUser: mocks.resolve }))
vi.mock('@/lib/telemetry/usage', () => ({ withApiUsage: () => (h: unknown) => h }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/analytics-server', () => ({ trackLegacyToolUsage: vi.fn() }))
vi.mock('@/lib/user-events', () => ({ logUserEvent: vi.fn() }))

import { POST } from '@/server/api-route-modules/legacy/guest-import/route'

const submit = (body: object, userAgent = 'Mozilla/5.0 (iPhone)') =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('https://allfantasy.test/api/legacy/guest-import', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', 'user-agent': userAgent },
    }),
  )

describe('POST /api/legacy/guest-import', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolve.mockRejectedValue(new Error('stop after the count'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('counts the entry before the lookup, without the name', async () => {
    await submit({ sleeper_username: 'guap' }).catch(() => null)
    expect(mocks.resolve).toHaveBeenCalled()
    expect(mocks.record).toHaveBeenCalledTimes(1)
    const event = mocks.record.mock.calls[0]![0]
    expect(event).toMatchObject({ event: 'acquisition.username_submitted', meta: { surface: 'af_legacy' } })
    expect(JSON.stringify(event)).not.toContain('guap')
  })

  it('does not count an empty form or a robot', async () => {
    await submit({ sleeper_username: '' }).catch(() => null)
    await submit({ sleeper_username: 'guap' }, 'Googlebot/2.1 (+http://www.google.com/bot.html)').catch(() => null)
    expect(mocks.record).not.toHaveBeenCalled()
  })
})
