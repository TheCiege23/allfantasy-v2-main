import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 A TEAM WITH NO MANAGER COULD NOT PICK IN A COLLEGE DRAFT. Its drafter built candidates from the league
 * sport's PRO pool (`getPlayerPoolForLeague`), and a startup college draft (Devy or C2C) takes college players
 * only, so every pick it built was refused and the team waited out its whole clock. In that draft it now goes
 * straight to the shared best-available pick, which reads the draft's own board.
 */

const hm = vi.hoisted(() => ({
  uiSettings: vi.fn(),
  snapshot: vi.fn(),
  orphanIds: vi.fn(),
  leagueFindUnique: vi.fn(),
  draftSessionFindFirst: vi.fn(),
  proPool: vi.fn(),
  bestAvailable: vi.fn(),
  submitPick: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: hm.leagueFindUnique },
    draftSession: { findFirst: hm.draftSessionFindFirst },
  },
}))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: hm.uiSettings }))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ getOrphanRosterIdsForLeague: hm.orphanIds }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSessionSnapshot: hm.snapshot }))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({ submitPick: hm.submitPick }))
vi.mock('@/lib/sport-teams/SportPlayerPoolResolver', () => ({ getPlayerPoolForLeague: hm.proPool }))
vi.mock('@/lib/live-draft-engine/autopickBestAvailableSubmit', () => ({
  submitBestAvailableAutopickForExpiredTimer: hm.bestAvailable,
}))
vi.setConfig({ testTimeout: 120000 })

import { executeDraftPickForOrphan } from '@/lib/orphan-ai-manager/OrphanAIManagerService'

const session = (extra: Record<string, unknown>) => ({ playerPool: 'all', rounds: 5, devyConfig: null, c2cConfig: null, draftModeLabel: null, ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  hm.uiSettings.mockResolvedValue({ orphanTeamAiManagerEnabled: true, executionMode: 'live', orphanDrafterMode: 'cpu' })
  hm.snapshot.mockResolvedValue({
    status: 'in_progress',
    rounds: 5,
    teamCount: 8,
    picks: [],
    currentPick: { overall: 4, round: 1, slot: 4, rosterId: 'orphan-roster' },
  })
  hm.orphanIds.mockResolvedValue(['orphan-roster'])
  hm.leagueFindUnique.mockResolvedValue({ sport: 'NBA', isDynasty: true, leagueType: 'devy', settings: {}, taxiSlots: 4 })
  hm.proPool.mockResolvedValue([])
  hm.bestAvailable.mockResolvedValue({
    ok: true,
    pick: { playerName: 'Zion Guard', position: 'G', team: 'DUKE', playerId: 'espn:ncaab:1', byeWeek: null, reason: 'Queue empty; selected the best-ranked prospect available.', strategy: 'bpa' },
  })
})

describe('a team with no manager in a startup college draft', () => {
  it("a devy league's college draft: takes the shared best-available pick, never the pro pool", async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session({ draftModeLabel: 'college', devyConfig: { enabled: true, devyRounds: [1, 2, 3, 4, 5] } }))

    const result = await executeDraftPickForOrphan({ leagueId: 'L1', triggeredByUserId: 'u1', expectedOverall: 4 })

    expect(result).toMatchObject({ success: true, pick: { playerName: 'Zion Guard', position: 'G', overall: 4, round: 1, slot: 4 } })
    expect(hm.bestAvailable).toHaveBeenCalledWith('L1', 'orphan-roster', 4)
    expect(hm.proPool).not.toHaveBeenCalled()
    expect(hm.submitPick).not.toHaveBeenCalled()
  })

  it("a C2C league's college draft does the same", async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session({ draftModeLabel: 'college', c2cConfig: { enabled: true, collegeRounds: [1, 2, 3, 4, 5, 6] } }))

    const result = await executeDraftPickForOrphan({ leagueId: 'L1', triggeredByUserId: 'u1', expectedOverall: 4 })

    expect(result).toMatchObject({ success: true, pick: { playerName: 'Zion Guard' } })
    expect(hm.proPool).not.toHaveBeenCalled()
  })

  it('says so when the board has nobody to pick', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session({ draftModeLabel: 'college', devyConfig: { enabled: true } }))
    hm.bestAvailable.mockResolvedValue({ ok: false, error: 'no_pool' })

    const result = await executeDraftPickForOrphan({ leagueId: 'L1', triggeredByUserId: 'u1', expectedOverall: 4 })

    expect(result).toMatchObject({ success: false })
    expect(hm.submitPick).not.toHaveBeenCalled()
  })

  it('an auction: no pick at all, the team bids like the others', async () => {
    hm.snapshot.mockResolvedValue({ status: 'in_progress', draftType: 'auction', rounds: 5, teamCount: 8, picks: [], currentPick: { overall: 4, round: 1, slot: 4, rosterId: 'orphan-roster' } })
    hm.draftSessionFindFirst.mockResolvedValue(session({ draftModeLabel: 'college', devyConfig: { enabled: true, devyRounds: [1, 2, 3, 4, 5] } }))

    const result = await executeDraftPickForOrphan({ leagueId: 'L1', triggeredByUserId: 'u1', expectedOverall: 4 })

    expect(result).toMatchObject({ success: false, code: 'DRAFT_PICK_AUCTION_DRAFT' })
    expect(hm.bestAvailable).not.toHaveBeenCalled()
    expect(hm.proPool).not.toHaveBeenCalled()
    expect(hm.submitPick).not.toHaveBeenCalled()
  })

  it('control: the pro draft of the same league still builds its pick from the pro pool', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session({ draftModeLabel: 'startup_pro', devyConfig: { enabled: true, devyRounds: [] } }))

    const result = await executeDraftPickForOrphan({ leagueId: 'L1', triggeredByUserId: 'u1', expectedOverall: 4 })

    expect(hm.proPool).toHaveBeenCalledTimes(1)
    expect(hm.bestAvailable).not.toHaveBeenCalled()
    // An empty pro pool in this harness: the point is which pool was asked.
    expect(result).toMatchObject({ success: false })
  })
})
