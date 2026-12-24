/**
 * A seat Chimmy runs drafts through the personality scorer (lib/ai/opponents/liveDraftAiAutopick.ts). That scorer
 * reads a player's worth off his ADP and knows four positions: QB, RB, WR and TE. So outside football:
 *
 *  - in a sport with no ADP every player was worth the same, and the pick was whoever the personality's random
 *    nudge landed on: the worst player in the pool as readily as the best;
 *  - nothing made the seat fill its starting lineup, so it could finish a draft with no goalie or no pitcher.
 *
 * The ordinary auto-pick already handled both (projections, and the starter guard). The Chimmy seat now does too.
 * Real picker, real scorer, real guard; only the database, the league template and the pick write are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type PoolRow = { playerName: string; position: string; team: string | null; playerId: string | null; byeWeek: number | null; adp: number | null; projectedPointsPerGame?: number | null }
const h = vi.hoisted(() => ({
  personality: 'BALANCED' as string | null,
  submitted: [] as Array<Record<string, unknown>>,
  sport: 'NBA',
  pool: [] as Array<Record<string, unknown>>,
  picks: [] as Array<{ rosterId: string; playerName: string; position: string; team: string | null }>,
  rounds: 10,
  template: null as null | { slots: Array<{ slotName: string; allowedPositions: string[]; starterCount: number }> },
}))

vi.mock('@/lib/inactive-manager/chimmyDraftPersonality', () => ({ chimmyDraftPersonalityFor: vi.fn(async () => h.personality) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ settings: {} })) },
    draftSession: { findFirst: vi.fn(async () => ({ commissionerAiManagers: null })) },
    roster: { findUnique: vi.fn(async () => ({ settings: null })) },
    leagueTeam: { findUnique: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/live-draft-engine/autopickBestAvailableSubmit', () => ({
  loadAutopickDraftContextForOnClock: vi.fn(async () => ({
    sport: h.sport,
    isDynasty: false,
    overallPick: h.picks.length + 1,
    current: { round: 1, slot: 1 },
    draftSession: { draftType: 'snake', sessionKind: 'live', rounds: h.rounds, picks: h.picks },
    fallbackPool: h.pool,
  })),
}))
vi.mock('@/lib/league/league-draft-template-payload', () => ({
  getLeagueDraftTemplatePayload: vi.fn(async () => (h.template ? { template: h.template } : null)),
}))
vi.mock('@/lib/live-draft-engine/PickSubmissionService', () => ({
  submitPick: vi.fn(async (input: Record<string, unknown>) => { h.submitted.push(input); return { success: true } }),
}))
vi.mock('@/lib/ai/opponents/db', () => ({ getAssignmentForTeam: vi.fn(async () => null), logBotAction: vi.fn(), profileFromDbRow: vi.fn() }))
vi.mock('@/lib/ai/opponents/draftRosterMapping', () => ({ resolveLeagueTeamIdFromDraftRosterId: vi.fn(async () => null) }))
vi.mock('@/lib/orphan-ai-manager/OrphanAIManagerService', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/league-feed/createLeagueFeedEvent', () => ({ createLeagueFeedEvent: vi.fn() }))
vi.mock('@/lib/draft-strategies/strategyTracker', () => ({ logStrategyPick: vi.fn() }))

import { rankByProjectionWhenNoAdp, tryAiOpponentAutopickForExpiredTimer } from '@/lib/ai/opponents/liveDraftAiAutopick'

/** A pool of `size` players with no ADP, in name order, projected from 5 points a game up: the last name is the best. */
function noAdpPool(size: number, position: string): PoolRow[] {
  return Array.from({ length: size }, (_, i) => ({
    playerName: `Player ${String(i + 1).padStart(3, '0')}`, position, team: 'AAA', playerId: `p${i + 1}`, byeWeek: null, adp: null,
    projectedPointsPerGame: 5 + i,
  }))
}
const pickedNumber = () => Number(String(h.submitted[0]?.playerName ?? '').replace('Player ', ''))

beforeEach(() => {
  vi.clearAllMocks()
  h.personality = 'BALANCED'
  h.submitted = []
  h.sport = 'NBA'
  h.pool = []
  h.picks = []
  h.rounds = 10
  h.template = null
})

