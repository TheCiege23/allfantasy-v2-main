/**
 * The whole-lineup optimizer (lib/core-app/lineupOptimizer.ts). The case that justifies it: the bench
 * check would offer one bench WR at two slots and the gains would add up to more than the week holds.
 */
import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/my-team',
  useSearchParams: () => new URLSearchParams(),
}))

import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'
import { MyTeam } from '@/components/core-app/screens/MyTeam'
import type { LineupPlayer, LineupSlot, MyTeamData } from '@/lib/core-app/myTeam'

const NOW = new Date('2026-11-08T17:00:00Z')
const LATER = new Date('2026-11-08T21:25:00Z')
const EARLIER = new Date('2026-11-08T13:00:00Z')

function player(id: string, position: string, proj: number | null, extra: Partial<LineupPlayer> = {}): LineupPlayer {
  return {
    sleeperId: id,
    name: id,
    position,
    team: null,
    sport: 'NFL',
    imageUrl: null,
    gameContext: null,
    kickoff: LATER,
    preseason: false,
    venue: null,
    injuryStatus: null,
    ruledOut: false,
    afProjectedPoints: proj,
    indoors: null,
    market: null,
    weather: null,
    onBye: false,
    projectedPoints: proj,
    ...extra,
  }
}

function slot(label: string, p: LineupPlayer | null): LineupSlot {
  return { slotLabel: label, benchCheck: null, player: p, empty: p == null, unresolvedId: null }
}

describe('optimizeLineup', () => {
  it('counts a bench player once, where pairwise bench checks would count him twice', () => {
    const starters = [slot('WR', player('wr-start', 'WR', 10)), slot('FLEX', player('rb-flex', 'RB', 9))]
    const bench = [player('wr-bench', 'WR', 20), player('rb-bench', 'RB', 12)]
    const r = optimizeLineup({ starters, bench, sport: 'NFL', now: NOW })
    expect(r?.state).toBe('improve')
    if (r?.state !== 'improve') return
    // Best is WR 20 + RB 12 = 32 against 19 now: +13, not the +21 two independent swaps would claim.
    expect(r.currentTotal).toBe(19)
    expect(r.bestTotal).toBe(32)
    expect(r.gain).toBe(13)
    const ins = r.changes.map((c) => c.inName)
    expect(new Set(ins).size).toBe(ins.length)
    expect(ins.sort()).toEqual(['rb-bench', 'wr-bench'])
    expect(r.verdict).toBe('swap')
  })

  it('basketball: two point guards can hold different seats, because each man’s own list decides', () => {
    const hoops = (id: string, position: string, proj: number, eligibleSlots?: string[]) => player(id, position, proj, { sport: 'NBA', ...(eligibleSlots ? { eligibleSlots } : {}) })
    const starters = [slot('PG', hoops('pg-start', 'PG', 30, ['PG', 'G'])), slot('SG', hoops('sg-start', 'SG', 12, ['SG', 'G']))]
    const pointOnly = hoops('point-only', 'PG', 28, ['PG', 'G'])
    const both = hoops('combo', 'PG', 20, ['PG', 'SG', 'G'])
    // The better projection may not start at shooting guard. The combo guard may.
    const r = optimizeLineup({ starters, bench: [pointOnly, both], sport: 'NBA', now: NOW })
    expect(r?.state === 'improve' ? r.changes.map((c) => `${c.slotLabel}: ${c.inName} for ${c.outName}`) : r?.state).toEqual(['SG: combo for sg-start'])
    // With no list, his position decides, and neither point guard fits.
    expect(optimizeLineup({ starters, bench: [hoops('point-only', 'PG', 28), hoops('combo', 'PG', 20)], sport: 'NBA', now: NOW })?.state).not.toBe('improve')
  })

  it('hockey and baseball: a better winger or first baseman on the bench is found at all', () => {
    const man = (sport: string, id: string, position: string, proj: number) => player(id, position, proj, { sport })
    for (const [sport, seat, position] of [['NHL', 'LW', 'LW'], ['NHL', 'W', 'RW'], ['MLB', '1B', '1B'], ['MLB', 'SP', 'P']] as const) {
      const r = optimizeLineup({ starters: [slot(seat, man(sport, 'cold', position, 5))], bench: [man(sport, 'hot', position, 15)], sport, now: NOW })
      expect([seat, r?.state]).toEqual([seat, 'improve'])
    }
  })

  it('keeps a starter who stays in his own seat instead of shuffling him', () => {
    const starters = [slot('RB', player('rb1', 'RB', 15)), slot('FLEX', player('wr-flex', 'WR', 6))]
    const bench = [player('rb2', 'RB', 11)]
    const r = optimizeLineup({ starters, bench, sport: 'NFL', now: NOW })
    expect(r?.state).toBe('improve')
    if (r?.state !== 'improve') return
    expect(r.changes).toEqual([
      expect.objectContaining({ slotIndex: 1, slotLabel: 'FLEX', outName: 'wr-flex', inName: 'rb2' }),
    ])
  })

  it('leaves a starter whose game has kicked off exactly where he is', () => {
    const starters = [slot('WR', player('wr-locked', 'WR', 3, { kickoff: EARLIER })), slot('FLEX', player('rb', 'RB', 8))]
    const bench = [player('wr-bench', 'WR', 14)]
    const r = optimizeLineup({ starters, bench, sport: 'NFL', now: NOW })
    expect(r?.state).toBe('improve')
    if (r?.state !== 'improve') return
    expect(r.lockedSeats).toBe(1)
    expect(r.changes.map((c) => c.slotLabel)).toEqual(['FLEX'])
    expect(r.changes[0].outName).toBe('rb')
  })

  it('refuses when an open starter has no projection — null is not zero', () => {
    const starters = [slot('WR', player('wr-unpriced', 'WR', null)), slot('RB', player('rb', 'RB', 8))]
    expect(optimizeLineup({ starters, bench: [player('wr-bench', 'WR', 14)], sport: 'NFL', now: NOW })).toBeNull()
  })

  it('scores a starter on bye at zero and fills his seat', () => {
    const starters = [slot('WR', player('wr-bye', 'WR', 12, { onBye: true }))]
    const r = optimizeLineup({ starters, bench: [player('wr-bench', 'WR', 7)], sport: 'NFL', now: NOW })
    expect(r?.state).toBe('improve')
    if (r?.state !== 'improve') return
    expect(r.gain).toBe(7)
    expect(r.verdict).toBe('swap')
  })

  it('fills an empty seat and says so', () => {
    const r = optimizeLineup({ starters: [slot('TE', null)], bench: [player('te', 'TE', 4)], sport: 'NFL', now: NOW })
    expect(r?.state).toBe('improve')
    if (r?.state !== 'improve') return
    expect(r.changes[0]).toEqual(expect.objectContaining({ outName: null, inName: 'te' }))
  })

  it('reports an already-best lineup, and a sub-2-point gain as close', () => {
    const optimal = optimizeLineup({ starters: [slot('QB', player('qb', 'QB', 20))], bench: [player('qb2', 'QB', 15)], sport: 'NFL', now: NOW })
    expect(optimal).toEqual({ state: 'optimal', currentTotal: 20, lockedSeats: 0 })
    const close = optimizeLineup({ starters: [slot('QB', player('qb', 'QB', 20))], bench: [player('qb2', 'QB', 21)], sport: 'NFL', now: NOW })
    expect(close?.state === 'improve' && close.verdict).toBe('close')
  })

  it('never answers for best ball, where the platform sets the lineup', () => {
    expect(optimizeLineup({ starters: [slot('WR', player('a', 'WR', 1))], bench: [player('b', 'WR', 9)], bestBall: true, now: NOW })).toBeNull()
  })
})

