// @vitest-environment jsdom
/**
 * A Devy or C2C startup auction fills pro spots AND college seats, and the engine refuses a player for a full side
 * (lib/live-draft-engine/auction/auctionSeatSides.ts). The room shows both counts before anyone acts and offers no
 * button the engine would refuse. Every other auction shows exactly what it did: each block below ends with that control.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: 'en', t: (k: string) => k }),
  useLanguage: () => ({ language: 'en', t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { AuctionBidDock, AuctionSpotlightPanel, AuctionTeamsPanel, type AuctionSpotlightPanelProps } from '@/components/app/draft-room/AuctionSpotlightPanel'
import { SleeperPoolTable } from '@/components/app/draft-room/SleeperPoolTable'
import { buildAuctionTeamLines } from '@/lib/draft-room/auctionTeamLines'
import { pickIsCollege, poolPlayerSide } from '@/lib/draft-room/draftSides'
import { auctionBoardOf, auctionSeatSidesView, type AuctionSeatSides } from '@/lib/live-draft-engine/auction/auctionSeatSides'
import type { AuctionSessionSnapshot, DraftPickSnapshot } from '@/lib/live-draft-engine/types'

afterEach(cleanup)

const ROUNDS = 5
const SIDES: AuctionSeatSides = { sport: 'NFL', limits: { pro: 3, college: 2 }, collegeAsset: 'devy_pick' }
const order = [
  { slot: 1, rosterId: 'r1', displayName: 'Alpha' },
  { slot: 2, rosterId: 'r2', displayName: 'Beta' },
]
const wins = (rosterId: string, pro: number, college: number) =>
  Array.from({ length: pro + college }, (_, i) => ({ id: `${rosterId}-${i}`, overall: i + 1, round: 1, slot: 1, rosterId, playerName: `${rosterId} ${i}`, position: 'RB', assetType: i < pro ? 'player' : 'devy_pick' })) as unknown as DraftPickSnapshot[]

type Lot = 'player' | 'devy_pick' | null
/** The viewer is r1. `merged: false` is the same auction without the two sides, as the server sends every other one. */
function panel(input: { picks: DraftPickSnapshot[]; lot: Lot; nominator?: 0 | 1; merged?: boolean; queue?: AuctionSpotlightPanelProps['queue'] }): AuctionSpotlightPanelProps {
  const nominatorIndex = input.nominator ?? 0
  const nomination = input.lot ? { playerName: 'Block Player', position: 'RB', team: 'ATL', assetType: input.lot } : null
  const seatSides = input.merged === false ? null : auctionSeatSidesView(SIDES, auctionBoardOf({ rounds: ROUNDS, picks: input.picks }), order.map((o) => o.rosterId), order[nominatorIndex].rosterId, nomination)
  return {
    auction: {
      draftType: 'auction',
      budgetPerTeam: 200,
      budgets: { r1: 150, r2: 150 },
      minBidIncrement: 1,
      nominationOrder: order,
      ...(seatSides ? { seatSides } : {}),
      auctionState: { nominationOrderIndex: nominatorIndex, currentNomination: nomination, currentBid: 10, currentBidderRosterId: nomination ? 'r2' : null, bidTimerEndAt: null, minNextBid: 11 },
    } as AuctionSessionSnapshot,
    currentUserRosterId: 'r1',
    isCommissioner: false,
    onNominate: vi.fn(),
    onBid: vi.fn(),
    onResolve: vi.fn(),
    timerRemainingSeconds: 20,
    timerStatus: 'running',
    rosterSize: ROUNDS,
    picks: input.picks,
    leagueId: null,
    queue: input.queue,
  }
}
const enabledBids = () => screen.queryAllByRole('button').filter((b) => /bid|\+\$|\$\d/i.test(b.textContent ?? '') && !(b as HTMLButtonElement).disabled)