describe('a pool with no ADP is ranked by projection for the scorer', () => {
  it('the best projected player ranks first, and a player with no projection ranks after all who have one', () => {
    const ranked = rankByProjectionWhenNoAdp([
      { name: 'low', adp: null, projectedPointsPerGame: 8 },
      { name: 'none', adp: null, projectedPointsPerGame: null },
      { name: 'high', adp: null, projectedPointsPerGame: 31.5 },
      { name: 'mid', adp: null, projectedPointsPerGame: 19 },
    ])
    expect(ranked.map((row) => [row.name, row.adp])).toEqual([['low', 3], ['none', 4], ['high', 1], ['mid', 2]])
  })

  it('[control] a pool that carries ADP is returned as it came: the NFL is untouched', () => {
    const pool = [{ name: 'a', adp: 12, projectedPointsPerGame: 30 }, { name: 'b', adp: null, projectedPointsPerGame: 40 }]
    expect(rankByProjectionWhenNoAdp(pool)).toEqual(pool)
  })

  it('[control] a pool with neither ADP nor projections is left alone', () => {
    const pool = [{ name: 'a', adp: null }, { name: 'b', adp: null, projectedPointsPerGame: 0 }]
    expect(rankByProjectionWhenNoAdp(pool)).toEqual(pool)
  })
})

describe('a Chimmy seat in a sport with no ADP', () => {
  it.each(['NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER', 'NCAAF'])('%s: drafts one of the best projected players, not an arbitrary one', async (sport) => {
    h.sport = sport
    h.pool = noAdpPool(200, sport === 'NHL' ? 'C' : sport === 'MLB' ? 'OF' : 'G')
    const out = await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(out.ok).toBe(true)
    // 200 is the best projected. The personality may reach a little, never into the bottom of the pool.
    expect(pickedNumber()).toBeGreaterThan(170)
    expect(h.submitted[0]).toMatchObject({ rosterId: 'r1', source: 'auto' })
  })

  it('every personality stays near the top of the board', async () => {
    for (const personality of ['BALANCED', 'ZERO_RB', 'RB_HEAVY']) {
      h.submitted = []
      h.personality = personality
      h.pool = noAdpPool(200, 'G')
      await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
      expect(pickedNumber(), personality).toBeGreaterThan(170)
    }
  })
})

describe('a Chimmy seat fills its starting lineup', () => {
  // A hockey roster: one goalie must start. Skaters are projected far above every goalie.
  const HOCKEY = { slots: [
    { slotName: 'C', allowedPositions: ['C'], starterCount: 1 },
    { slotName: 'G', allowedPositions: ['G'], starterCount: 1 },
    { slotName: 'BN', allowedPositions: ['C', 'G'], starterCount: 0 },
  ] }
  const skatersAndGoalies = (): PoolRow[] => [
    ...noAdpPool(60, 'C').map((row) => ({ ...row, projectedPointsPerGame: (row.projectedPointsPerGame ?? 0) + 100 })),
    { playerName: 'Goalie One', position: 'G', team: 'BBB', playerId: 'g1', byeWeek: null, adp: null, projectedPointsPerGame: 3 },
    { playerName: 'Goalie Two', position: 'G', team: 'CCC', playerId: 'g2', byeWeek: null, adp: null, projectedPointsPerGame: 2 },
  ]

  it('🛑 on its last pick with no goalie yet, it takes a goalie over every better-projected skater', async () => {
    h.sport = 'NHL'
    h.template = HOCKEY
    h.rounds = 3
    h.picks = [
      { rosterId: 'r1', playerName: 'Mine A', position: 'C', team: 'AAA' },
      { rosterId: 'r1', playerName: 'Mine B', position: 'C', team: 'AAA' },
    ]
    h.pool = skatersAndGoalies()
    const out = await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(out.ok).toBe(true)
    expect(h.submitted[0]).toMatchObject({ position: 'G', playerName: 'Goalie One' })
  })

  it('[control] with picks to spare it is free to take the best skater', async () => {
    h.sport = 'NHL'
    h.template = HOCKEY
    h.rounds = 10
    h.picks = [{ rosterId: 'r1', playerName: 'Mine A', position: 'C', team: 'AAA' }]
    h.pool = skatersAndGoalies()
    await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(h.submitted[0]).toMatchObject({ position: 'C' })
  })

  it('[control] a league whose roster template cannot be read is drafted as before, never stalled', async () => {
    h.sport = 'NHL'
    h.template = null
    h.rounds = 3
    h.picks = [
      { rosterId: 'r1', playerName: 'Mine A', position: 'C', team: 'AAA' },
      { rosterId: 'r1', playerName: 'Mine B', position: 'C', team: 'AAA' },
    ]
    h.pool = skatersAndGoalies()
    const out = await tryAiOpponentAutopickForExpiredTimer('L', 'r1')
    expect(out.ok).toBe(true)
    expect(h.submitted[0]).toMatchObject({ position: 'C' })
  })
})
