/**
 * The league Trade Center's trade panel (TradeCenterPanel): Active · Review · History, a card per trade,
 * a detail pane, and the engine's own accept / reject / cancel / vote / commissioner routes.
 *
 * Rewritten 2026-12-23: a card says the deal in one sentence instead of listing the team names, a two-team offer shows
 * "You get" and "You give" instead of a mirrored block per team, and every team has its own letter.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'

const fetchTradesPanel = vi.fn()
vi.mock('@/components/core-app/screens/tradesPanelFetch', () => ({
  fetchTradesPanel: (...args: unknown[]) => fetchTradesPanel(...args),
}))
vi.mock('@/components/core-app/screens/ImpactNowReview', () => ({ ImpactNowReview: () => null }))
vi.mock('@/components/core-app/screens/TradeReactions', () => ({
  TradeReaction: () => null,
  TradeReactionSettings: () => null,
  AcceptedTradeReaction: () => null,
}))

import { TradeCenterPanel, cardStatus, teamStanding, timeLeft } from '@/components/core-app/screens/TradeCenterPanel'

const asset = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, label, sublabel: null, headshotUrl: null, accent: 'teal', ...extra })
const side = (rosterId: string, name: string, isViewer: boolean, assets: unknown[], received: unknown[]) => ({
  rosterId, name, avatarUrl: null, isViewer, assets, received, grade: null, reason: null,
})
const FUTURE = new Date(Date.now() + 19 * 3_600_000 + 10 * 60_000).toISOString()

const INCOMING = {
  id: 't-in', direction: 'incoming', partnerName: 'Gridiron Goons', status: 'pending', timestamp: '2026-10-30T12:00:00.000Z',
  viewerIsReceiver: true, viewerIsProposer: false, viewerIsParticipant: true, viewerRosterId: 'r1', proposerRosterId: 'r2',
  expiresAt: FUTURE, acceptedRosterIds: [],
  sent: [asset('i1', 'Jahmyr Gibbs')], received: [asset('i2', 'Puka Nacua')],
  participantSides: [
    side('r1', 'Brown Pig Bandits', true, [asset('i1', 'Jahmyr Gibbs')], [asset('i2', 'Puka Nacua')]),
    side('r2', 'Gridiron Goons', false, [asset('i2', 'Puka Nacua')], [asset('i1', 'Jahmyr Gibbs')]),
  ],
}
const OUTGOING = {
  ...INCOMING, id: 't-out', direction: 'outgoing', viewerIsReceiver: false, viewerIsProposer: true, proposerRosterId: 'r1', partnerName: 'Taco Tuesday',
  participantSides: [
    side('r1', 'Brown Pig Bandits', true, [asset('o1', 'Dalton Kincaid')], [asset('o2', 'Tee Higgins')]),
    side('r7', 'Taco Tuesday', false, [asset('o2', 'Tee Higgins')], [asset('o1', 'Dalton Kincaid')]),
  ],
}
const THREE_WAY = {
  ...INCOMING, id: 't-3', partnerName: 'Taco Tuesday + Run CMC', proposerRosterId: 'r2', acceptedRosterIds: ['r3'],
  participantSides: [
    side('r1', 'Brown Pig Bandits', true, [asset('a1', 'A One')], [asset('b1', 'B One')]),
    side('r2', 'Taco Tuesday', false, [asset('b1', 'B One')], [asset('c1', 'C One')]),
    side('r3', 'Run CMC', false, [asset('c1', 'C One')], [asset('a1', 'A One')]),
    side('r4', 'Hail Murray', false, [], []),
  ],
}
const VOTE = {
  ...INCOMING, id: 't-vote', direction: 'complete', status: 'awaiting_votes', viewerIsReceiver: false, viewerIsParticipant: false,
  viewerCanVote: true, votes: { veto: 2, allow: 1, needed: 6, viewerVote: null },
  participantSides: [side('r5', 'Taco Tuesday', false, [asset('v1', 'X')], [asset('v2', 'Y')]), side('r6', 'Run CMC', false, [asset('v2', 'Y')], [asset('v1', 'X')])],
  proposerRosterId: 'r5',
}
const COMMISH = { ...VOTE, id: 't-com', status: 'awaiting_commissioner', viewerCanVote: false, votes: null, viewerIsCommissioner: true }
const PICK_TRADE = {
  ...INCOMING, id: 't-pick',
  participantSides: [
    side('r1', 'Brown Pig Bandits', true, [asset('k1', '2027 Round 3', { pick: { season: 2027, round: 3, originalRosterId: null, fromRosterId: null } })], []),
    side('r2', 'Gridiron Goons', false, [], [asset('k1', '2027 Round 3', { pick: { season: 2027, round: 3, originalRosterId: null, fromRosterId: null } })]),
  ],
}
const SLEEPER_OFFER = {
  provider: 'sleeper', transactionId: 'sl-1', direction: 'incoming', partnerName: 'Mixon It Up', proposedAt: '2026-10-31T00:00:00.000Z',
  give: [{ playerId: '1', name: 'Tua Tagovailoa', position: 'QB', team: 'MIA', isPick: false, pickYear: null, pickRound: null, faabAmount: null }],
  get: [{ playerId: '2', name: 'Baker Mayfield', position: 'QB', team: 'TB', isPick: false, pickYear: null, pickRound: null, faabAmount: null }],
}

const DATA = {
  activeTrades: [INCOMING, OUTGOING, THREE_WAY, VOTE, COMMISH, PICK_TRADE],
  historyTrades: [
    { id: 'h-done', direction: 'incoming', partnerName: 'Blitz Kreig', status: 'processed', timestamp: '2026-10-01T00:00:00.000Z', sent: [asset('h1', 'Done Player')], received: [] },
    { id: 'h-no', direction: 'outgoing', partnerName: 'End Zone Ballers', status: 'rejected', timestamp: '2026-09-01T00:00:00.000Z', sent: [asset('h2', 'Declined Player')], received: [] },
  ],
  pendingOffers: [SLEEPER_OFFER],
  pending: { scanned: true, reason: null, platform: 'sleeper', leagueUrl: 'https://sleeper.com/leagues/1', weeksUnanswered: 0 },
}

type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []

beforeEach(() => {
  calls = []
  fetchTradesPanel.mockResolvedValue({ ok: true, data: DATA })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null })
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }))
})
afterEach(() => { vi.unstubAllGlobals(); cleanup() })

/** The card (or, with `detail`, the headline) whose sentence says this. */
async function cardSaying(r: ReturnType<typeof render>, text: string, nth = 0): Promise<HTMLButtonElement> {
  await r.findAllByTestId('trade-sentence')
  const found = r.getAllByTestId('trade-sentence').filter((el) => el.closest('button') && el.textContent!.includes(text))
  expect(found[nth], `no card says "${text}"`).toBeTruthy()
  return found[nth]!.closest('button')!
}
const FROM_GOONS = 'Gridiron Goons offer Puka Nacua for your Jahmyr Gibbs.'
const TO_TACO = 'You offer Dalton Kincaid for Taco Tuesday’s Tee Higgins.'
const THREE = 'You send A One to Run CMC and get B One from Taco Tuesday.'
const OTHERS = 'Taco Tuesday offers X for Run CMC’s Y.'

