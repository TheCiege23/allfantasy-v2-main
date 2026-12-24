import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 A DEVY LEAGUE'S COLLEGE DRAFT AUTO-PICKED CENTERS FIRST, THEN THE ALPHABET.
 *
 * Seen 2026-12-22 on a seeded NBA devy league: 25 automatic picks took every center in name order
 * (Baye, Dennis, Eric…), then everyone else by first name (Acaden, Aden, Ahmad…), while three
 * prospects ranked #17 in their class were never taken. Two causes, both in the best-available pick:
 *
 *   1. The starter guard (autopickStarterGuard.ts) ran. A college draft has 5 rounds and the NBA devy
 *      lineup 7 starting spots, so it bit from the first pick — and a college "G" fits no G slot
 *      (PG/SG) and a college "F" no F slot (SF/PF), so only centers were allowed. Those picks fill
 *      DEVY seats; the starting lineup was built by the pro draft.
 *   2. With no ADP and no projection, the order fell to the name. The board's own order — national
 *      recruiting rank — never reached auto-pick.
 *
 * Same harness as autopick-no-adp-projection-order.test.ts.
 */

const hm = vi.hoisted(() => ({
  draftSessionFindFirst: vi.fn(),
  leagueFindUnique: vi.fn(),
  getDraftConfigForLeague: vi.fn(),
  getAllowedPositionsAndRosterSize: vi.fn(),
  getDraftUISettingsForLeague: vi.fn(),
  submitPick: vi.fn(),
  tryAiOpponentAutopickForExpiredTimer: vi.fn(),
  getRosterSlotLabelsForLeagueDraft: vi.fn(),
  getResolvedDraftPoolForLeague: vi.fn(),
  getWarmDraftPoolSnapshotFast: vi.fn(),
  ensureDraftPoolReady: vi.fn(),
  template: vi.fn(),
  computeDraftRecommendation: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: { findUnique: hm.draftSessionFindFirst, findFirst: hm.draftSessionFindFirst },
    league: { findUnique: hm.leagueFindUnique },
  },
}))
vi.mock('@/lib/draft-defaults/DraftRoomConfigResolver', () => ({ getDraftConfigForLeague: hm.getDraftConfigForLeague }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: hm.getDraftUISettingsForLeague }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/live-draft-engine/RosterFitValidation')>()),
  getAllowedPositionsAndRosterSize: hm.getAllowedPositionsAndRosterSize,
}))
vi.mock('@/lib/adp-data', () => ({ getLiveADP: vi.fn(async () => []) }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({
  getResolvedDraftPoolForLeague: hm.getResolvedDraftPoolForLeague,
}))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({
  getWarmDraftPoolSnapshotFast: hm.getWarmDraftPoolSnapshotFast,
  ensureDraftPoolReady: hm.ensureDraftPoolReady,
}))
vi.mock('@/lib/draft-room', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/draft-room')>()),
  getRosterSlotLabelsForLeagueDraft: hm.getRosterSlotLabelsForLeagueDraft,
}))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({ submitPick: hm.submitPick }))
vi.mock('@/lib/ai/opponents/liveDraftAiAutopick', () => ({
  tryAiOpponentAutopickForExpiredTimer: hm.tryAiOpponentAutopickForExpiredTimer,
}))
vi.mock('@/lib/league/league-draft-template-payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/league/league-draft-template-payload')>()),
  getLeagueDraftTemplatePayload: hm.template,
}))
vi.mock('@/lib/draft-helper/RecommendationEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/draft-helper/RecommendationEngine')>()),
  computeDraftRecommendation: hm.computeDraftRecommendation,
}))
vi.setConfig({ testTimeout: 60000 })

import { submitBestAvailableAutopickForExpiredTimer } from '@/lib/live-draft-engine/autopickBestAvailableSubmit'

