// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = { unread: 0 }
  return {
    state,
    router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {} },
    // Counts like the database: every unread alert, or as many as the limit allows.
    count: vi.fn(async (args: { take?: number }) => Math.min(state.unread, args.take ?? Infinity)),
  }
})

vi.mock('next/navigation', () => ({
  usePathname: () => '/core',
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))
vi.mock('@/lib/prisma', () => ({ prisma: { platformNotification: { count: h.count } } }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import { UNREAD_BADGE_LIMIT, countUnreadForBadge } from '@/lib/core-app/unreadBadgeCount'

beforeEach(() => {
  h.count.mockClear()
})
afterEach(() => cleanup())

describe('the unread count behind the shell badges', () => {
  it.each([
    [0, 0],
    [7, 7],
    [99, 99],
    [100, UNREAD_BADGE_LIMIT],
    [17_166, UNREAD_BADGE_LIMIT],
  ])('with %i unread it answers %i', async (unread, expected) => {
    h.state.unread = unread
    await expect(countUnreadForBadge('u1')).resolves.toBe(expected)
  })

  /*
   * ⚠ `take` ALONE IS SLOWER THAN NO LIMIT. Prisma then sends `ORDER BY id`, which the
   * (userId, readAt) index cannot serve, so every unread row is read and sorted before the limit
   * applies. Nothing else would notice this line going missing: the answer stays right.
   */
  it('orders by readAt, so the (userId, readAt) index can stop at the limit', async () => {
    await countUnreadForBadge('u1')
    expect(h.count).toHaveBeenCalledExactlyOnceWith({
      where: { userId: 'u1', readAt: null },
      orderBy: { readAt: 'asc' },
      take: UNREAD_BADGE_LIMIT,
    })
  })
})

describe('what the shell shows and says for it', () => {
  const shell = (notificationCount: number, extra: Record<string, unknown> = {}) =>
    render(
      <AfCoreShell
        active="home"
        leagues={[{ id: 'l1', name: 'AFC Dreaming!', platform: 'sleeper', mark: 'AD' }] as never}
        notificationCount={notificationCount}
        commissionerCount={0}
        syncAge={{ label: 'just now', stale: false }}
        syncEligibleCount={0}
        {...extra}
      >
        <div>screen</div>
      </AfCoreShell>,
    )

  it.each([
    [1, '1'],
    [99, '99'],
    [UNREAD_BADGE_LIMIT, '99+'],
    [17_166, '99+'],
  ])('a count of %i reads the same on every badge and to a screen reader', (count, text) => {
    const topbar = shell(count, { selectedLeagueId: 'l1' }).getByTestId('topbar-inbox')
    expect(topbar.querySelector('.af-topbar-inbox-badge')?.textContent).toBe(text)
    expect(topbar.getAttribute('aria-label')).toBe(`Notifications, ${text}`)
    cleanup()

    const phone = shell(count, { leagueFirst: true }).container.querySelector('.af-lf-inbox-btn')!
    expect(phone.querySelector('.af-lf-inbox-badge')?.textContent).toBe(text)
    expect(phone.getAttribute('aria-label')).toBe(`Inbox, ${text} unread`)
    cleanup()

    const rail = [...shell(count).container.querySelectorAll('#af-nav a')].find((a) => a.textContent?.includes('Notifications'))
    expect(rail?.querySelector('.af-nav-badge')?.textContent).toBe(text)
  })
})
