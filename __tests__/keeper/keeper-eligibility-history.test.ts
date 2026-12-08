import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Both inputs to a keeper's cost were constants — `yearsKept = 0`, `originalRound = 8` — so a
 * first-round pick and a waiver pickup cost the same round and the max-years rule never tripped.
 */

const m = vi.hoisted(() => ({
  leagueFindFirst: vi.fn(),
  rosterFindMany: vi.fn(),
  pickFindMany: vi.fn(),
  keeperFindMany: vi.fn(),
  sessionFindFirst: vi.fn(),
  upsert: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: m.leagueFindFirst },
    redraftRoster: { findMany: m.rosterFindMany },
    draftPick: { findMany: m.pickFindMany },
    keeperRecord: { findMany: m.keeperFindMany },
    draftSession: { findFirst: m.sessionFindFirst },
    keeperEligibility: { upsert: m.upsert },
  },
}))

import { computeKeeperEligibility } from '@/lib/keeper/eligibilityEngine'

const rosterPlayer = (playerId: string, playerName: string, position: string, acquisitionType = 'drafted') => ({
  playerId,
  playerName,
  position,
  acquisitionType,
  droppedAt: null,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.leagueFindFirst.mockResolvedValue({
    id: 'L1',
    keeperCostSystem: 'round_based',
    keeperRoundPenalty: 1,
    keeperMaxYears: 3,
    keeperWaiverAllowed: true,
  })
  m.rosterFindMany.mockResolvedValue([
    {
      id: 'roster-a',
      players: [
        rosterPlayer('p-early', 'Early Pick', 'RB'),
        rosterPlayer('p-kept', 'Kept Once', 'WR'),
        rosterPlayer('p-waiver', 'Waiver Add', 'TE', 'waiver'),
        rosterPlayer('p-vet', 'Kept Thrice', 'QB'),
        // Drafted under a synthetic id; the roster holds the real one. Matched by name.
        rosterPlayer('real-99', "D'Andre Smith Jr.", 'WR'),
      ],
    },
  ])
  m.pickFindMany.mockResolvedValue([
    { playerId: 'p-early', playerName: 'Early Pick', position: 'RB', round: 2, createdAt: new Date() },
    { playerId: 'p-kept', playerName: 'Kept Once', position: 'WR', round: 9, createdAt: new Date() },
    { playerId: 'draft:x:1:dandre', playerName: "D'Andre Smith Jr.", position: 'WR', round: 6, createdAt: new Date() },
  ])
  m.keeperFindMany.mockResolvedValue([
    { playerId: 'p-kept', playerName: 'Kept Once', position: 'WR', costRound: 4, seasonId: 's1', lockedAt: new Date() },
    ...[1, 2, 3].map((i) => ({
      playerId: 'p-vet',
      playerName: 'Kept Thrice',
      position: 'QB',
      costRound: 5 - i,
      seasonId: `s${i}`,
      lockedAt: new Date(2020 + i, 0, 1),
    })),
  ])
  m.sessionFindFirst.mockResolvedValue({ rounds: 15 })
  m.upsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => create)
})

describe('computeKeeperEligibility reads the league history', () => {
  it('costs each player from where he was drafted or last kept, and counts the years', async () => {
    const rows = await computeKeeperEligibility('L1', 'season-1')
    const byId = new Map(rows.map((r) => [r.playerId, r]))

    // Drafted in round 2 → costs round 1.
    expect(byId.get('p-early')).toMatchObject({ yearsKept: 0, projectedCostRound: 1, isEligible: true })
    // Kept once at round 4 → his cost starts from 4, not from his original draft round (9).
    expect(byId.get('p-kept')).toMatchObject({ yearsKept: 1, projectedCostRound: 3 })
    // Never drafted → the league's waiver round, which defaults to the draft's last round. That
    // round IS the cost: the one-round-up penalty applies to drafted players, not pickups (spec §1.2).
    expect(byId.get('p-waiver')).toMatchObject({ yearsKept: 0, projectedCostRound: 15 })
    // Kept three times against a three-year limit.
    expect(byId.get('p-vet')).toMatchObject({ yearsKept: 3, isEligible: false, ineligibleReason: 'max_years_reached' })
    // Synthetic draft id, real roster id: matched by name and position.
    expect(byId.get('real-99')).toMatchObject({ projectedCostRound: 5 })
  })
})

describe('"drafted players only" covers every pickup', () => {
  it('refuses a waiver claim and a free-agent add alike; a drafted or traded-for player is still eligible', async () => {
    m.leagueFindFirst.mockResolvedValue({ id: 'L1', keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperMaxYears: 3, keeperWaiverAllowed: false })
    m.rosterFindMany.mockResolvedValue([
      { id: 'roster-a', players: [
        rosterPlayer('p-early', 'Early Pick', 'RB'),
        rosterPlayer('p-waiver', 'Waiver Add', 'TE', 'waiver'),
        rosterPlayer('p-fa', 'Free Agent Add', 'WR', 'free_agent'),
        rosterPlayer('p-kept', 'Kept Once', 'WR', 'trade'),
      ] },
    ])
    const byId = new Map((await computeKeeperEligibility('L1', 'season-1')).map((r) => [r.playerId, r]))
    expect(byId.get('p-waiver')).toMatchObject({ isEligible: false, ineligibleReason: 'not_drafted' })
    expect(byId.get('p-fa')).toMatchObject({ isEligible: false, ineligibleReason: 'not_drafted' })
    expect(byId.get('p-early')).toMatchObject({ isEligible: true })
    // Traded for: he keeps the cost his history gives him, whoever holds him now.
    expect(byId.get('p-kept')).toMatchObject({ isEligible: true, projectedCostRound: 3 })
  })
})

describe('Pirate Keeper eligibility', () => {
  it.each([true, false])('uses the commissioner rule when stolen players can be kept is %s', async (stolenPlayersCanBeKept) => {
    m.leagueFindFirst.mockResolvedValue({
      id: 'L1', leagueType: 'keeper', leagueVariant: 'pirate',
      keeperCostSystem: 'round_based', keeperWaiverAllowed: true,
      settings: { conceptRules: { extensions: { pirate: { stolenPlayersCanBeKept } } } },
    })
    m.rosterFindMany.mockResolvedValue([
      { id: 'roster-a', players: [
        rosterPlayer('p-early', 'Early Pick', 'RB', 'pirate'),
        rosterPlayer('p-kept', 'Kept Once', 'WR', 'trade'),
        rosterPlayer('p-return', 'Return Player', 'TE', 'pirate_trade'),
      ] },
    ])

    const byId = new Map((await computeKeeperEligibility('L1', 'season-1')).map((row) => [row.playerId, row]))
    expect(byId.get('p-early')?.isEligible).toBe(stolenPlayersCanBeKept)
    if (!stolenPlayersCanBeKept) expect(byId.get('p-early')?.ineligibleReason).toBe('pirate_steal_not_keepable')
    expect(byId.get('p-kept')?.isEligible).toBe(true)
    expect(byId.get('p-return')?.isEligible).toBe(true)
  })
})
