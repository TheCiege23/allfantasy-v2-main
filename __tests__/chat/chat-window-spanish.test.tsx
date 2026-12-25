import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { englishLeft } from '@/__tests__/helpers/englishLeft'

/**
 * The chat window around the conversations, for somebody who reads AllFantasy in Spanish: search, the
 * activity feed, the league's cards, the message to several leagues, and the league page's own chat.
 */

const h = vi.hoisted(() => ({ language: 'es', share: 'downloaded', error: vi.fn(), success: vi.fn() }))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'me' } }, status: 'authenticated' }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/league/L1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { error: h.error, info: vi.fn(), success: h.success } }))
vi.mock('@/components/chimmy', () => ({ ChimmyChatShell: () => <div data-testid="chimmy-shell" /> }))
vi.mock('@/components/decide/shareCard', () => ({ shareCardImage: vi.fn(async () => h.share) }))

import { GlobalBroadcastModal } from '@/app/dashboard/components/chat/GlobalBroadcastModal'
import LeagueChatPanel from '@/components/chat/LeagueChatPanel'
import { RedraftChatEventCard } from '@/components/chat/RedraftChatEventCard'
import BroadcastModal from '@/components/commish/BroadcastModal'
import { ChatSearch } from '@/components/core-app/comms/ChatSearch'
import { ImageViewer } from '@/components/core-app/comms/ImageViewer'
import { activityLineEs } from '@/lib/activity/activityLineEs'
import LeagueActivityFeed from '@/components/core-app/comms/LeagueActivityFeed'
import { LeagueMoveCard } from '@/components/core-app/comms/LeagueMoveCard'
import { RecapAwardCards } from '@/components/core-app/comms/RecapAwardCards'
import { SeenBy } from '@/components/core-app/comms/SeenBy'
import { TradeCardView } from '@/components/core-app/comms/TradeCardView'
import { broadcastErrorMessages } from '@/lib/core-app/messages/broadcast'
import { gradeReasonCopy } from '@/lib/core-app/gradeReasonCopy'
import { TOO_MANY_TEAMS_REASON } from '@/lib/decision-os/trade/multiTeamTradeGrade'
import { GRADE_FAILED, GRADE_TIMED_OUT } from '@/lib/trade-finder/finderGrade'
import type { LeagueMove } from '@/lib/league-chat/leagueMoves'
import { parseRecapAwards } from '@/lib/league-chat/recapAwards'
import { readRedraftChatEvent } from '@/lib/league-chat/redraftChatEvents'

const NAMES = ['@everyone', 'Los Lobos', 'Xolos', 'Kyren Williams', 'Tony Pollard', 'Ana', 'who wants my RB1']
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response
const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => json(body, status)))

beforeEach(() => {
  h.language = 'es'
  h.share = 'downloaded'
  h.error.mockClear()
  h.success.mockClear()
  sessionStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('search inside a chat', () => {
  const search = async (body: unknown, status = 200) => {
    answer(body, status)
    const { container } = render(<ChatSearch threadId="t1" onClose={vi.fn()} onJump={() => false} />)
    expect(englishLeft(container)).toEqual([])
    fireEvent.change(container.querySelector('input')!, { target: { value: 'kyren' } })
    await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 2000 })
    await waitFor(() => expect(container.textContent).not.toContain('Buscando'))
    return container
  }
  it('nothing found, and a search that failed', async () => {
    expect(englishLeft(await search({ messages: [] }))).toEqual([])
    cleanup()
    expect(englishLeft(await search({}, 500))).toEqual([])
  })
  it('a hit keeps the words the person wrote', async () => {
    const container = await search({ messages: [{ id: 'm', body: 'who wants my RB1', senderName: 'Ana', createdAt: '2026-10-30T19:14:00Z' }] })
    expect(container.textContent).toContain('who wants my RB1')
    expect(englishLeft(container, NAMES)).toEqual([])
  })
})

