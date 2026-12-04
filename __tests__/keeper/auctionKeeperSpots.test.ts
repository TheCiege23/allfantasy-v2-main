/**
 * An auction keeper fills a roster spot (audit, 2026-12-03). He holds no pick (he lives on
 * `keeperConfig.auctionKeepers`), so "rounds minus picks" left his spot open: max bid reserved $1 too
 * few, the room showed a spot too many, a keeper team could buy past its roster, and the auction's
 * finish line (every spot sold) counted spots the keepers already filled.
 *
 * Snake equivalent, for the record: a snake/linear keeper takes his team's own pick in his cost round
 * (a keeper-locked slot submitted as a `source: 'keeper'` DraftPick), so "rounds minus picks" already
 * counts him there. Nothing to change on that side.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const h = vi.hoisted(() => ({ session: null as null | Record<string, unknown>, writes: [] as unknown[] }))
vi.mock('@/lib/prisma', () => ({ prisma: { draftSession: { findFirst: vi.fn(async () => h.session) } } }))
vi.mock('@/lib/draft/draftLock', () => ({ withAuctionLock: async (_id: string, run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: async () => null, validateSeasonDraftPlayer: async () => null }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: async () => null }))
vi.mock('@/lib/tournament/seasonDraftCompletion', () => ({ completeSeasonDraft: vi.fn() }))
vi.mock('@/lib/league/league-roster-draft-gate', () => ({ isLeagueRosterDraftReady: async () => true }))
vi.mock('@/lib/draft-archive/events', () => ({
  recordArchiveEvent: vi.fn(),
  updateSessionWithArchive: vi.fn(async (_s: unknown, data: unknown) => { h.writes.push(data) }),
  json: (value: unknown) => value,
}))
vi.mock('@/lib/live-draft-engine/auction/auctionBidLog', () => ({ recordAuctionBid: vi.fn() }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: vi.fn() }))
vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({ runPostDraftFinalizationArtifacts: vi.fn() }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ getSalaryCapConfig: async () => null }))

import { auctionKeeperPositionsByRoster, auctionKeeperSpotsByRoster } from '@/lib/keeper/auctionKeeperCost'
import { auctionLotsToComplete, auctionRosterSpotsRemaining, placeBid } from '@/lib/live-draft-engine/auction/AuctionEngine'
import { buildAuctionTeamLines } from '@/lib/draft-room/auctionTeamLines'

const keeper = (rosterId: string, playerName: string, position = 'RB') => ({ rosterId, playerId: playerName, playerName, position, team: null, cost: 10 })
const slotOrder = [
  { slot: 1, rosterId: 'A', displayName: 'Alpha' },
  { slot: 2, rosterId: 'B', displayName: 'Bravo' },
]
const keeperConfig = { maxKeepers: 2, auctionKeepers: [keeper('A', 'Ace'), keeper('A', 'Bo', 'WR')] }

describe('auction keepers fill roster spots', () => {
  it('counts each team’s keepers and their positions', () => {
    expect(auctionKeeperSpotsByRoster({ keeperConfig })).toEqual({ A: 2 })
    expect(auctionKeeperPositionsByRoster({ keeperConfig })).toEqual({ A: ['RB', 'WR'] })
    // A rookie auction has no keepers (its budgets ignore them too).
    expect(auctionKeeperSpotsByRoster({ keeperConfig, draftModeLabel: 'rookie' })).toEqual({})
  })

  it('🛑 spots left = rounds less picks less keepers', () => {
    const session = { rounds: 5, keeperConfig }
    expect(auctionRosterSpotsRemaining(session, 'A', 1)).toBe(2)
    expect(auctionRosterSpotsRemaining(session, 'B', 1)).toBe(4)
    expect(auctionRosterSpotsRemaining(session, 'A', 4)).toBe(0)
    // CONTROL: no keepers, the old rule.
    expect(auctionRosterSpotsRemaining({ rounds: 5 }, 'A', 1)).toBe(4)
  })

  it('the auction is complete when every spot a keeper does not fill is sold', () => {
    expect(auctionLotsToComplete({ rounds: 5, teamCount: 2, slotOrder, keeperConfig })).toBe(8)
    expect(auctionLotsToComplete({ rounds: 5, teamCount: 2, slotOrder })).toBe(10)
  })

  it('🛑 the room shows the keeper’s spot as filled, and max bid keeps $1 per spot that is really open', () => {
    const auction = { nominationOrder: slotOrder, budgets: { A: 100, B: 100 }, budgetPerTeam: 100, keeperSpots: { A: 2 } }
    const lines = buildAuctionTeamLines({ auction, rosterSize: 5, picks: [], minimumBid: 1 })
    expect(lines.find((l) => l.rosterId === 'A')).toMatchObject({ spots: 3, max: 98 })
    expect(lines.find((l) => l.rosterId === 'B')).toMatchObject({ spots: 5, max: 96 })
    // CONTROL: without keeper spots in the snapshot the room draws the old numbers.
    const old = buildAuctionTeamLines({ auction: { ...auction, keeperSpots: undefined }, rosterSize: 5, picks: [], minimumBid: 1 })
    expect(old.find((l) => l.rosterId === 'A')).toMatchObject({ spots: 5, max: 96 })
  })
})

describe('the bid engine counts keeper spots', () => {
  beforeEach(() => {
    h.writes = []
    h.session = {
      id: 'ds', leagueId: 'L', draftType: 'auction', status: 'in_progress', rounds: 3, teamCount: 2, version: 1,
      slotOrder, picks: [], timerEndAt: new Date(Date.now() + 30_000), auctionBudgetPerTeam: 50,
      auctionBudgets: { A: 50, B: 50 }, keeperConfig, draftModeLabel: null, playerPool: null,
      auctionState: { nominationOrderIndex: 0, currentNomination: { playerName: 'Lot', position: 'RB' }, currentBid: 1, currentBidderRosterId: 'B', minNextBid: 2 },
    }
  })

  it('🛑 a team whose keepers leave one spot may bid its whole budget', async () => {
    expect(await placeBid('L', 'A', 50)).toEqual({ success: true })
  })

  it('CONTROL: a team with no keeper keeps $1 for each other open spot', async () => {
    h.session!.auctionState = { ...(h.session!.auctionState as object), currentBidderRosterId: 'A' }
    expect(await placeBid('L', 'B', 50)).toMatchObject({ success: false })
    expect(await placeBid('L', 'B', 48)).toEqual({ success: true })
  })

  it('🛑 a team whose keepers fill its roster cannot bid', async () => {
    h.session!.keeperConfig = { auctionKeepers: [keeper('A', 'Ace'), keeper('A', 'Bo'), keeper('A', 'Cy')] }
    expect(await placeBid('L', 'A', 2)).toEqual({ success: false, error: 'Roster is full' })
  })
})