function renderPanel(extra: Partial<React.ComponentProps<typeof TradeCenterPanel>> = {}) {
  return render(<TradeCenterPanel leagueId="lg1" onLoad={vi.fn()} onCounter={vi.fn()} {...extra} />)
}

describe('TradeCenterPanel — tabs and cards', () => {
  it('counts Active (open offers + provider offers) and Review (votes + commissioner) separately', async () => {
    const r = renderPanel()
    const active = await r.findByRole('tab', { name: /Active/ })
    expect(active.textContent).toContain('5')
    expect(r.getByRole('tab', { name: /Review/ }).textContent).toContain('2')
    expect(active.getAttribute('aria-selected')).toBe('true')
  })

  it('a card says the deal in one sentence, with a countdown and the status in words', async () => {
    const r = renderPanel()
    const btn = await cardSaying(r, FROM_GOONS)
    expect(btn.textContent).toMatch(/Incoming/)
    // Two teams is every ordinary trade, so only a bigger one says its size.
    expect(btn.textContent).not.toMatch(/2-way trade/)
    // Minutes tick down between building the fixture and rendering it, so match the hour only.
    expect(btn.textContent).toMatch(/Ends in 19h \d+m/)
    expect((await cardSaying(r, THREE)).textContent).toMatch(/4-way trade/)
    expect(await cardSaying(r, TO_TACO)).toBeTruthy()
    expect(await cardSaying(r, 'Mixon It Up offers Baker Mayfield for your Tua Tagovailoa.')).toBeTruthy()
  })

  it('names a pick by year and round', async () => {
    const r = renderPanel()
    expect((await cardSaying(r, '2027 3rd')).textContent).toMatch(/your 2027 3rd/)
  })
})

