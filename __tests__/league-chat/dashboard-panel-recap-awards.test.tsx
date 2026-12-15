/**
 * The league page's chat panel (app/dashboard/components/LeagueChatInPanel.tsx) draws the weekly
 * recap's awards as the same share-as-image cards the core app's league chat does (2026-12-15). Before
 * this the panel showed the awards as lines of text only.
 *
 * Also pinned here: the cards' styles travel with the component, and outside the core app every colour
 * they read is defined. The panel loads none of the core app's stylesheets, so a missing variable is a
 * card with no background and unreadable text, which no render test would notice.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

const share = vi.hoisted(() => ({ shareCardImage: vi.fn(async () => 'downloaded' as const) }))
vi.mock('@/components/decide/shareCard', () => share)
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/league/L1',
}))

import { LeagueChatInPanel } from '@/app/dashboard/components/LeagueChatInPanel'

const RECAP = [
  'Week 8 is in the books.',
  '',
  '🏆 Weekly awards',
  '  🚀 Boom of the week: Waiver Wire Wizards, 168.1',
  '  😅 Narrow escape: Bench Mob over Taco Tuesday by 0.4',
  '',
  'See the Standings tab for the full table.',
].join('\n')
const RECAP_META = { chimmy: true, weeklyRecap: true, week: 8, season: '2026', chimmyMoment: { kind: 'weekly_awards' } }

function renderWith(messages: Array<Record<string, unknown>>) {
  globalThis.fetch = vi.fn(async (url: string) => {
    if (String(url).includes('/api/league/chat')) return new Response(JSON.stringify({ messages }), { status: 200 })
    return new Response('{}', { status: 200 })
  }) as never
  Element.prototype.scrollIntoView = vi.fn()
  return render(
    <LeagueChatInPanel selectedLeague={{ id: 'L1', name: 'Degenerates', leagueVariant: null } as never} userId="me" onAskChimmy={() => {}} />,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  share.shareCardImage.mockClear()
})

describe('league page chat panel: weekly recap award cards', () => {
  it('draws a card per award under the recap, for the recap’s week', async () => {
    renderWith([{ id: 'm9', authorId: 'chimmy', authorName: 'Chimmy', text: RECAP, createdAt: new Date().toISOString(), metadata: RECAP_META }])
    const list = await screen.findByRole('list', { name: 'Week 8 awards' })
    const cards = within(list).getAllByRole('listitem')
    expect(cards).toHaveLength(2)
    expect(cards[0]!.textContent).toContain('Waiver Wire Wizards')
    expect(cards[0]!.textContent).toContain('168.1 pts')
    expect(cards[1]!.textContent).toContain('won by 0.4')
    // The panel's own hook is an ancestor: it is what gives the cards their colours here.
    expect(list.closest('.af-lcp')).not.toBeNull()
  })

  it('says each award once: the bubble leaves out the lines the cards carry, and keeps the rest', async () => {
    const { container } = renderWith([{ id: 'm9', authorId: 'chimmy', authorName: 'Chimmy', text: RECAP, createdAt: new Date().toISOString(), metadata: RECAP_META }])
    await screen.findByRole('list', { name: 'Week 8 awards' })
    const bubble = container.querySelector('[data-chimmy="true"] .whitespace-pre-wrap')!
    expect(bubble.textContent).toBe('Week 8 is in the books.\n\nSee the Standings tab for the full table.')
  })

  it('🛑 shares THAT message’s card: this league and this message id are in the request', async () => {
    renderWith([{ id: 'm 9', authorId: 'chimmy', authorName: 'Chimmy', text: RECAP, createdAt: new Date().toISOString(), metadata: RECAP_META }])
    fireEvent.click(await screen.findByRole('button', { name: 'Share card: Boom of the week, Waiver Wire Wizards, 168.1 points' }))
    expect(share.shareCardImage).toHaveBeenCalledWith(
      '/api/share/rivalry-card?kind=recap_award&leagueId=L1&messageId=m%209&award=boom',
      'boom-week-8.png',
      'Boom of the week — week 8',
    )
  })

  it('keeps "Share with your league" as the action under the cards, with the whole recap', async () => {
    renderWith([{ id: 'm9', authorId: 'chimmy', authorName: 'Chimmy', text: RECAP, createdAt: new Date().toISOString(), metadata: RECAP_META }])
    const list = await screen.findByRole('list', { name: 'Week 8 awards' })
    const shareAll = screen.getByRole('button', { name: /share with your league/i })
    expect(list.compareDocumentPosition(shareAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a Chimmy message that is not the weekly recap gets no cards and keeps every line', async () => {
    const { container } = renderWith([
      { id: 'm1', authorId: 'chimmy', authorName: 'Chimmy', text: RECAP, createdAt: new Date().toISOString(), metadata: { chimmy: true, chimmyMoment: { kind: 'trade' } } },
    ])
    await screen.findByTestId('chimmy-badge')
    expect(screen.queryByRole('list', { name: /awards/ })).toBeNull()
    expect(container.querySelector('[data-chimmy="true"] .whitespace-pre-wrap')!.textContent).toBe(RECAP)
  })

  it('a recap with no award lines draws no empty list', async () => {
    renderWith([{ id: 'm9', authorId: 'chimmy', authorName: 'Chimmy', text: 'Week 8 is in the books.', createdAt: new Date().toISOString(), metadata: RECAP_META }])
    await screen.findByTestId('chimmy-badge')
    expect(screen.queryByRole('list', { name: /awards/ })).toBeNull()
    expect(screen.getByRole('button', { name: /share with your league/i })).toBeTruthy()
  })
})

describe('the award cards’ styles travel with the component', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n')
  const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  const cards = strip(read('components/core-app/comms/recap-award-cards.css'))

  it('the component imports its own stylesheet', () => {
    expect(read('components/core-app/comms/RecapAwardCards.tsx')).toMatch(/^import '\.\/recap-award-cards\.css'$/m)
  })

  it('there is one copy of the rules: none are left in af-comms.css', () => {
    expect(strip(read('components/core-app/af-comms.css'))).not.toContain('af-cm-recap-award')
    expect(cards).toMatch(/^\.af-cm-recap-awards \{/m)
    expect(cards).toMatch(/^\.af-cm-recap-award \{/m)
  })

  it('🛑 outside the core app every colour the cards read is defined on the panel’s list', () => {
    const scope = cards.match(/\.af-lcp \.af-cm-recap-awards \{([^}]*)\}/)
    expect(scope).not.toBeNull()
    const defined = new Set([...scope![1]!.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]))
    const rules = cards.replace(scope![0]!, '')
    const used = new Set([...rules.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))
    // Not vacuous: the rules do read the palette.
    expect(used.size).toBeGreaterThanOrEqual(5)
    expect([...used].filter((v) => !defined.has(v))).toEqual([])
  })
})
