/** The auction's own start: each team's opening budget is its budget minus its locked keepers (audit, 2026-12-02). */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/draft/draftLock', () => ({ withAuctionLock: async (_id: string, run: () => Promise<unknown>) => ({ acquired: true, value: await run() }) }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: async () => null, validateSeasonDraftPlayer: async () => null }))
vi.mock('@/lib/tournament/seasonDraftRefresh', () => ({ prepareSeasonDraftPool: async () => null }))
vi.mock('@/lib/tournament/seasonDraftCompletion', () => ({ completeSeasonDraft: vi.fn() }))
vi.mock('@/lib/league/league-roster-draft-gate', () => ({ isLeagueRosterDraftReady: async () => true }))
vi.mock('@/lib/draft-archive/events', () => ({ recordArchiveEvent: vi.fn(), updateSessionWithArchive: vi.fn(), json: (value: unknown) => value }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: vi.fn() }))
vi.mock('@/lib/live-draft-engine/postDraftFinalizeArtifacts', () => ({ runPostDraftFinalizationArtifacts: vi.fn() }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ getSalaryCapConfig: async () => null }))

import { buildInitialAuctionSessionUpdate } from '@/lib/live-draft-engine/auction/AuctionEngine'

const slotOrder = [
  { slot: 1, rosterId: 'A', displayName: 'Alpha' },
  { slot: 2, rosterId: 'B', displayName: 'Bravo' },
  { slot: 3, rosterId: 'C', displayName: 'Charlie' },
]
const keeper = (rosterId: string, playerName: string, cost: number) => ({ rosterId, playerId: playerName, playerName, position: 'RB', team: null, cost })

describe('starting an auction in a keeper league', () => {
  it('🛑 subtracts each team’s locked keeper prices from its starting budget', async () => {
    const start = await buildInitialAuctionSessionUpdate('L', {
      slotOrder, rounds: 15, auctionBudgetPerTeam: 200, auctionState: null,
      keeperConfig: { maxKeepers: 2, auctionKeepers: [keeper('A', 'Ace', 60), keeper('A', 'Bo', 12), keeper('B', 'Cy', 1)] },
    })
    expect(start.auctionBudgets).toEqual({ A: 128, B: 199, C: 200 })
  })

  it('CONTROL: no keepers, every team starts with the full budget', async () => {
    const start = await buildInitialAuctionSessionUpdate('L', { slotOrder, rounds: 15, auctionBudgetPerTeam: 200, auctionState: null, keeperConfig: { maxKeepers: 2 } })
    expect(start.auctionBudgets).toEqual({ A: 200, B: 200, C: 200 })
  })
})