describe('TradeCenterPanel — the detail pane and its actions', () => {
  it('an incoming offer: Decline, Counter and Accept, each to its own route', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    const detail = r.container.querySelector('.af-tcp-detail') as HTMLElement
    expect(within(detail).getByText('Trade offer')).toBeTruthy()
    fireEvent.click(within(detail).getByRole('button', { name: 'Accept trade' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/trades/t-in/accept') && c.method === 'POST')).toBe(true))
    fireEvent.click(within(detail).getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/trades/t-in/reject'))).toBe(true))
    expect(within(detail).getByRole('button', { name: 'Counter' })).toBeTruthy()
  })

  it('a two-team offer shows what you get and what you give, once each', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    const detail = r.container.querySelector('.af-tcp-detail') as HTMLElement
    expect(within(detail).getByTestId('trade-sentence').textContent).toBe(FROM_GOONS)
    const [get, give] = detail.querySelectorAll('.af-tcp-moves > *')
    expect(get!.textContent).toMatch(/You get.*Puka Nacua/)
    expect(get!.textContent).not.toContain('Jahmyr Gibbs')
    expect(give!.textContent).toMatch(/You give.*Jahmyr Gibbs/)
    expect(detail.querySelectorAll('.af-tcp-team').length).toBe(0)
  })

  it('with three or more teams, each gets a block: what it receives (from whom) and sends (to whom)', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, THREE))
    const teams = r.container.querySelectorAll('.af-tcp-team')
    expect(teams.length).toBe(4)
    expect(teams[0]!.textContent).toMatch(/Receives.*B One.*From Taco Tuesday/)
    expect(teams[0]!.textContent).toMatch(/Sends.*A One.*To Run CMC/)
  })

  it('both teams have their own letter, with the price and the reason beside them', async () => {
    const withGrades = {
      ...INCOMING,
      dealGrades: {
        teams: [
          { rosterId: 'r1', grade: { graded: true, letter: 'B', partnerLetter: 'A', label: 'Good for both teams', giveValue: 5000, getValue: 5100 } },
          { rosterId: 'r2', grade: { graded: true, letter: 'A', partnerLetter: 'B', label: 'Good for both teams', giveValue: 5100, getValue: 5000 } },
        ],
        why: [{ name: 'Puka Nacua', parts: ['you start 3 WR and carry only 1 more'] }],
      },
    }
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withGrades] } })
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    const letters = within(await r.findByTestId('team-letters')).getAllByRole('listitem').map((li) => li.textContent)
    expect(letters[0]).toMatch(/^For you.*B/)
    expect(letters[1]).toMatch(/^For them.*A/)
    expect(r.getByTestId('league-price-line').getAttribute('data-verdict')).toBe('fair')
    expect(r.container.querySelector('.af-tcp-detail')!.textContent).toMatch(/Puka Nacua.*[Yy]ou start 3 WR and carry only 1 more/)
  })

  it('with no grade it says why once, and shows no letter', async () => {
    const reason = 'No price for Puka Nacua yet.'
    const none = { ...INCOMING, dealGrades: { teams: ['r1', 'r2'].map((rosterId) => ({ rosterId, grade: { graded: false, reason } })) } }
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [none] } })
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    expect((await r.findAllByText(reason)).length).toBe(1)
    expect(r.queryByTestId('team-letters')).toBeNull()
  })

  it('in a three-team offer every team carries its own letter', async () => {
    const letters: Record<string, string> = { r1: 'B', r2: 'C', r3: 'A', r4: 'C' }
    const graded = {
      ...THREE_WAY,
      dealGrades: {
        teams: Object.entries(letters).map(([rosterId, letter]) => ({ rosterId, grade: { graded: true, letter, partnerLetter: 'C', label: 'x', giveValue: 1, getValue: 1 } })),
        fairness: { kind: 'fair', label: 'Even for all 4 teams' },
      },
    }
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [graded] } })
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, THREE))
    expect([...r.container.querySelectorAll('.af-tcp-team header .af-trp-letter')].map((el) => el.textContent)).toEqual(['B', 'C', 'A', 'C'])
  })

  it('Survivor: a player whose idol rides along is marked in the detail pane', async () => {
    const withIdol = {
      ...INCOMING, id: 't-idol', partnerName: 'Island Rivals', proposerRosterId: 'r9',
      participantSides: [
        side('r1', 'Brown Pig Bandits', true, [asset('d1', 'Tribal Star', { idol: true })], []),
        side('r9', 'Island Rivals', false, [], [asset('d1', 'Tribal Star', { idol: true })]),
      ],
    }
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withIdol] } })
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, 'Tribal Star'))
    expect(r.getAllByText('Idol rides along').length).toBe(1)
  })

  it('a three-team offer marks who proposed, who has accepted, and who is still pending', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, THREE))
    const standing = (name: string) => [...r.container.querySelectorAll('.af-tcp-team')]
      .find((el) => el.querySelector('header b')?.textContent === name)!
      .querySelector('.af-tcp-standing')!.textContent
    expect(standing('Taco Tuesday')).toMatch(/Proposed/)
    expect(standing('Run CMC')).toMatch(/Accepted/)
    expect(standing('Hail Murray')).toMatch(/Pending/)
  })

  it('your own offer can be cancelled, not accepted', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, TO_TACO))
    const detail = r.container.querySelector('.af-tcp-detail') as HTMLElement
    expect(within(detail).queryByRole('button', { name: 'Accept trade' })).toBeNull()
    fireEvent.click(within(detail).getByRole('button', { name: 'Cancel offer' }))
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/trades/t-out/cancel'))).toBe(true))
  })

  it('the engine’s refusal is shown, not swallowed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'The trade deadline has passed.' }) })))
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    fireEvent.click(within(r.container.querySelector('.af-tcp-detail') as HTMLElement).getByRole('button', { name: 'Accept trade' }))
    expect((await r.findByRole('alert')).textContent).toBe('The trade deadline has passed.')
  })

  it('a Sleeper offer is read-only: no Accept, but Load into builder and a link to Sleeper', async () => {
    const onLoad = vi.fn()
    const r = renderPanel({ onLoad })
    fireEvent.click(await cardSaying(r, 'Mixon It Up offers'))
    const detail = r.container.querySelector('.af-tcp-detail') as HTMLElement
    expect(within(detail).queryByRole('button', { name: 'Accept trade' })).toBeNull()
    expect(within(detail).getByRole('link', { name: 'Respond on Sleeper' }).getAttribute('href')).toBe('https://sleeper.com/leagues/1')
    fireEvent.click(within(detail).getByRole('button', { name: 'Load into builder' }))
    expect(onLoad).toHaveBeenCalledTimes(1)
  })
})