describe('the activity of all your leagues', () => {
  const item = (over: Record<string, unknown>) => ({
    id: 'a', type: 'trade', userId: 'u', userName: 'Ana', description: 'Ana', timestamp: new Date().toISOString(), leagueId: 'l', leagueName: 'Los Lobos', href: null, ...over,
  })
  it('every kind of item, a grade, a grade held back, and no league', async () => {
    answer({ status: 'ok', items: [
      ...['trade', 'waiver', 'lineup', 'message', 'announcement', 'injury', 'standings'].map((type) => item({ id: type, type })),
      item({ id: 'g', tradeGrade: { graded: true, basis: 'today', sides: [{ name: 'Ana', letter: 'D' }, { name: 'Xolos', letter: 'B' }] } }),
      item({ id: 'g2', tradeGrade: { graded: true, basis: 'at-proposal', sides: [{ name: 'Ana', letter: 'D' }] } }),
      item({ id: 'w', tradeGrade: { graded: false, reason: 'FAAB in this trade is not priced on the league chart' } }),
      item({ id: 'n', leagueName: null, leagueId: null }),
    ] })
    const { container } = render(<LeagueActivityFeed />)
    await waitFor(() => expect(container.querySelectorAll('.af-cm-act-grade-chip').length).toBeGreaterThan(0))
    expect(englishLeft(container, NAMES)).toEqual([])
  })
  it('the lines the server builds, and nobody’s own words', async () => {
    const own = 'Ana: Xolos gets the ball, dropped it'
    answer({ status: 'ok', items: [
      item({ id: 't', description: 'Ana gets Xolos · A manager gets a draft pick' }),
      item({ id: 'v', type: 'waiver', description: 'Waiver claim: Ana added Xolos, dropped Lobos' }),
      item({ id: 'm', type: 'message', description: own }),
    ] })
    const { container } = render(<LeagueActivityFeed />)
    await waitFor(() => expect(container.querySelectorAll('.af-cm-act-desc')).toHaveLength(3))
    expect([...container.querySelectorAll('.af-cm-act-desc')].map((n) => n.textContent)).toEqual([
      'Ana recibe Xolos · Un mánager recibe una selección del draft',
      'Reclamo: Ana añadió a Xolos y soltó a Lobos',
      own,
    ])
  })

  /* Every shape in app/api/shared/activity/route.ts and lib/activity/sources/nativeLeagueActivity.ts. */
  it.each([
    ['trade', 'Bolt Up gets George Pickens, $12 FAAB · Hail Mary U gets a player, an asset', 'Bolt Up recibe George Pickens, $12 FAAB · Hail Mary U recibe un jugador, un activo'],
    ['trade', 'Trade between Bolt Up and Hail Mary U', 'Intercambio entre Bolt Up y Hail Mary U'],
    ['trade', 'Trade processed', 'Intercambio completado'],
    ['trade', 'Bolt Up gets George Pickens · Hail Mary U gets Ja…', 'Bolt Up recibe George Pickens · Hail Mary U recibe Ja…'],
    ['trade', 'Bolt Up gets George Pickens · Hail Mary U ge…', 'Bolt Up recibe George Pickens · Hail Mary U…'],
    ['trade', 'Bolt Up gets George Pickens · Hail M…', 'Bolt Up recibe George Pickens · Hail M…'],
    ['waiver', 'Free agent move: Bolt Up added Samaje Perine', 'Agente libre: Bolt Up añadió a Samaje Perine'],
    ['waiver', 'Free agent move: Bolt Up dropped Samaje Perine', 'Agente libre: Bolt Up soltó a Samaje Perine'],
    ['waiver', 'Free agent move: A team made a roster move', 'Agente libre: Un equipo cambió su plantilla'],
    ['waiver', 'A manager claimed a player', 'Un mánager reclamó a un jugador'],
    ['waiver', 'Bolt Up claimed Samaje Perine, dropped Tony Pollard', 'Bolt Up reclamó a Samaje Perine y soltó a Tony Pollard'],
    ['trade', 'Something the server never says', 'Something the server never says'],
    ['announcement', 'Trade processed', 'Trade processed'],
  ])('%s: %s', (type, line, spanish) => expect(activityLineEs(type, line)).toBe(spanish))

  it('nothing yet, and a feed that would not load', async () => {
    answer({ status: 'ok', items: [] })
    const { container, unmount } = render(<LeagueActivityFeed />)
    await waitFor(() => expect(container.textContent).toBeTruthy())
    expect(englishLeft(container)).toEqual([])
    unmount()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    const failed = render(<LeagueActivityFeed />)
    await waitFor(() => expect(failed.container.querySelector('.af-cm-error')).toBeTruthy())
    expect(englishLeft(failed.container)).toEqual([])
  })
})

