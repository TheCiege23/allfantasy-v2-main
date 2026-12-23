/**
 * The league page's Trade history: letters, the look-back, and earlier seasons (2026-12-23).
 *
 * Before this a finished trade's row showed its status and what moved, and nothing else: no letter for either team,
 * no way to open it, and no trade from an earlier season at all (the page asked the panel for the league's graded
 * history and never drew it). Setup mirrors `native-league-screens.test.tsx`.
 */
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'

vi.mock('@/hooks/useLeagueRealtimeRefresh', () => ({ useLeagueRealtimeRefresh: () => undefined }))
vi.mock('@/hooks/useVisibleRefresh', () => ({ useVisibleRefresh: () => undefined }))
vi.mock('@/app/league/[leagueId]/tabs/ProposeTradeModal', () => ({ ProposeTradeModal: () => null }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }))

import { HISTORY_PAGE, NativeTradesScreen, historyKind, historyLabel } from '@/components/league/native/screens/NativeTradesScreen'

const league = { id: 'lg1', name: 'Blah', sport: 'NFL', season: 2026, currentWeek: 5, teamCount: 12, platform: 'sleeper', format: 'dynasty', settings: {} } as unknown as UserLeague

function stubFetch(routes: Record<string, unknown>) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((k) => url.includes(k))
    return key ? new Response(JSON.stringify(routes[key]), { status: 200 }) : new Response(JSON.stringify({ error: 'nope' }), { status: 404 })
  }))
  return calls
}
beforeEach(() => vi.useRealTimers())
afterEach(() => vi.unstubAllGlobals())

const asset = (id: string, label: string) => ({ id, label, sublabel: 'WR · DAL', headshotUrl: null, playerId: id, accent: 'teal' })
const own = (letter: string, partnerLetter: string, giveValue: number, getValue: number) => ({ graded: true, letter, partnerLetter, label: '', giveValue, getValue })
const letters = (mine: string, theirs: string, why?: object[]) => ({
  teams: [{ rosterId: 'you', grade: own(mine, theirs, 900, 1200) }, { rosterId: 'them', grade: own(theirs, mine, 1200, 900) }],
  ...(why ? { why } : {}),
})
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

/** A trade the reader completed on Sleeper this season, as the panel sends it. */
const mine = (o: object = {}) => ({
  id: 'sleeper:1200', direction: 'outgoing', partnerName: 'Ben', timestamp: daysAgo(4), status: 'completed_on_sleeper',
  sent: [asset('p1', 'Jahmyr Gibbs')], received: [asset('p2', 'CeeDee Lamb')],
  impactRef: { kind: 'provider', provider: 'sleeper', providerTradeId: '1200' },
  dealGrades: letters('B', 'D', [{ parts: ['You’re contending (2nd of 12), so this season’s points count 25% more for you.'] }]),
  ...o,
})
/** A trade from an earlier season, as the league's graded history sends it. */
const older = (o: object = {}) => ({
  id: 'sleeper:991', impactRef: { kind: 'archive', transactionId: 'league-2023:991' }, direction: 'complete', status: 'completed_on_sleeper',
  partnerName: 'You ↔ Ben', sideAName: 'TheCiege', sideBName: 'Ben', sideAYou: true, sideBYou: false,
  sent: [{ id: 'pick:0:2024 Round 1', label: '2024 Round 1', sublabel: 'Drafted Rome Odunze', headshotUrl: null, gradedAs: 'Rome Odunze' }],
  received: [{ id: '4034', label: 'CeeDee Lamb', sublabel: 'WR · DAL', headshotUrl: null }],
  timestamp: '2023-10-03T15:00:00.000Z', leagueGrade: null, leagueGradeSide: 'viewer',
  dealGrades: letters('A', 'F'),
  ...o,
})
const panel = (o: object) => ({ '/api/league/trades-panel': { activeTrades: [], tradeBlock: [], historyTrades: [], ...o } })