describe('TradeCenterPanel — "Should I accept?" and what to send back', () => {
  const idea = { move: 'ask_player', added: 'Theo Lindqvist', removed: null, letter: 'C', partnerLetter: 'C', leagueValuePct: 1,
    give: [{ kind: 'player', id: 'i1', name: 'Jahmyr Gibbs' }], get: [{ kind: 'player', id: 'i2', name: 'Puka Nacua' }, { kind: 'player', id: 'i9', name: 'Theo Lindqvist' }] }
  const plan = { partner: 'Gridiron Goons', partnerRosterId: 'r2', note: null, counters: [idea] }
  const other = { team: 'Taco Tuesday', teamId: 'r7', give: { id: 'i1', name: 'Jahmyr Gibbs', position: 'RB', projectedPoints: 15 }, get: { id: 'o2', name: 'Tee Higgins', position: 'WR', projectedPoints: 16 },
    lineupGain: 1, partnerGain: 1, openingFilled: false, leagueValuePct: 1, giveValue: 10, getValue: 11, letter: 'B', partnerLetter: 'C', betterThanOffer: true, reasons: [] }
  const answer = { ok: true, receipt: { tradeAdvice: { action: 'counter', headline: 'Counter the offer', reasons: ['You get 24% less than you give.'], leagueValuePct: -24, you: null, partner: null, counterPlan: plan,
    options: { goal: 'balanced', unit: 'points', period: 'Week 16', note: null, injuries: [], alternatives: [other], waiver: null } } } }
  const asked: unknown[] = []
  beforeEach(() => {
    asked.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
      if (url === '/api/trades/evaluate') { asked.push(JSON.parse(init!.body!)); return { ok: true, status: 200, json: async () => answer } }
      return { ok: false, status: 404, json: async () => ({}) }
    }))
  })

  it('asks about the open offer only when tapped, then opens a counter in the builder as the answer to it', async () => {
    const onCounterIdea = vi.fn()
    const r = renderPanel({ onCounterIdea, onDraftAlternative: vi.fn() })
    fireEvent.click(await cardSaying(r, 'Puka Nacua'))
    expect(asked).toEqual([])
    fireEvent.click(r.getByRole('button', { name: 'Should I accept?' }))
    const ideas = await r.findByTestId('trade-ideas')
    expect(asked).toEqual([{ leagueId: expect.any(String), trade: { kind: 'af', tradeId: 't-in' } }])
    fireEvent.click(within(within(ideas).getByText('Ask Gridiron Goons to add Theo Lindqvist.').closest('li')!).getByRole('button'))
    expect(onCounterIdea).toHaveBeenCalledWith(plan, idea, { tradeId: 't-in', label: 'Gridiron Goons' })
    expect(r.queryByTestId('trade-ideas')).toBeNull()
  })

  it('opens a trade with another team as a new deal', async () => {
    const onDraftAlternative = vi.fn()
    const r = renderPanel({ onCounterIdea: vi.fn(), onDraftAlternative })
    fireEvent.click(await cardSaying(r, 'Puka Nacua'))
    fireEvent.click(r.getByRole('button', { name: 'Should I accept?' }))
    fireEvent.click(within((await r.findByText('Trade with Taco Tuesday instead')).closest('li')!).getByRole('button'))
    expect(onDraftAlternative).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'r7' }))
  })

  it('answers an imported offer on its own platform: no AllFantasy offer is named', async () => {
    const onCounterIdea = vi.fn()
    const r = renderPanel({ onCounterIdea })
    fireEvent.click(await cardSaying(r, 'Baker Mayfield'))
    fireEvent.click(r.getByRole('button', { name: 'Should I accept?' }))
    fireEvent.click(within(await r.findByTestId('trade-ideas')).getAllByRole('button')[0]!)
    expect(asked).toEqual([{ leagueId: expect.any(String), trade: { kind: 'provider', provider: 'sleeper', providerTradeId: 'sl-1' } }])
    expect(onCounterIdea).toHaveBeenCalledWith(plan, idea, null)
  })

  it('is not offered on your own offer, or on a trade with three or more teams', async () => {
    const r = renderPanel()
    fireEvent.click(await cardSaying(r, 'Tee Higgins'))
    expect(r.queryByRole('button', { name: 'Should I accept?' })).toBeNull()
    fireEvent.click(await cardSaying(r, 'C One'))
    expect(r.queryByRole('button', { name: 'Should I accept?' })).toBeNull()
  })
})