describe('the two counts', () => {
  it('🛑 the viewer reads both before acting, and every team shows both', () => {
    const props = panel({ picks: [...wins('r1', 0, 1), ...wins('r2', 2, 0)], lot: 'player' })
    render(<AuctionSpotlightPanel {...props} />)
    expect(screen.getByTestId('auction-viewer-sides').textContent).toBe('Pro 3 left, College 1 left')
    cleanup()
    const { container } = render(<AuctionTeamsPanel {...props} />)
    expect(container.textContent).toContain('Pro 3 · College 1')
    expect(container.textContent).toContain('Pro 1 · College 2')
  })
  it('says the total too only when the two counts do not add up to it', () => {
    // One spot left in all, and either side could take it.
    const short = panel({ picks: wins('r1', 2, 1), lot: 'player' })
    render(<AuctionSpotlightPanel {...short} rosterSize={ROUNDS} />)
    const line = screen.getByTestId('auction-viewer-sides').parentElement!.parentElement!
    expect(line.textContent).toContain('Pro 1 left, College 1 left')
    expect(line.textContent).not.toMatch(/2 spots/)
    cleanup()
    render(<AuctionSpotlightPanel {...short} rosterSize={ROUNDS - 1} />)
    expect(screen.getByTestId('auction-viewer-sides').parentElement!.parentElement!.textContent).toMatch(/1 spot/)
  })
  it('control: any other auction shows its one count, as before', () => {
    const props = panel({ picks: wins('r1', 1, 0), lot: 'player', merged: false })
    const { container } = render(<AuctionSpotlightPanel {...props} />)
    expect(screen.queryByTestId('auction-viewer-sides')).toBeNull()
    expect(container.textContent).toMatch(/4 spots/)
    expect(buildAuctionTeamLines({ auction: props.auction, rosterSize: ROUNDS, picks: props.picks })[0].sides).toBeNull()
  })
})