/** An NBA devy lineup with combined spots. What creation writes is NbaRosterTemplates `devy`; any lineup does here. */
const NBA_DEVY_SLOTS = [
  { slotName: 'G', allowedPositions: ['PG', 'SG'], starterCount: 2 },
  { slotName: 'F', allowedPositions: ['SF', 'PF'], starterCount: 2 },
  { slotName: 'C', allowedPositions: ['C'], starterCount: 1 },
  { slotName: 'FLEX', allowedPositions: ['PG', 'SG', 'SF', 'PF', 'C'], starterCount: 2 },
  { slotName: 'BN', allowedPositions: ['PG', 'SG', 'SF', 'PF', 'C'], starterCount: 0 },
]

/** A college prospect as the pool lists one: college position (G/F/C), no ADP, no projection, maybe a rank. */
const prospect = (name: string, position: 'G' | 'F' | 'C', rank: number | null, adp: number | null = null) => ({
  name,
  position,
  team: 'DUKE',
  adp,
  playerId: `espn:ncaab:${name}`,
  ...(rank == null ? {} : { recruitingRank: rank }),
  display: { playerId: `espn:ncaab:${name}`, stats: {} },
})

/** Unranked filler, alphabetical under "B", so the snapshot is deep enough to be used (75+ undrafted). */
const filler = () => Array.from({ length: 120 }, (_, i) => prospect(`Bench Guard ${String(i).padStart(3, '0')}`, 'G', null))

const warm = (entries: unknown[]) => ({
  warm: true,
  source: 'db-cache',
  payload: { entries, sport: 'NBA', rosterConfigurationIncomplete: false },
  entryCount: entries.length,
  syncedAt: null,
  cacheKey: 'k',
})

const slotOrder = Array.from({ length: 8 }, (_, i) => ({ slot: i + 1, rosterId: i === 0 ? 'on-clock' : `r${i + 1}`, displayName: `T${i + 1}` }))

/** A five-round draft. `devyCollege` makes it a devy league's college draft; without it, an ordinary one. */
const session = (devyCollege: boolean, picks: unknown[] = []) => ({
  id: 'ds-1',
  leagueId: 'L1',
  status: 'in_progress',
  draftType: 'snake',
  rounds: 5,
  teamCount: 8,
  thirdRoundReversal: false,
  sportType: 'NBA',
  sessionKind: 'live',
  draftModeLabel: devyCollege ? 'college' : null,
  devyConfig: devyCollege ? { enabled: true, devyRounds: [1, 2, 3, 4, 5] } : null,
  c2cConfig: null,
  slotOrder,
  tradedPicks: [],
  picks,
  queues: [],
})

/** The first name is a center; the best recruit is a guard at the far end of the alphabet. */
const BOARD = [
  prospect('Aaron Center', 'C', 40),
  ...filler(),
  prospect('Mid Forward', 'F', 9),
  prospect('Zion Guard', 'G', 2),
]

