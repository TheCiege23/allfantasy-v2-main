/**
 * What a manager sees and taps: three ideas under the verdict, in plain sentences with both letters, each opening in
 * the builder with exactly the assets it named.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('server-only', () => ({}))

import { TradeAdvicePanel } from '@/components/trades/TradeAdvicePanel'
import { TradeIdeas } from '@/components/trades/TradeIdeas'
import type { TradeOption } from '@/components/trades/TradeOptionsPanel'
import { counterIdeaToPickedAssets } from '@/components/core-app/screens/TradePartnerSuggestions'
import type { TradeAdvice, TradeCounterIdea, TradeCounterPlan } from '@/lib/decision-os/trade/tradeAdvice'

afterEach(cleanup)

const vale = { kind: 'player' as const, id: 'p-vale', name: 'Marcus Vale' }
const vance = { kind: 'player' as const, id: 'p-vance', name: 'Parker Vance' }
const idea = (over: Partial<TradeCounterIdea> = {}): TradeCounterIdea => ({
  move: 'ask_player', added: 'Theo Lindqvist', removed: null, letter: 'B', partnerLetter: 'C', leagueValuePct: 4,
  give: [vale], get: [vance, { kind: 'player', id: 'p-theo', name: 'Theo Lindqvist' }], ...over,
})
const plan = (counters: TradeCounterIdea[], note: TradeCounterPlan['note'] = null): TradeCounterPlan => ({ partner: 'Night Shift', partnerRosterId: 'R-them', note, counters })
const option = (team: string): TradeOption => ({
  team, teamId: team, give: { id: 'p-vale', name: 'Marcus Vale', position: 'RB' }, get: { id: `${team}-x`, name: `${team} Star`, position: 'WR' },
  lineupGain: 2, partnerGain: 1, openingFilled: false, leagueValuePct: 1, giveValue: 100, getValue: 101, betterThanOffer: false, reasons: [], letter: 'B', partnerLetter: 'C',
} as unknown as TradeOption)

describe('three ideas under the verdict', () => {
  it('says each counter in a sentence, what moves both ways, and a letter for each team', () => {
    const onCounter = vi.fn()
    const p = plan([idea()], { kind: 'fewer' })
    render(<TradeIdeas plan={p} others={[option('Kings'), option('Bears'), option('Foxes')]} onCounter={onCounter} onDraft={vi.fn()} />)
    const cards = within(screen.getByTestId('trade-ideas')).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(cards).toEqual(['Ask Night Shift to add Theo Lindqvist.', 'Trade with Kings instead', 'Trade with Bears instead'])
    const first = screen.getByText('Ask Night Shift to add Theo Lindqvist.').closest('li')!
    expect(within(first).getByTestId('trade-sentence').textContent).toBe('You offer Marcus Vale for Night Shift’s Parker Vance and Theo Lindqvist.')
    expect(within(first).getByTestId('team-letters').textContent).toMatch(/For youB.*For themC/)
    fireEvent.click(within(first).getByRole('button', { name: 'Open in the trade builder' }))
    expect(onCounter).toHaveBeenCalledWith(p, p.counters[0])
  })

  it('shows three counters and no other team when there are three', () => {
    render(<TradeIdeas plan={plan([idea(), idea({ move: 'ask_faab', added: '$12 FAAB' }), idea({ move: 'keep', added: null, removed: 'Marcus Vale' })])} others={[option('Kings')]} />)
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Ask Night Shift to add Theo Lindqvist.', 'Ask Night Shift to add $12 FAAB.', 'Keep Marcus Vale and leave the rest as it is.'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says once that the salary cap was not checked, and only when there is something to send', () => {
    const line = 'This league’s player contracts are not saved here, so the salary cap was not checked. Check it before you send.'
    const view = render(<TradeIdeas plan={{ ...plan([idea(), idea({ move: 'ask_faab', added: '$12 FAAB' })]), capUnchecked: true }} others={[]} />)
    expect(screen.getAllByText(line)).toHaveLength(1)
    view.rerender(<TradeIdeas plan={{ ...plan([], { kind: 'none' }), capUnchecked: true }} others={[]} />)
    expect(screen.queryByText(line)).toBeNull()
  })

  it('says on the card when a counter means dropping somebody', () => {
    render(<TradeIdeas plan={plan([idea({ drops: 1 }), idea({ move: 'ask_faab', added: '$12 FAAB' })])} others={[]} />)
    const drop = screen.getAllByText('Your roster is full, so you would drop 1 player.')
    expect(drop).toHaveLength(1)
    expect(drop[0]!.closest('li')!.textContent).toContain('Ask Night Shift to add Theo Lindqvist.')
  })

  it('says there is nothing to ask for when the offer already works, and still shows other trades', () => {
    render(<TradeIdeas plan={plan([], { kind: 'works' })} others={[option('Kings')]} />)
    expect(screen.getByText('This offer already works for you, so there is nothing to ask for.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Other trades to try')
  })

  it('on a trade you are building, words each card as a change to it and names who would have to drop', () => {
    const onCounter = vi.fn()
    const p: TradeCounterPlan = { ...plan([idea({ move: 'add_player', drops: 1 }), idea({ move: 'add_pick', added: '2027 round 2 pick' }), idea({ move: 'let_keep', added: null, removed: 'Parker Vance' })]), helps: 'them' }
    render(<TradeIdeas plan={p} others={[]} onCounter={onCounter} />)
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Changes you could make')
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Add Theo Lindqvist to what you send.', 'Add your 2027 round 2 pick to what you send.', 'Let Night Shift keep Parker Vance and leave the rest as it is.'])
    expect(screen.getByText('Night Shift has a full roster, so they would drop 1 player.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Use this change' })[0]!)
    expect(onCounter).toHaveBeenCalledWith(p, p.counters[0])
  })

  it('says there is nothing to fix when both teams already come out fine', () => {
    render(<TradeIdeas plan={{ ...plan([], { kind: 'fair' }), helps: 'you' }} others={[]} />)
    expect(screen.getByText('Both teams come out at a C or better, so there is nothing to fix.')).toBeTruthy()
  })

  it('opens another team’s trade as a new deal, not as an answer to this offer', () => {
    const onDraft = vi.fn(), onCounter = vi.fn()
    render(<TradeIdeas plan={plan([], { kind: 'none' })} others={[option('Kings')]} onDraft={onDraft} onCounter={onCounter} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onDraft).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'Kings' }))
    expect(onCounter).not.toHaveBeenCalled()
  })

  it('puts the ideas right under the verdict and folds the long comparison away', () => {
    const advice = { action: 'counter', headline: 'Counter the offer', reasons: ['You get 24% less than you give.'], leagueValuePct: -24, you: null, partner: null, counterPlan: plan([idea()]),
      options: { goal: 'balanced', unit: 'points', period: 'Week 16', note: null, injuries: [], alternatives: [option('Kings')], waiver: null } } as unknown as TradeAdvice
    render(<TradeAdvicePanel advice={advice} />)
    const panel = screen.getByTestId('trade-decision-advice')
    expect([...panel.children].map((child) => child.className).indexOf('af-trp-ideas')).toBe(2)
    const more = screen.getByText('Compare more options').closest('details')!
    expect(more.open).toBe(false)
    expect(within(more).getByLabelText('Trade and waiver alternatives')).toBeTruthy()
  })
})

describe('opening a counter in the builder', () => {
  const roster = (rosterId: string, players: string[], picks: Array<{ pickId: string; season: number; round: number }>) => ({ rosterId,
    players: players.map((id) => ({ id, name: id, position: 'WR', team: null, value: 1, imageUrl: null })),
    picks: picks.map((pick) => ({ ...pick, label: `${pick.season} R${pick.round}`, value: 1, itemType: 'future_pick' })) }) as never
  const mine = roster('R-me', ['p-vale'], [])
  const pick = (over: object) => ({ kind: 'pick' as const, id: null, name: '2027 round 2 pick', season: 2027, round: 2, originalRosterId: null, ...over })

  it('rebuilds players, picks and FAAB on the side each belongs to', () => {
    const theirs = roster('R-them', ['p-vance'], [{ pickId: 'fdp:2027:2:R-them', season: 2027, round: 2 }])
    const out = counterIdeaToPickedAssets({ give: [vale], get: [vance, pick({ originalRosterId: 'R-them' }), { kind: 'faab', name: '$12 FAAB', amount: 12 }] }, mine, theirs)
    expect(out.dropped).toEqual([])
    expect(out.give).toEqual([expect.objectContaining({ kind: 'player', playerId: 'p-vale' })])
    expect(out.get).toEqual([expect.objectContaining({ kind: 'player', playerId: 'p-vance' }), expect.objectContaining({ kind: 'pick', year: 2027, round: 2 }), { kind: 'faab', amount: 12 }])
  })

  it('finds the right one of two same-round picks, by saved id or by first owner', () => {
    const theirs = roster('R-them', [], [{ pickId: 'x:row-a', season: 2027, round: 2 }, { pickId: 'fdp:2027:2:R-kings', season: 2027, round: 2 }])
    const id = (asset: object) => (counterIdeaToPickedAssets({ give: [], get: [pick(asset)] }, mine, theirs).get[0] as { pickId?: string })?.pickId
    expect(id({ id: 'row-a' })).toBe('x:row-a')
    expect(id({ originalRosterId: 'R-kings' })).toBe('fdp:2027:2:R-kings')
  })

  it('names what it cannot find instead of guessing or leaving it out quietly', () => {
    const theirs = roster('R-them', [], [{ pickId: 'a', season: 2027, round: 2 }, { pickId: 'b', season: 2027, round: 2 }])
    const out = counterIdeaToPickedAssets({ give: [vale], get: [pick({}), vance] }, mine, theirs)
    expect(out.get).toEqual([])
    expect(out.dropped).toEqual(['2027 round 2 pick', 'Parker Vance'])
  })
})