describe('a finished trade on the league page', () => {
  it('shows a letter for each team and the reason for the reader’s', async () => {
    stubFetch(panel({ historyTrades: [mine()] }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const row = await screen.findByTestId('trade-history-row')
    const grade = within(row).getByTestId('trade-history-grade')
    const shown = [...within(grade).getByTestId('team-letters').querySelectorAll('li')].map((li) => [li.hasAttribute('data-viewer'), li.querySelector('.af-trp-letter')?.textContent])
    // The reader's own letter is marked as theirs; the other team's is beside it.
    expect(shown).toEqual([[true, 'B'], [false, 'D']])
    expect(within(grade).getByText(/You’re contending \(2nd of 12\)/)).toBeTruthy()
  })

  it('files a trade completed on Sleeper under Accepted, and says Completed', async () => {
    expect([historyKind('completed_on_sleeper'), historyKind('completed_on_espn'), historyKind('processed'), historyKind('rejected'), historyKind('expired')])
      .toEqual(['accepted', 'accepted', 'accepted', 'declined', 'other'])
    expect([historyLabel('completed_on_sleeper'), historyLabel('processed'), historyLabel('expired')]).toEqual(['Completed', 'Accepted', 'Expired'])
    stubFetch(panel({ historyTrades: [mine()] }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const row = await screen.findByTestId('trade-history-row')
    expect(row.getAttribute('data-kind')).toBe('accepted')
    expect(within(row).getByText('Completed')).toBeTruthy()
  })

  it('opens the look-back on the reader’s own trade, asking for that exact trade', async () => {
    // The review route is not stubbed, so it answers 404: what is pinned here is the request, not the panel it opens.
    const calls = stubFetch(panel({ historyTrades: [mine()] }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const row = await screen.findByTestId('trade-history-row')
    fireEvent.click(within(row).getByRole('button', { name: 'Review trade over time' }))
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/trades/impact-now'))).toBe(true))
    const sent = JSON.parse(String(calls.find((c) => c.url.includes('/api/trades/impact-now'))!.init!.body))
    expect(sent).toEqual({ leagueId: 'lg1', trade: { kind: 'provider', provider: 'sleeper', providerTradeId: '1200' } })
  })

  it('offers no look-back on a trade between two other teams, and none on a declined one', async () => {
    const theirs = mine({ id: 'sleeper:77', direction: 'complete', proposerName: 'Ana', receiverName: 'Ben', impactRef: undefined, dealGrades: letters('C', 'C') })
    const declined = mine({ id: 'af1', status: 'rejected', dealGrades: letters('B', 'D') })
    stubFetch(panel({ historyTrades: [theirs, declined] }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const rows = await screen.findAllByTestId('trade-history-row')
    expect(rows).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Review trade over time' })).toBeNull()
    // Letters are for a trade that happened: a declined offer keeps its status and nothing more.
    const byKind = (k: string) => rows.find((r) => r.getAttribute('data-kind') === k)!
    expect(within(byKind('accepted')).getByTestId('trade-history-grade')).toBeTruthy()
    expect(within(byKind('declined')).queryByTestId('trade-history-grade')).toBeNull()
  })

  it('draws nothing extra for a finished trade that carries no grade and no look-back', async () => {
    stubFetch(panel({ historyTrades: [mine({ dealGrades: null, impactRef: undefined })] }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const row = await screen.findByTestId('trade-history-row')
    expect(within(row).queryByTestId('trade-history-review')).toBeNull()
  })
})

describe('trades from earlier seasons', () => {
  it('lists them after this season’s, with their letters, date and look-back', async () => {
    stubFetch(panel({ historyTrades: [mine()], importedHistory: { rows: [older()], available: true } }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    const rows = await screen.findAllByTestId('trade-history-row')
    expect(rows).toHaveLength(2)
    const old = rows[1]!
    // Its date, never "1177d ago".
    expect(within(old).getByText(/2023/)).toBeTruthy()
    expect(within(old).queryByText(/\dd ago/)).toBeNull()
    expect(within(old).getByText('You gave')).toBeTruthy()
    expect(within(old).getByText('Drafted Rome Odunze')).toBeTruthy()
    expect([...old.querySelectorAll('.af-trp-letter')].map((n) => n.textContent)).toEqual(['A', 'F'])
    expect(within(old).getByRole('button', { name: 'Review trade over time' })).toBeTruthy()
  })

  it('keeps one row for a trade both lists hold', async () => {
    stubFetch(panel({ historyTrades: [mine()], importedHistory: { rows: [older({ id: 'sleeper:1200' })], available: true } }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    expect(await screen.findAllByTestId('trade-history-row')).toHaveLength(1)
  })

  it('leaves them out when the history could not be read', async () => {
    stubFetch(panel({ historyTrades: [mine()], importedHistory: { rows: [older()], available: false } }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    expect(await screen.findAllByTestId('trade-history-row')).toHaveLength(1)
  })

  it('shows ten at a time, with the rest behind Show older trades', async () => {
    const many = Array.from({ length: HISTORY_PAGE + 3 }, (_, i) => mine({ id: `sleeper:${i}`, timestamp: daysAgo(i + 1), dealGrades: null, impactRef: undefined }))
    stubFetch(panel({ historyTrades: many }))
    render(<NativeTradesScreen league={league} teams={[]} />)
    expect(await screen.findAllByTestId('trade-history-row')).toHaveLength(HISTORY_PAGE)
    fireEvent.click(screen.getByTestId('trades-history-more'))
    expect(screen.getAllByTestId('trade-history-row')).toHaveLength(HISTORY_PAGE + 3)
    // Nothing left to show: the button goes.
    expect(screen.queryByTestId('trades-history-more')).toBeNull()
  })
})
