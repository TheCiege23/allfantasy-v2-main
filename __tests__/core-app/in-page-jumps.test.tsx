import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

/*
 * A jump to a section of the page you are on is a plain `<a>`, never next/link. Next records the `#…` as the
 * page's address, and every later router.refresh() then builds the whole page twice at once (2026-12-26).
 * The stand-in marks what went through next/link, because both draw an `<a>`.
 */
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} data-router-link="" {...rest}>{children}</a>
  ),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/core/commissioner',
  useSearchParams: () => new URLSearchParams(),
}))

import CommissionerActionQueue from '@/components/core-app/CommissionerActionQueue'
import { CommissionerSnapshot } from '@/components/core-app/commissioner/CommissionerSnapshot'
import { TaskCards } from '@/components/core-app/commissioner/HubSections'
import { Waivers } from '@/components/core-app/screens/Waivers'
import type { CommissionerHubData } from '@/lib/core-app/commissionerHub'
import { hubJump } from '@/lib/core-app/commissioner/hubLinks'
import type { WaiversData } from '@/lib/core-app/waivers'

const link = (name: string | RegExp) => {
  const el = screen.getByRole('link', { name })
  return { href: el.getAttribute('href'), router: el.hasAttribute('data-router-link') }
}

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => vi.unstubAllGlobals())

describe('hubJump', () => {
  it('keeps only the section of the hub it is drawn on', () => {
    expect(hubJump('/core/commissioner?league=L%201#ch-waivers', 'L 1')).toBe('#ch-waivers')
  })
  it.each([
    '/core/commissioner?league=L2#ch-waivers',
    '/core/commissioner?league=L1',
    '/core/commissioner?league=L1&depth=all#ch-waivers',
    '/league/L1?view=commissioner#ch-parity',
    '#ch-queue',
  ])('leaves %s alone', (href) => expect(hubJump(href, 'L1')).toBe(href))
})

describe('in-page jumps do not go through the router', () => {
  it.each([[false, '#ch-health'], [true, '#af-lsh-health']])('commissioner charts (league tab: %s)', (leagueTab, health) => {
    render(<CommissionerSnapshot leagueId="L1" leagueTab={leagueTab} latestDay="2026-12-26" decision={null} roto={false} native />)
    expect(link('Health details')).toEqual({ href: health, router: false })
    expect(link('Full activity calendar')).toEqual({ href: '#ch-activity-calendar', router: false })
    expect(link('See scoring evidence')).toEqual({ href: '#ch-parity', router: false })
  })

  it('hub task cards: this hub’s own address is a jump, another page is not', () => {
    const card = (id: string, label: string, href: string) => ({
      id, severity: 'warn', source: 'review', title: id, detail: '', due: null, action: { label, href, external: false },
    })
    render(<TaskCards data={{
      league: { id: 'L1' },
      tasks: { cards: [
        card('claims', 'Review claims', '/core/commissioner?league=L1#ch-waivers'),
        card('trade', 'Review trade', '/league/L1/commissioner/integrity?flag=F1'),
      ], overflow: [] },
    } as unknown as CommissionerHubData} />)
    expect(link('Review claims')).toEqual({ href: '#ch-waivers', router: false })
    expect(link('Review trade')).toEqual({ href: '/league/L1/commissioner/integrity?flag=F1', router: true })
  })

  it('commissioner action queue: the same rule', async () => {
    const task = (id: string, href: string) => ({
      id, title: id, description: '', sourceKey: 'commissioner:' + id, status: 'open', dueAt: null,
      createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z', lastSeenAt: '2026-12-26T00:00:00.000Z',
      relatedLinks: [{ label: 'Open', moduleId: 'settings', href }],
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ tasks: [
      task('rollover', '/core/commissioner?league=L1#ch-rollover'), task('trade', '/league/L1/trades'),
    ] }) })))
    render(<CommissionerActionQueue leagueId="L1" />)
    const links = await screen.findAllByRole('link', { name: 'Review evidence and permitted actions' })
    expect(links.map((el) => [el.getAttribute('href'), el.hasAttribute('data-router-link')])).toEqual([
      ['#ch-rollover', false], ['/league/L1/trades', true],
    ])
  })

  it.each([['sleeper', '#af-wv-available', false], ['native', '/waiver-wire?leagueId=L1', true]] as const)(
    'waivers, a %s league: %s', (platform, href, router) => {
      const none = { available: false, reason: 'x' } as const
      const data: WaiversData = {
        league: { id: 'L1', name: 'The Axe', platform, format: null, platformLeagueId: null },
        budget: none, waiverPriority: none, rosterLoad: none, claimsQueued: none, waiverType: none,
        processTime: none, tiebreak: none, claimLimits: none,
      }
      const { container } = render(<Waivers data={data} edge={null} edgeAccess={null} />)
      const button = container.querySelector('.af-wv-browse')
      expect([button?.getAttribute('href'), button?.hasAttribute('data-router-link')]).toEqual([href, router])
    })
})