describe('TradeCenterPanel — Review: the league vote and commissioner review', () => {
  it('shows the veto meter and sends the viewer’s roster with the vote', async () => {
    const r = renderPanel()
    fireEvent.click(await r.findByRole('tab', { name: /Review/ }))
    const card = await cardSaying(r, OTHERS)
    expect(card.textContent).toMatch(/2 of 6 votes to veto/)
    fireEvent.click(card)
    const detail = r.container.querySelector('.af-tcp-detail') as HTMLElement
    expect(within(detail).getByText(/2 of 6 votes to veto · 1 vote to allow/)).toBeTruthy()
    fireEvent.click(within(detail).getByRole('button', { name: 'Veto' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/trades/t-vote/vote'))?.body).toEqual({ voterRosterId: 'r1', vote: 'veto' }))
  })

  it('a commissioner approves or vetoes through the commissioner route', async () => {
    const r = renderPanel()
    fireEvent.click(await r.findByRole('tab', { name: /Review/ }))
    fireEvent.click(await cardSaying(r, OTHERS, 1))
    fireEvent.click(within(r.container.querySelector('.af-tcp-detail') as HTMLElement).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/trades/t-com/commissioner'))?.body).toEqual({ decision: 'approve' }))
  })
})

describe('TradeCenterPanel — History', () => {
  it('lists settled trades only, with All · Sent · Received · Complete · Rejected', async () => {
    const r = renderPanel()
    fireEvent.click(await r.findByRole('tab', { name: /History/ }))
    const group = await r.findByRole('group', { name: 'Filter trade history' })
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['All', 'Sent', 'Received', 'Complete', 'Rejected'])
    await r.findByText('Done Player')
    expect(r.queryByText('Puka Nacua')).toBeNull()
    fireEvent.click(within(group).getByRole('button', { name: 'Rejected' }))
    await waitFor(() => expect(r.queryByText('Done Player')).toBeNull())
    expect(r.getByText('Declined Player')).toBeTruthy()
  })
})

describe('TradeCenterPanel — pure helpers', () => {
  it('timeLeft reads hours and minutes, days for long ones, and nothing once it has passed', () => {
    const now = Date.parse('2026-11-01T00:00:00.000Z')
    expect(timeLeft('2026-11-01T19:10:00.000Z', now)).toBe('19h 10m')
    expect(timeLeft('2026-11-03T04:00:00.000Z', now)).toBe('2d 4h')
    expect(timeLeft('2026-10-31T00:00:00.000Z', now)).toBeNull()
    expect(timeLeft(null, now)).toBeNull()
  })

  it('cardStatus and teamStanding follow the trade status and acceptedRosterIds', () => {
    expect(cardStatus(INCOMING as never)).toBe('incoming')
    expect(cardStatus(VOTE as never)).toBe('votes')
    expect(cardStatus({ ...INCOMING, status: 'scheduled' } as never)).toBe('processing')
    expect(teamStanding(THREE_WAY as never, 'r3', 'r2')).toBe('accepted')
    expect(teamStanding(THREE_WAY as never, 'r4', 'r2')).toBe('pending')
    expect(teamStanding({ ...THREE_WAY, status: 'awaiting_votes' } as never, 'r4', 'r2')).toBe('accepted')
  })
})

describe('TradeCenterPanel — how the letter has held up (the learning loop, build item 7)', () => {
  const RECORD = {
    season: 2026,
    bench: null,
    pickups: null,
    trades: [{ letter: 'B', n: 25, netPerWeek: -1.3, aheadPct: 36 }],
  }
  const grade = (type: string) => ({
    graded: true, letter: 'B', partnerLetter: 'D', percentDiff: 8, getValue: 5400, giveValue: 5000,
    basis: 'Redraft · 12 teams · PPR', lines: [], moves: [], leagueType: { type, label: type, source: 'platform' },
  })
  const own = (letter: string, partnerLetter: string) => ({ graded: true, letter, partnerLetter, label: 'x', giveValue: 5000, getValue: 5400 })
  const withGrade = (type: string) => ({
    ...INCOMING, leagueGrade: grade(type), leagueGradeSide: 'viewer',
    dealGrades: { teams: [{ rosterId: 'r1', grade: own('B', 'D') }, { rosterId: 'r2', grade: own('D', 'B') }] },
  })
  const yourLetter = async (r: ReturnType<typeof render>) => (await r.findByTestId('team-letters')).querySelector('[data-viewer] .af-trp-letter')!.textContent

  beforeEach(async () => {
    const { __resetAdviceRecordForTests } = await import('@/components/core-app/useAdviceRecord')
    __resetAdviceRecordForTests()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push({ url: String(url), method: 'GET', body: null })
      if (String(url) === '/api/advice-record') return { ok: true, status: 200, json: async () => ({ record: RECORD }) }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }))
  })

  it('an NFL redraft grade says how deals graded that letter have scored, and warns when they have not held up', async () => {
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withGrade('redraft')] } })
    const r = renderPanel({ sport: 'NFL' })
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    const line = await r.findByTestId('tcp-grade-record')
    expect(line.textContent).toBe(
      'How B grades have held up: across 25 graded redraft trades, the team we graded B scored 1.3 PPR a week less than the players it gave up (ahead in 36%). This letter has not held up so far, so weigh it with care.',
    )
    expect(line.getAttribute('data-verdict')).toBe('not_held_up')
  })

  it('a dynasty grade, or another sport, carries no line — the ledger grades NFL redraft deals only', async () => {
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withGrade('dynasty')] } })
    const r = renderPanel({ sport: 'NFL' })
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    expect(await yourLetter(r)).toBe('B')
    await waitFor(() => expect(calls.some((c) => c.url === '/api/advice-record')).toBe(true))
    expect(r.queryByTestId('tcp-grade-record')).toBeNull()
    cleanup()

    calls = []
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withGrade('redraft')] } })
    const nba = renderPanel({ sport: 'NBA' })
    fireEvent.click(await cardSaying(nba, FROM_GOONS))
    expect(await yourLetter(nba)).toBe('B')
    expect(nba.queryByTestId('tcp-grade-record')).toBeNull()
    expect(calls.some((c) => c.url === '/api/advice-record')).toBe(false)
  })

  it('Trade OS 2026-11-21: says how sure the letter is, beside the grade, and the grade itself is unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push({ url: String(url), method: 'GET', body: null })
      if (String(url) === '/api/advice-record') {
        return { ok: true, status: 200, json: async () => ({ record: { ...RECORD, tradeConfidence: { B: { heldRate: 0.48, decided: 31 } } } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    }))
    fetchTradesPanel.mockResolvedValue({ ok: true, data: { ...DATA, activeTrades: [withGrade('redraft')] } })
    const r = renderPanel({ sport: 'NFL' })
    fireEvent.click(await cardSaying(r, FROM_GOONS))
    const line = await r.findByTestId('tcp-grade-confidence')
    expect(line.textContent).toBe(
      'How sure this B is: Low. About 48% of our B grades on redraft trades have held up (31 decided, recent ones weighted more). Treat this deal as closer than the letter suggests.',
    )
    expect(line.getAttribute('data-level')).toBe('low')
    expect(await yourLetter(r)).toBe('B')
  })
})
