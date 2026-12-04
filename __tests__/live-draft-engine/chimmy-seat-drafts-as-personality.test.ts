/**
 * Owner, 2026-11-29: "make the draft picks follow the personality". A seat Chimmy runs (handed over from Settings,
 * step 4c) drafts through the personality scorer as the personality the commissioner chose — even in a league that
 * does not use AI opponents. Real picker + real scorer; only the database and the pick write are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  personality: null as string | null,
  leagueSettings: {} as Record<string, unknown>,
  submitted: [] as Array<Record<string, unknown>>,
  botLog: vi.fn(),
  assignment: vi.fn(async () => null),
}))

vi.mock('@/lib/inactive-manager/chimmyDraftPersonality', () => ({ chimmyDraftPersonalityFor: vi.fn(async () => h.personality) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ settings: h.leagueSettings })) },
    draftSession: { findFirst: vi.fn(async () => ({ commissionerAiManagers: null })) },
    roster: { findUnique: vi.fn(async () => ({ settings: null })) },
    leagueTeam: { findUnique: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/live-draft-engine/autopickBestAvailableSubmit', () => ({
  loadAutopickDraftContextForOnClock: vi.fn(async () => ({
    sport: 'NFL',
    isDynasty: false,
    overallPick: 1,
    current: { round: 1, slot: 1 },
    draftSession: { draftType: 'snake', sessionKind: 'live', picks: [] },
    fallbackPool: [
      { playerName: 'Star Back', position: 'RB', team: 'ATL', playerId: 'rb1', byeWeek: 5, adp: 1 },
      { playerName: 'Star Wideout', position: 'WR', team: 'CIN', playerId: 'wr1', byeWeek: 7, adp: 3 },
    ],
  })),
}))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({
  submitPick: vi.fn(async (input: Record<string, unknown>) => { h.submitted.push(input); return { success: true } }),
}))
vi.mock('@/lib/ai/opponents/db', () => ({ getAssignmentForTeam: h.assignment, logBotAction: h.botLog, profileFromDbRow: vi.fn() }))
vi.mock('@/lib/ai/opponents/draftRosterMapping', () => ({ resolveLeagueTeamIdFromDraftRosterId: vi.fn(async () => null) }))
vi.mock('@/lib/orphan-ai-manager/OrphanAIManagerService', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/league-feed/createLeagueFeedEvent', () => ({ createLeagueFeedEvent: vi.fn() }))
vi.mock('@/lib/draft-strategies/strategyTracker', () => ({ logStrategyPick: vi.fn() }))

import { tryAiOpponentAutopickForExpiredTimer } from '@/lib/ai/opponents/liveDraftAiAutopick'

beforeEach(() => {
  vi.clearAllMocks()
  h.personality = null
  h.leagueSettings = {} // no aiOpponents: the league does not use AI opponents
  h.submitted = []
})

describe('a Chimmy seat drafts as its personality', () => {
  it('"Zero RB" passes the top-ranked running back in round 1 for the receiver', async () => {
    h.personality = 'ZERO_RB'
    const out = await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(out.ok).toBe(true)
    expect(h.submitted[0]).toMatchObject({ rosterId: 'r1', playerName: 'Star Wideout', source: 'auto' })
  })

  it('"RB heavy" takes the running back from the same board', async () => {
    h.personality = 'RB_HEAVY'
    await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(h.submitted[0]).toMatchObject({ playerName: 'Star Back' })
  })

  it('the board card says who Chimmy drafted as, and nothing is logged as an AI opponent', async () => {
    h.personality = 'ZERO_RB'
    await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect((h.submitted[0]!.pickMetadata as { autopick: { reason: string } }).autopick.reason).toMatch(/^Chimmy drafted as /)
    expect(h.assignment).not.toHaveBeenCalled()
    expect(h.botLog).not.toHaveBeenCalled()
  })

  it('a seat Chimmy does not run, in a league without AI opponents, is left to best-available as before', async () => {
    const out = await tryAiOpponentAutopickForExpiredTimer('L', 'r2')
    expect(out).toEqual({ ok: false })
    expect(h.submitted).toEqual([])
  })
})