describe('the cards a league posts', () => {
  const p = (name: string, to: string | null = null) => ({ id: name, name, position: 'RB', team: 'TB', imageUrl: null, to })
  const move: LeagueMove = {
    id: 'm', kind: 'waiver', occurredAt: '2026-10-30T19:14:00Z', teamName: 'Xolos', managerName: 'Ana', avatarUrl: null, involvedTeams: ['Xolos'], adds: [p('Kyren Williams')], drops: [p('Tony Pollard')], bid: 14, picks: [],
  }
  it.each([
    move, { ...move, kind: 'roster_move', bid: null } as LeagueMove,
    { ...move, kind: 'trade', involvedTeams: ['Los Lobos', 'Xolos'], drops: [], picks: ['2027 2.05'], adds: [p('Kyren Williams', 'Los Lobos'), p('Tony Pollard')] } as LeagueMove,
  ])('a move ($kind)', (m) => {
    const { container } = render(<LeagueMoveCard move={m} />)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  const card = { manager: 'Ana', partner: 'Xolos', gave: [{ name: 'Tony Pollard' }], got: [{ name: 'Kyren Williams' }], picksGave: 1, picksGot: 2, season: 2026, week: 4, extrasGave: ['$20 FAAB'], extrasGot: [] }
  it.each([
    { valueGave: 3560, valueGot: 8800 },
    { valueGave: 3560, valueGot: 8800, valueBasis: 'league', grade: { graded: true, letter: 'D', partnerLetter: 'B', basis: 'today', valueGave: 1, valueGot: 2 } },
    { partner: null, grade: { graded: true, letter: 'A', partnerLetter: 'A', basis: 'at-proposal', valueGave: null, valueGot: null } },
    { grade: { graded: false, reason: 'only two-team trades are graded' } },
  ])('a trade %#', (over) => {
    const { container } = render(<TradeCardView card={{ ...card, ...over } as never} />)
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('the weekly awards, shared and not', async () => {
    const lines = [
      '  🚀 Boom of the week: Los Lobos, 168.1', '  😅 Narrow escape: Ana over Xolos by 0.4', '  📈 Biggest jump: Ana, up 3 places to 2nd', '  📉 Biggest slide: Xolos, down 1 place to 11th',
    ]
    for (const result of ['downloaded', 'shared', 'failed']) {
      h.share = result
      const { container, unmount } = render(<RecapAwardCards leagueId="l" messageId="m" awards={parseRecapAwards(lines.join('\n'))} week={result === 'shared' ? null : 8} />)
      expect(container.querySelectorAll('li')).toHaveLength(4)
      const before = container.textContent
      fireEvent.click(container.querySelector('button')!)
      await waitFor(() => expect(container.textContent).not.toBe(before))
      await waitFor(() => expect(englishLeft(container, NAMES)).toEqual([]))
      unmount()
    }
  })

  it('a league notice, of every kind', () => {
    for (const [messageType, relatedRuntimeEventType] of [
      ['trade_accepted', null], ['waiver_bot', 'waiver.claim.won'], ['waiver_bot', 'waiver.claim.lost'], ['score_update', null], ['host_announcement', 'trade.accepted'], ['host_announcement', 'trade.vetoed'], ['host_announcement', 'matchup.final'],
    ] as const) {
      const event = readRedraftChatEvent({ messageType, text: '…', metadata: { relatedRuntimeEventType, payload: { faabAmount: 12 } } } as never)
      if (!event) continue
      const { container, unmount } = render(<RedraftChatEventCard event={event} createdAt="2026-10-30T19:14:00Z" />)
      expect(englishLeft(container, NAMES)).toEqual([])
      unmount()
    }
  })

  it('a photo full size, and who has seen a message', () => {
    const viewer = render(<ImageViewer src="/x.png" onClose={vi.fn()} />)
    expect(englishLeft(viewer.baseElement)).toEqual([])
    viewer.unmount()
    const seen = render(
      <SeenBy viewerUserId="me" messages={[{ id: 'm', senderUserId: 'me', createdAt: '2026-10-30T19:14:00Z' }] as never} receipts={['Ana', 'Xolos'].map((n) => ({ userId: n, displayName: n, username: n, lastReadAt: '2026-10-30T20:00:00Z' }))} />,
    )
    expect(seen.container.textContent).toMatch(/Visto/)
    expect(englishLeft(seen.container, NAMES)).toEqual([])
  })
})

describe('why a trade has no grade', () => {
  it.each([
    'Kyren Williams has no value on this league\'s chart, and a missing asset is not graded as worthless.',
    'Kyren Williams and Tony Pollard have no value on this league\'s chart, and a missing asset is not graded as worthless.',
    'Kyren Williams, Tony Pollard, Ana and 2 more have no value on this league\'s chart, and a missing asset is not graded as worthless.',
    '2 assets have no value on this league\'s chart, and a missing asset is not graded as worthless.',
    'One side of this trade has no assets recorded.', 'The value gap could not be measured.', 'This trade could not be graded just now.', 'the trade could not be graded just now',
    'only two-team trades are graded', 'only two-team trades are graded — one value gap cannot give three teams a letter each', TOO_MANY_TEAMS_REASON, GRADE_TIMED_OUT, GRADE_FAILED,
    'FAAB in this trade is not priced on the league chart', 'one side received nothing on record — not graded as a trade', 'the trade has no sides on record',
    'Sleeper did not answer for this league', 'claim your team in this league so we know whose offers to read', 'pending offers are only readable on Sleeper — open Yahoo to see anything waiting',
  ])('%s', (reason) => {
    const said = document.createElement('p')
    said.textContent = gradeReasonCopy(reason, 'es')
    expect(said.textContent).not.toBe(reason)
    expect(englishLeft(said, NAMES)).toEqual([])
    expect(gradeReasonCopy(reason, 'en')).toBe(reason)
  })
  it('a reason nobody translated is shown as it came', () => {
    expect(gradeReasonCopy('Something new.', 'es')).toBe('Something new.')
  })
})

describe('one message to several leagues', () => {
  const LEAGUES = [
    { id: 'l1', name: 'Los Lobos', memberCount: 12, isNative: true, platform: 'allfantasy', sport: 'NFL' },
    { id: 'l2', name: 'Xolos', memberCount: 1, isNative: false, platform: 'sleeper', sport: 'NFL' },
  ]
  it('the commissioner’s window: loading, filled in, sent in part, and failed', async () => {
    let send: Response = json({ results: [{ leagueId: 'l1', sent: false }] })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/broadcast') ? send : json({ leagues: LEAGUES }))))
    render(<BroadcastModal open onClose={vi.fn()} defaultLeagueId="l1" />)
    const box = screen.getByTestId('broadcast-modal')
    expect(englishLeft(box, NAMES)).toEqual([])
    await screen.findByText('Los Lobos')
    expect(englishLeft(box, NAMES)).toEqual([])
    fireEvent.change(screen.getByTestId('broadcast-message'), { target: { value: 'hola' } })
    fireEvent.click(screen.getByTestId('broadcast-send'))
    await waitFor(() => expect(box.querySelector('.text-amber-100')).toBeTruthy())
    expect(englishLeft(box, NAMES)).toEqual([])
    for (const error of Object.values(broadcastErrorMessages.en)) {
      send = json({ error }, 400)
      fireEvent.click(screen.getByTestId('broadcast-send'))
      await waitFor(() => expect(box.querySelector('.text-red-200')).toBeTruthy())
      expect(englishLeft(box, NAMES)).toEqual([])
    }
  })

  it('the @everyone window, on each tab, and what it says after sending', async () => {
    const { container } = render(<GlobalBroadcastModal isOpen onClose={vi.fn()} commissionerLeagues={LEAGUES.map((l) => ({ id: l.id, name: l.name, teamCount: l.memberCount }))} onSend={vi.fn(async () => {})} />)
    for (const tab of ['evento', 'encuesta', 'mensaje']) {
      fireEvent.click(screen.getAllByRole('button', { name: tab })[0]!)
      expect(englishLeft(container, NAMES)).toEqual([])
    }
    fireEvent.change(container.querySelector('textarea')!, { target: { value: 'hola' } })
    for (const box of container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) if (!box.checked) fireEvent.click(box)
    const buttons = [...container.querySelectorAll('button')]
    const said = document.createElement('div')
    for (const [body, status] of [[{ sentToLeagues: 2 }, 200], [{ sentToLeagues: 1, skippedLeagueIds: ['l2'] }, 200], [{ error: 'Broadcast failed' }, 500]] as const) {
      answer(body, status)
      fireEvent.click(buttons.at(-1)!)
      await waitFor(() => expect(h.error.mock.calls.length + h.success.mock.calls.length).toBeGreaterThan(said.children.length))
      const line = document.createElement('p')
      line.textContent = String([...h.error.mock.calls, ...h.success.mock.calls].map((c) => c[0]).join(' | '))
      said.append(line)
      await waitFor(() => expect(buttons.at(-1)!.disabled).toBe(false))
    }
    expect(englishLeft(said, NAMES)).toEqual([])
  })
})

describe('the league page’s own chat', () => {
  it('its frame, its buttons and an empty room', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url)
      if (u.startsWith('/api/app/leagues/L1/chat')) {
        return json({ viewerUserId: 'me', presence: [], includeDraft: true, draft: { live: true, status: 'in_progress', href: '/x' }, messages: [
          { id: 'a', text: 'who wants my RB1', createdAt: '2026-10-30T19:14:00Z', authorId: 'ana', authorName: 'Ana' },
        ] })
      }
      if (u.includes('/pinned')) return json({ pinned: [], canPin: true })
      if (u.includes('/typing')) return json({ typing: [] })
      if (u === '/api/shared/chat/threads') return json({ threads: [] })
      return json({ features: {} })
    }))
    const { container } = render(<LeagueChatPanel leagueId="L1" leagueName="Los Lobos" isCommissioner />)
    await screen.findByText('who wants my RB1')
    expect(englishLeft(container, NAMES)).toEqual([])
  })

  it('[control] the same frame in English is caught by the same check', async () => {
    h.language = 'en'
    answer({ messages: [], threads: [] })
    const { container } = render(<LeagueChatPanel leagueId="L1" leagueName="Los Lobos" isCommissioner />)
    await waitFor(() => expect(container.querySelector('button')).toBeTruthy())
    expect(englishLeft(container, NAMES).length).toBeGreaterThan(3)
  })
})