describe('bidding on a player whose side is full', () => {
  const full = () => panel({ picks: wins('r1', 0, 2), lot: 'devy_pick', nominator: 1 })
  it('🛑 the bid is off with the reason, on the stage and in the phone dock', () => {
    const props = full()
    render(<AuctionSpotlightPanel {...props} />)
    const stage = screen.getByTestId('auction-bid-side-full')
    expect(within(stage).getByRole('status').textContent).toBe('Your college seats are full.')
    expect((within(stage).getByRole('button') as HTMLButtonElement).disabled).toBe(true)
    expect(enabledBids()).toEqual([])
    cleanup()
    render(<AuctionBidDock {...props} />)
    const dock = screen.getByTestId('auction-dock-side-full')
    expect(dock.textContent).toContain('Your college seats are full.')
    expect((within(dock).getByRole('button') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(dock).getByRole('button'))
    expect(props.onBid).not.toHaveBeenCalled()
  })
  it('a player on the other side can still be bid on', () => {
    const props = panel({ picks: wins('r1', 0, 2), lot: 'player', nominator: 1 })
    render(<AuctionBidDock {...props} />)
    expect(screen.queryByTestId('auction-dock-side-full')).toBeNull()
    expect(enabledBids().length).toBeGreaterThan(0)
  })
  it('control: the same board in any other auction can be bid on', () => {
    render(<AuctionBidDock {...panel({ picks: wins('r1', 0, 2), lot: 'devy_pick', nominator: 1, merged: false })} />)
    expect(screen.queryByTestId('auction-dock-side-full')).toBeNull()
    expect(enabledBids().length).toBeGreaterThan(0)
  })
})

describe('nominating when a side is full', () => {
  const queue = [
    { playerName: 'Queued Pro', position: 'RB', side: 'pro' as const },
    { playerName: 'Queued Prospect', position: 'WR', side: 'college' as const },
    { playerName: 'Not Listed', position: 'QB' },
  ]
  it('🛑 says which side is full and which to name, and the queue offers only the open one', () => {
    const { container } = render(<AuctionSpotlightPanel {...panel({ picks: wins('r1', 3, 0), lot: null, queue })} />)
    expect(screen.getByTestId('auction-nominate-side-full').textContent).toBe('Your pro spots are full. Nominate a college player.')
    expect(container.textContent).not.toContain('Queued Pro ')
    expect(container.textContent).toContain('Queued Prospect')
    // A player the pool no longer lists has no known side, so he stays and the engine decides.
    expect(container.textContent).toContain('Not Listed')
    expect(screen.queryByText('Queued Pro')).toBeNull()
  })
  it('a finished team is told every spot on that side is taken', () => {
    render(<AuctionSpotlightPanel {...panel({ picks: [...wins('r1', 3, 2), ...wins('r2', 3, 0)], lot: null, queue })} />)
    expect(screen.getByTestId('auction-nominate-side-full').textContent).toBe('Every pro spot is full. Nominate a college player.')
  })
  it('control: with room on both sides, or in any other auction, the whole queue is offered and nothing is said', () => {
    for (const props of [panel({ picks: [], lot: null, queue }), panel({ picks: wins('r1', 3, 0), lot: null, queue, merged: false })]) {
      const { container } = render(<AuctionSpotlightPanel {...props} />)
      expect(screen.queryByTestId('auction-nominate-side-full')).toBeNull()
      for (const q of queue) expect(container.textContent).toContain(q.playerName)
      cleanup()
    }
  })
})

describe('the player table', () => {
  const rows = [
    { id: 'p', name: 'Pool Pro', position: 'RB', team: 'ATL', poolType: 'pro' as const },
    { id: 'c', name: 'Pool Prospect', position: 'WR', team: 'UGA', poolType: 'college' as const, isDevy: true },
  ]
  const onNominateRequest = vi.fn()
  const table = (auctionSides: React.ComponentProps<typeof SleeperPoolTable>['auctionSides']) =>
    render(
      <SleeperPoolTable
        filtered={rows as never}
        draftedNames={new Set()}
        selectedPlayer={null}
        isPlayerDrafted={() => false}
        disableVirtualization
        canDraft={false}
        canNominate
        useAiAdp={false}
        draftSport="NFL"
        onDraftRequest={vi.fn()}
        onNominateRequest={onNominateRequest}
        auctionSides={auctionSides}
        onAddToQueue={vi.fn()}
        onPlayerSelect={vi.fn()}
        scrollRef={{ current: null }}
        compareAnchor={null}
      />,
    )
  it('🛑 a full side has a disabled button with a short reason, the other side still nominates', () => {
    const { container } = table({ next: 'college', blocked: { pro: { label: 'Pro full', reason: 'Your pro spots are full.' } } })
    const off = container.querySelectorAll('[data-testid$="-nominate-full"]')
    expect([...off].map((b) => [b.textContent, b.getAttribute('title'), (b as HTMLButtonElement).disabled])).toEqual([['Pro full', 'Your pro spots are full.', true]])
    const on = container.querySelectorAll('[data-testid$="-nominate"]')
    expect(on).toHaveLength(1)
    fireEvent.click(on[0])
    expect(onNominateRequest).toHaveBeenCalledWith(expect.objectContaining({ name: 'Pool Prospect' }))
  })
  it('control: any other auction nominates from every row', () => {
    const { container } = table(null)
    expect(container.querySelectorAll('[data-testid$="-nominate-full"]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-testid$="-nominate"]')).toHaveLength(2)
  })
})

describe('which side a player is on in the room', () => {
  it('reads the pool marks', () => {
    expect(poolPlayerSide({ poolType: 'college' })).toBe('college')
    expect(poolPlayerSide({ isDevy: true })).toBe('college')
    // A former devy who has turned pro is a pro.
    expect(poolPlayerSide({ isDevy: true, poolType: 'pro' })).toBe('pro')
    expect(poolPlayerSide({})).toBe('pro')
  })
  it("🛑 an auction's pick is filed by the side he was won on, a snake pick by its round", () => {
    const rounds = [4, 5]
    expect(pickIsCollege({ round: 1, assetType: 'devy_pick' }, rounds, 'auction')).toBe(true)
    expect(pickIsCollege({ round: 5, assetType: 'player' }, rounds, 'auction')).toBe(false)
    expect(pickIsCollege({ round: 5, assetType: 'player' }, rounds, 'snake')).toBe(true)
    expect(pickIsCollege({ round: 5 }, rounds, 'snake')).toBe(true)
    // An auction sold before its picks carried a side keeps the old reading, and a league with no college rounds has none.
    expect(pickIsCollege({ round: 5 }, rounds, 'auction')).toBe(true)
    expect(pickIsCollege({ round: 1, assetType: 'devy_pick' }, [], 'auction')).toBe(false)
  })
})
