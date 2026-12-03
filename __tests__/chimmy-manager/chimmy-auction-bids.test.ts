/**
 * In an auction draft a team Chimmy runs BIDS on the open lot, as the manager identity it plays as, and
 * nominates by roster need. Before this it only nominated the first player by ADP and never bid, so it
 * finished with leftovers and unspent budget. The decision itself is pinned in
 * __tests__/live-draft-engine/chimmy-auction-bidding.test.ts; this pins the wiring: who is bid for,
 * that the bid goes through the engine's own `placeBid`, and when nothing is sent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type PickRow = { rosterId: string; playerName: string; position: string }
const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  owners: {} as Record<string, string>,
  timerEndAt: null as Date | null,
  picks: [] as Array<{ rosterId: string; playerName: string; position: string }>,
  state: {} as Record<string, unknown>,
  rostered: new Set<string>(),
  bids: [] as Array<{ rosterId: string; amount: number }>,
  bidResult: { success: true } as { success: boolean },
  nominated: [] as string[],
  pool: [] as Array<Record<string, unknown>>,
  plan: true,
}))

const SLOT_ORDER = [
  { slot: 1, rosterId: 'r1', displayName: 'Human' },
  { slot: 2, rosterId: 'r2', displayName: 'Chimmy A' },
  { slot: 3, rosterId: 'r3', displayName: 'Chimmy B' },
]

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: vi.fn(async () => null) },
    draftSession: { findFirst: vi.fn(async () => ({ id: 'ds', draftType: 'auction', status: 'in_progress', picks: h.picks, rounds: 10, slotOrder: SLOT_ORDER, timerEndAt: h.timerEndAt, league: { sport: 'NBA' }, sportType: 'NBA', playerPool: null, draftModeLabel: null })) },
    league: { findUnique: vi.fn(async () => ({ settings: h.settings, userId: 'commish' })) },
    roster: { findFirst: vi.fn(async (args: { where: { id: string } }) => ({ platformUserId: h.owners[args.where.id] ?? 'someone' })) },
    draftQueue: { findUnique: vi.fn(async () => null) },
    draftPick: { findFirst: vi.fn(async () => null) },
  },
}))
// The league owner's plan decides how many Chimmy teams play: every one with it, only the free one without.
vi.mock('@/lib/inactive-manager/chimmyPlayable', async () => {
  const mode = await vi.importActual<typeof import('@/lib/inactive-manager/inactiveManagerMode')>('@/lib/inactive-manager/inactiveManagerMode')
  return { readPlayableChimmyLineups: vi.fn(async (league: { settings: unknown }) => mode.playableManagedLineups(mode.readManagedLineups(league.settings), h.plan)) }
})
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: vi.fn(async () => ({ autoPickEnabled: false, auctionAutoNominationEnabled: false, orphanTeamAiManagerEnabled: false })) }))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ getOrphanRosterIdsForLeague: vi.fn(async () => []) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: vi.fn(async () => null), loadSeasonDraftPlayers: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: vi.fn(async () => false) }))
vi.mock('@/lib/adp-data', () => ({ getLiveADP: vi.fn(async () => []) }))
vi.mock('@/lib/sport-teams/SportPlayerPoolResolver', () => ({ getPlayerPoolForLeague: vi.fn(async () => h.pool) }))
vi.mock('@/lib/live-draft-engine/RosterAssignmentService', () => ({ appendPickToRosterDraftSnapshot: vi.fn() }))
vi.mock('@/lib/live-draft-engine/serverRookieStatus', () => ({ isEligibleForPlayerPool: () => true, isRookieRestrictedPlayerPool: () => false, loadServerRookieStatusResolver: vi.fn() }))
vi.mock('@/lib/live-draft-engine/rosteredPlayerGuard', () => ({
  loadLeagueRosteredPlayers: vi.fn(async () => h.rostered),
  rosteredHolder: (rostered: Set<string>, player: { playerName?: string | null }) => (rostered.has(String(player.playerName)) ? 'season-roster' : null),
}))
vi.mock('@/lib/league/getEffectiveLeagueRosterTemplate', () => ({
  getEffectiveLeagueRosterTemplate: vi.fn(async () => ({
    template: {
      slots: [
        { slotName: 'PG', allowedPositions: ['PG'], starterCount: 1, benchCount: 0 },
        { slotName: 'C', allowedPositions: ['C'], starterCount: 1, benchCount: 0 },
        { slotName: 'UTIL', allowedPositions: ['PG', 'C'], starterCount: 2, benchCount: 0 },
        { slotName: 'BENCH', allowedPositions: ['PG', 'C'], starterCount: 0, benchCount: 6 },
        { slotName: 'IR', allowedPositions: ['PG', 'C'], starterCount: 0, benchCount: 0, reserveCount: 2 },
      ],
    },
  })),
}))
vi.mock('@/lib/live-draft-engine/auction/AuctionEngine', () => ({
  getAuctionConfigForLeague: vi.fn(async () => ({ minBid: 1, minBidIncrement: 1 })),
  getAuctionStateFromSession: vi.fn(() => h.state),
  getAuctionNominationOrder: vi.fn((slots: unknown[]) => slots),
  getBudgetsFromSession: vi.fn(() => ({ r1: 200, r2: 200, r3: 200 })),
  nominatePlayer: vi.fn(async (_league: string, player: { playerName: string }) => { h.nominated.push(player.playerName); return { success: true } }),
  placeBid: vi.fn(async (_league: string, rosterId: string, amount: number) => { if (h.bidResult.success) h.bids.push({ rosterId, amount }); return h.bidResult }),
  resolveAuctionWin: vi.fn(async () => ({ success: true, sold: true, winnerRosterId: 'r1', amount: 5 })),
}))

import { resetAuctionMarketPoolCache, runAuctionAutomationTick } from '@/lib/live-draft-engine/auction/AuctionAutomationService'
import { bidCeiling, auctionRosterSlots } from '@/lib/live-draft-engine/auction/chimmyAuctionBidding'
import { resolveManagerProfile } from '@/lib/inactive-manager/managerProfile'
import { placeBid } from '@/lib/live-draft-engine/auction/AuctionEngine'

const chimmy = (rosterId: string, personality: string, style = 'dynasty_owner') => ({
  [rosterId]: { since: 's', byUserId: 'commish', ownerUserId: `orphan-${rosterId}`, autopilot: { style, since: 's', byUserId: 'commish', personality } },
})
const lot = (playerName: string, position: string, currentBid: number, holder: string | null, nominationOrderIndex = 0) => ({
  nominationOrderIndex, currentNomination: { playerName, position, team: 'BOS', playerId: null }, currentBid, currentBidderRosterId: holder, minNextBid: currentBid + 1,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetAuctionMarketPoolCache()
  h.settings = { af_managed_lineups: { ...chimmy('r2', 'BALANCED') } }
  h.owners = { r1: 'human-1', r2: 'orphan-r2', r3: 'orphan-r3' }
  h.timerEndAt = new Date(Date.now() + 30_000)
  h.picks = []
  h.rostered = new Set()
  h.bids = []
  h.bidResult = { success: true }
  h.nominated = []
  h.plan = true
  h.pool = [
    { full_name: 'Star Guard', position: 'PG', team_abbreviation: 'BOS', player_id: 'p1' },
    { full_name: 'Star Center', position: 'C', team_abbreviation: 'DEN', player_id: 'p2' },
    { full_name: 'Second Guard', position: 'PG', team_abbreviation: 'LAL', player_id: 'p3' },
  ]
  h.state = lot('Star Guard', 'PG', 1, 'r1')
})

describe('a Chimmy team bids in an auction', () => {
  it('raises the open lot through the engine’s own placeBid, by the minimum raise', async () => {
    const tick = await runAuctionAutomationTick('L')
    expect(placeBid).toHaveBeenCalledWith('L', 'r2', 2)
    expect(h.bids).toEqual([{ rosterId: 'r2', amount: 2 }])
    expect(tick).toEqual({ changed: true, actions: [{ type: 'auto_bid', rosterId: 'r2', amount: 2 }] })
  })

  it('stops at its ceiling', async () => {
    h.state = lot('Star Guard', 'PG', 150, 'r1')
    const tick = await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
    expect(tick.changed).toBe(false)
  })

  it('does not raise its own high bid', async () => {
    h.state = lot('Star Guard', 'PG', 2, 'r2')
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
  })

  it('a team with Chimmy off is never bid for', async () => {
    h.settings = {}
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
  })

  it('a lineup-only team (no autopilot) is never bid for', async () => {
    h.settings = { af_managed_lineups: { r2: { since: 's', byUserId: 'commish', ownerUserId: 'orphan-r2' } } }
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
  })

  it('once a real manager has the team, Chimmy no longer bids for it', async () => {
    h.owners.r2 = 'new-human'
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
  })

  it('never bids on a player already on the board (a keeper) or on a league roster', async () => {
    h.picks = [{ rosterId: 'r1', playerName: 'Star Guard', position: 'PG' }]
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])

    h.picks = []
    h.rostered = new Set(['Star Guard'])
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
  })

  it('never overfills a position the roster cannot hold', async () => {
    // PG seat, both UTIL seats and all six bench seats hold guards; only the C seat is open.
    h.picks = Array.from({ length: 9 }, (_, i): PickRow => ({ rosterId: 'r2', playerName: `Guard ${i}`, position: 'PG' }))
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])

    h.state = lot('Star Center', 'C', 1, 'r1')
    await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([{ rosterId: 'r2', amount: 2 }])
  })

  it('an expired lot is closed, not bid on', async () => {
    h.timerEndAt = new Date(Date.now() - 1_000)
    const tick = await runAuctionAutomationTick('L')
    expect(h.bids).toEqual([])
    expect(tick.actions).toEqual([{ type: 'auto_resolve', sold: true, winnerRosterId: 'r1', amount: 5 }])
  })

  it('two Chimmy teams bid once each, as different managers, and the higher ceiling ends up holding', async () => {
    h.settings = { af_managed_lineups: { ...chimmy('r2', 'ADP_VALUE_HUNTER'), ...chimmy('r3', 'UPSIDE_SWINGER', 'win_now') } }
    const tick = await runAuctionAutomationTick('L')
    expect(h.bids.map((b) => b.rosterId)).toEqual(['r2', 'r3'])
    expect(h.bids[0]!.amount).toBe(2) // the bargain hunter raises by the minimum
    expect(h.bids[1]!.amount).toBeGreaterThan(10) // the bold win-now manager opens big
    expect(tick.actions).toHaveLength(2)

    // Each stays within its own ceiling for this lot.
    const slots = auctionRosterSlots([
      { allowedPositions: ['PG'], starterCount: 1 }, { allowedPositions: ['C'], starterCount: 1 },
      { allowedPositions: ['PG', 'C'], starterCount: 2 }, { allowedPositions: ['PG', 'C'], benchCount: 6 },
    ])
    const hunter = resolveManagerProfile({ rosterId: 'r2', style: 'dynasty_owner', savedPersonality: 'ADP_VALUE_HUNTER' })
    const swinger = resolveManagerProfile({ rosterId: 'r3', style: 'win_now', savedPersonality: 'UPSIDE_SWINGER' })
    const base = { budget: 200, openSpots: 10, ownPositions: [], enabled: true }
    for (const value of [20, 60, 120]) {
      const star = { playerName: 'x', position: 'PG', value, tier: 'star' as const }
      expect(bidCeiling({ team: { ...base, rosterId: 'r3', profile: swinger }, lot: star, slots, minBid: 1 }))
        .toBeGreaterThan(bidCeiling({ team: { ...base, rosterId: 'r2', profile: hunter }, lot: star, slots, minBid: 1 }))
    }
  })

  it('without the league owner’s plan only the free Chimmy team bids', async () => {
    h.settings = { af_managed_lineups: { ...chimmy('r2', 'BALANCED'), ...chimmy('r3', 'BALANCED') } }
    h.plan = false
    await runAuctionAutomationTick('L')
    expect(h.bids).toHaveLength(1)
  })

  it('a bid the engine refuses ends the round', async () => {
    h.settings = { af_managed_lineups: { ...chimmy('r2', 'BALANCED'), ...chimmy('r3', 'BALANCED') } }
    h.bidResult = { success: false }
    const tick = await runAuctionAutomationTick('L')
    expect(placeBid).toHaveBeenCalledTimes(1)
    expect(tick).toEqual({ changed: false, actions: [] })
  })
})

describe('a Chimmy team nominates by roster need and identity', () => {
  beforeEach(() => {
    h.state = { nominationOrderIndex: 1, currentNomination: null, currentBid: 0, currentBidderRosterId: null, minNextBid: 1 }
  })

  it('fills an open starting spot rather than taking the first player by ADP', async () => {
    // Its guard seat and both utility seats are full; the centre seat is open.
    h.picks = [0, 1, 2].map((i): PickRow => ({ rosterId: 'r2', playerName: `Guard ${i}`, position: 'PG' }))
    const tick = await runAuctionAutomationTick('L')
    expect(h.nominated).toEqual(['Star Center'])
    expect(tick.actions[0]).toMatchObject({ type: 'auto_nominate', rosterId: 'r2', playerName: 'Star Center' })
  })

  it('a patient identity puts up the expensive player it has no starting spot for', async () => {
    h.settings = { af_managed_lineups: { ...chimmy('r2', 'ADP_VALUE_HUNTER') } }
    h.picks = [0, 1, 2].map((i): PickRow => ({ rosterId: 'r2', playerName: `Guard ${i}`, position: 'PG' }))
    await runAuctionAutomationTick('L')
    expect(h.nominated).toEqual(['Star Guard'])
  })

  it('CONTROL: with an empty roster the best player is still the nomination', async () => {
    await runAuctionAutomationTick('L')
    expect(h.nominated).toEqual(['Star Guard'])
  })
})