function screen(starters: LineupSlot[], optimizer: MyTeamData['lineupOptimizer'], over: Partial<MyTeamData> = {}): MyTeamData {
  return {
    league: { id: 'l1', name: 'Its gonna be Maye 26', platform: 'sleeper', format: 'redraft', sourceLink: { href: 'https://example.test/lineup', label: 'Sleeper' } },
    team: { available: false, reason: 'n/a' },
    starters: { available: true, data: starters },
    lineupOptimizer: optimizer,
    bench: { available: false, reason: 'none' },
    ir: { available: false, reason: 'none' },
    taxi: { available: false, reason: 'none' },
    lock: { available: false, reason: 'n/a' },
    projections: { available: false, reason: 'n/a' },
    projectionBasis: { notes: [], scoringKnown: false },
    nextMatchup: { available: false, reason: 'n/a' },
    upcomingByes: [],
    rosterGrade: { available: false, reason: 'n/a' },
    liveScore: { available: false, reason: 'n/a' },
    ...over,
  } as unknown as MyTeamData
}

describe('the Best lineup card', () => {
  const starters = [slot('WR', player('wr-start', 'WR', 10)), slot('FLEX', player('rb-flex', 'RB', 9))]
  const bench = [player('wr-bench', 'WR', 20), player('rb-bench', 'RB', 12)]

  it('shows the gain once and one step per start, with the platform link', () => {
    const result = optimizeLineup({ starters, bench, sport: 'NFL', now: NOW })
    const { container } = render(<MyTeam data={screen(starters, result)} />)
    const card = container.querySelector('[data-testid="mt-optimizer"]')!
    expect(card.textContent).toContain('19.0 now → 32.0 projected+13.0')
    // Two seats change: two players start and the two they replace sit.
    expect(card.querySelectorAll('[data-kind="start"]')).toHaveLength(2)
    expect(card.querySelectorAll('[data-kind="sit"]')).toHaveLength(2)
    expect(card.querySelector('a.af-plan-go')?.getAttribute('href')).toBe('https://example.test/lineup')
  })

  it('removes the recommendation and bench strip at kickoff without a refresh or write', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const incoming = player('Quick', 'WR', 20, { kickoff: new Date(NOW.getTime() + 1000) })
    const active = [{ ...starters[0]!, benchCheck: {
      verdict: 'swap' as const, benchName: incoming.name, benchId: incoming.sleeperId, benchProjected: 20,
      starterName: 'wr-start', starterProjected: 10,
    } }]
    const data = screen(active, optimizeLineup({ starters: active, bench: [incoming], now: NOW }), {
      bench: { available: true, data: [incoming] }, lineupReadAt: NOW.getTime(),
    })
    const r = render(<MyTeam data={data} />)
    try {
      const card = () => r.getByTestId('mt-optimizer')
      expect(card().textContent).toContain('Quick')
      expect(card().textContent).toContain('League scoring')
      expect(card().textContent).toContain('Roster checked')
      expect(card().querySelector('.af-plan-swap')).toBeNull()
      expect(r.container.querySelector('#lineup-player-Quick [data-testid=mt-plan-tag]')).not.toBeNull()
      act(() => { vi.advanceTimersByTime(1000) })
      expect(card().getAttribute('data-state')).toBe('set')
      expect(card().textContent).not.toContain('Quick')
      expect(r.container.querySelector('[data-testid=mt-plan-tag]')).toBeNull()
    } finally {
      r.unmount()
      vi.useRealTimers()
    }
  })

  it('shows why a total is withheld when every starter is locked or has missing evidence', () => {
    const d = (p: LineupPlayer) => screen([slot('WR', p)], null, { lineupReadAt: NOW.getTime() })
    const r = render(<MyTeam data={d(player('Early', 'WR', 12, { kickoff: EARLIER }))} />)
    expect(r.getByTestId('mt-optimizer-held').textContent).toContain('Every starter')
    r.rerender(<MyTeam data={d(player('Waiting', 'WR', null, { kickoff: null }))} />)
    expect(r.getByTestId('mt-optimizer-held').textContent).toContain('No league projection for Waiting')
    r.unmount()
  })

  it('shows the shared pair decision, clears a stale confirmation and sends only on the final tap', async () => {
    const kickoff = new Date('2099-12-20T15:00:00Z')
    const active = [slot('WR', player('Starter', 'WR', 9, { kickoff }))]
    const backups = [player('Jordan', 'WR', 15, { kickoff }), player('Sam', 'WR', 5, { kickoff })]
    const data = screen(active, optimizeLineup({ starters: active, bench: backups, now: NOW }), {
      lineupReadAt: NOW.getTime(), bench: { available: true, data: backups },
      nativeLineup: { rosterId: 'r1', starterIds: ['starter-id'], benchIds: { Jordan: 'j-id', Sam: 's-id' }, week: 10 },
    })
    const writes: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/leagues/roster/save') writes.push(JSON.parse(String(init?.body)))
      return { ok: true, json: async () => ({ ok: true, alerts: [] }) }
    }))
    const r = render(<MyTeam data={data} />)
    try {
      const view = within(r.container)
      fireEvent.click(view.getByText('Compare two players'))
      const select = view.getByLabelText('Eligible bench player')
      fireEvent.change(select, { target: { value: 'Jordan' } })
      expect(view.getByTestId('lineup-pair-verdict').textContent).toBe('Start Jordan')
      fireEvent.click(view.getByText('Review lineup change'))
      expect(view.getByText('Save Jordan in WR')).toBeTruthy()
      fireEvent.change(select, { target: { value: 'Sam' } })
      expect(view.getByTestId('lineup-pair-verdict').textContent).toContain('uses other players')
      expect(view.queryByText('Save Jordan in WR')).toBeNull()
      fireEvent.change(select, { target: { value: 'Jordan' } })
      fireEvent.click(view.getByText('Review lineup change'))
      expect(writes).toEqual([])
      await act(async () => { fireEvent.click(view.getByText('Save Jordan in WR')) })
      expect(writes).toEqual([{ leagueId: 'l1', rosterId: 'r1', starterSwap: { slotIndex: 0, candidateId: 'j-id' },
        expectedStarters: ['starter-id'], week: 10 }])
    } finally {
      r.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('is absent in best ball', () => {
    const { container } = render(<MyTeam data={screen(starters, optimizeLineup({ starters, bench, now: NOW }), { bestBall: true })} />)
    expect(container.querySelector('[data-testid="mt-optimizer"]')).toBeNull()
  })
})