beforeEach(() => {
  vi.clearAllMocks()
  hm.leagueFindUnique.mockResolvedValue({ sport: 'NBA', isDynasty: true, settings: {} })
  hm.getAllowedPositionsAndRosterSize.mockResolvedValue({
    draftEligiblePositions: new Set(['PG', 'SG', 'SF', 'PF', 'C']),
    rosterUnionAllowedPositions: new Set(['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'FLEX', 'BN']),
    totalRosterSize: 31,
  })
  hm.getDraftUISettingsForLeague.mockResolvedValue({ autoPickEnabled: true, aiAdpEnabled: false })
  hm.getDraftConfigForLeague.mockResolvedValue({ autopick_behavior: 'queue-first' })
  hm.tryAiOpponentAutopickForExpiredTimer.mockResolvedValue({ ok: false })
  hm.getRosterSlotLabelsForLeagueDraft.mockResolvedValue(['G', 'G', 'F', 'F', 'C', 'FLEX', 'FLEX', 'BN'])
  hm.submitPick.mockResolvedValue({ success: true })
  hm.template.mockResolvedValue({ template: { slots: NBA_DEVY_SLOTS } })
  hm.getWarmDraftPoolSnapshotFast.mockResolvedValue(warm(BOARD))
})

describe("a devy league's college draft auto-picks the best-ranked prospect", () => {
  it('takes the best recruit, a guard, not the first center by name', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Zion Guard', position: 'G' } })
    expect(hm.submitPick).toHaveBeenCalledWith(expect.objectContaining({ playerName: 'Zion Guard', source: 'auto' }))
  })

  it('control: the same board in an ordinary five-round draft is still guarded to a center', async () => {
    // Five picks for seven open starting spots: the guard bites, and only a center fits one.
    hm.draftSessionFindFirst.mockResolvedValue(session(false))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Aaron Center', position: 'C' } })
  })

  it('goes down the board in rank order once the best recruit is gone', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(
      session(true, [{ overall: 1, rosterId: 'on-clock', playerName: 'Zion Guard', position: 'G' }]),
    )

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'r2')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Mid Forward' } })
  })

  it('a ranked prospect goes ahead of every unranked one, and equal ranks fall to the name', async () => {
    // Ranks are per class, so two prospects can share one.
    hm.getWarmDraftPoolSnapshotFast.mockResolvedValue(
      warm([prospect('Abe Unranked', 'G', null), ...filler(), prospect('Zack Seventeen', 'G', 17), prospect('Bo Seventeen', 'F', 17)]),
    )
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Bo Seventeen' } })
  })

  it('an ADP still decides before a recruiting rank, as it does on the board', async () => {
    hm.getWarmDraftPoolSnapshotFast.mockResolvedValue(warm([...BOARD, prospect('Has Adp', 'G', null, 12)]))
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Has Adp' } })
  })

  it('a measured draft outlook decides before the rank, as it does on the board', async () => {
    // Ranks are per class: the top-ten recruit of four years ago has been passed over in three drafts.
    const withOutlook = (name: string, rank: number, draftOutlookPct: number) => ({ ...prospect(name, 'G', rank), draftOutlookPct })
    hm.getWarmDraftPoolSnapshotFast.mockResolvedValue(
      warm([withOutlook('Old Top Ten', 4, 6.5), ...filler(), prospect('Ranked No Figure', 'F', 2), withOutlook('Young Thirtieth', 30, 18.9)]),
    )
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({
      ok: true,
      pick: { playerName: 'Young Thirtieth', reason: 'Queue empty; selected the prospect with the best draft outlook available.' },
    })
  })

  it('with nobody ranked it still makes a pick, by name', async () => {
    hm.getWarmDraftPoolSnapshotFast.mockResolvedValue(warm([prospect('Aaron Center', 'C', null), ...filler(), prospect('Zion Guard', 'G', null)]))
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Aaron Center' } })
  })
})

describe('"need-based" auto-pick has no lineup need to read in a devy college draft', () => {
  beforeEach(() => {
    hm.getDraftConfigForLeague.mockResolvedValue({ autopick_behavior: 'need-based' })
    // No template, so the starter guard is out of the picture and only the recommender differs.
    hm.template.mockResolvedValue({ template: null })
    hm.computeDraftRecommendation.mockReturnValue({
      recommendation: { player: { name: 'Aaron Center', position: 'C' }, reason: 'Fills your open C.' },
    })
  })

  it('takes the best-ranked prospect and does not ask the pro-lineup recommender', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session(true))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Zion Guard', strategy: 'bpa' } })
    expect(hm.computeDraftRecommendation).not.toHaveBeenCalled()
  })

  it('control: an ordinary draft still takes the recommender\'s player', async () => {
    hm.draftSessionFindFirst.mockResolvedValue(session(false))

    const r = await submitBestAvailableAutopickForExpiredTimer('L1', 'on-clock')

    expect(r).toMatchObject({ ok: true, pick: { playerName: 'Aaron Center', strategy: 'need-based' } })
    expect(hm.computeDraftRecommendation).toHaveBeenCalledTimes(1)
  })
})
