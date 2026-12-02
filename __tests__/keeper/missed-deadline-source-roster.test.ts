/**
 * The missed-deadline rule keeps from the season just played (owner, 2026-11-30, keeper list: "the automatic keeper
 * pick for a team that misses the deadline probably never keeps anyone").
 *
 * The keeper window lives on next season, whose rosters start EMPTY (lib/keeper/keeperSourceRoster.ts). The rule read
 * players and eligibility off those shells, so "keep the best values" found nobody to keep in every real window. This
 * fake database holds both seasons the way production does: shells for 2026, the real rosters and eligibility on 2025.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => {
  const state = {
    rosters: [] as Array<{ id: string; seasonId: string; ownerId: string }>,
    players: [] as Array<Row & { rosterId: string }>,
    eligibility: [] as Array<Row & { seasonId: string }>,
    records: [] as Row[],
  }
  const prisma = {
    league: { findFirst: vi.fn(async () => ({ id: 'L', userId: 'commish', sport: 'NFL', leagueSize: 2, keeperCount: 2, keeperMissedDeadlineRule: 'auto_best_value', keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperConflictRule: 'player_chooses', settings: {} })) },
    keeperSelectionSession: { findFirst: vi.fn(async ({ where }: { where: { seasonId: string } }) => (where.seasonId === 'S2026' ? { id: 'ks' } : null)) },
    redraftSeason: {
      findFirst: vi.fn(async ({ where }: { where: { id?: string; season?: { lt: number } } }) => {
        if (where.season) return { id: 'S2025', season: 2025 }
        return where.id === 'S2026' ? { id: 'S2026', season: 2026, createdAt: new Date() } : where.id === 'S2025' ? { id: 'S2025', season: 2025 } : null
      }),
    },
    redraftRoster: {
      findMany: vi.fn(async ({ where }: { where: { seasonId: string } }) =>
        state.rosters.filter((r) => r.seasonId === where.seasonId).map((r) => ({ ...r, players: state.players.filter((p) => p.rosterId === r.id) }))),
      findFirst: vi.fn(async ({ where }: { where: { id?: string; seasonId: string; ownerId?: string } }) =>
        state.rosters.find((r) => r.seasonId === where.seasonId && (where.id ? r.id === where.id : r.ownerId === where.ownerId)) ?? null),
    },
    redraftRosterPlayer: { findMany: vi.fn(async ({ where }: { where: { rosterId: { in: string[] } } }) => state.players.filter((p) => where.rosterId.in.includes(p.rosterId))) },
    keeperRecord: {
      findMany: vi.fn(async () => state.records),
      create: vi.fn(async ({ data }: { data: Row }) => { state.records.push(data); return data }),
    },
    leagueAuditLog: { findMany: vi.fn(async () => []), create: vi.fn(async () => ({})) },
    keeperEligibility: { findMany: vi.fn(async ({ where }: { where: { seasonId: string } }) => state.eligibility.filter((e) => e.seasonId === where.seasonId)) },
    draftSession: { findFirst: vi.fn(async () => ({ rounds: 15 })) },
    draftPick: { findMany: vi.fn(async () => []) },
  }
  return { state, prisma }
})
const recompute = vi.hoisted(() => vi.fn(async () => []))
vi.mock('@/lib/prisma', () => ({ prisma: db.prisma }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({ FeatureGateService: class { evaluateUserFeatureAccess = vi.fn(async () => ({ allowed: true })) } }))
vi.mock('@/lib/fantasycalc-db', () => ({ getFantasyCalcValuesDbFirst: vi.fn(async () => [
  { player: { sleeperId: 'p1', name: 'Star Guy', position: 'WR' }, overallRank: 10 },
  { player: { sleeperId: 'p2', name: 'Second Guy', position: 'WR' }, overallRank: 20 },
]) }))
vi.mock('@/lib/keeper/eligibilityEngine', () => ({ computeKeeperEligibility: recompute }))

import { applyMissedDeadlineRule } from '@/lib/keeper/missedDeadlineService'

const player = (rosterId: string, playerId: string, playerName: string) => ({ rosterId, playerId, playerName, position: 'WR', team: 'X', sport: 'NFL', acquisitionType: 'drafted', droppedAt: null })

beforeEach(() => {
  vi.clearAllMocks()
  db.state.records = []
  db.state.rosters = [
    { id: 'old-silent', seasonId: 'S2025', ownerId: 'u1' },
    { id: 'old-other', seasonId: 'S2025', ownerId: 'u2' },
    // Next season's shells: the window's rosters, empty.
    { id: 'new-silent', seasonId: 'S2026', ownerId: 'u1' },
    { id: 'new-other', seasonId: 'S2026', ownerId: 'u2' },
  ]
  db.state.players = [player('old-silent', 'p1', 'Star Guy'), player('old-silent', 'p2', 'Second Guy'), player('old-other', 'p9', 'Other Guy')]
  db.state.eligibility = [
    { seasonId: 'S2025', rosterId: 'old-silent', playerId: 'p1', isEligible: true, projectedCostRound: 9 },
    { seasonId: 'S2025', rosterId: 'old-silent', playerId: 'p2', isEligible: true, projectedCostRound: 14 },
    { seasonId: 'S2025', rosterId: 'old-other', playerId: 'p9', isEligible: true, projectedCostRound: 5 },
  ]
  // The other team saved its keeper under its window roster.
  db.state.records = [{ rosterId: 'new-other', playerId: 'p9' }]
})

describe('the missed-deadline rule in a real keeper window (next season\'s rosters still empty)', () => {
  it('keeps the silent team\'s best values off LAST season\'s roster, written under the window\'s roster', async () => {
    const out = await applyMissedDeadlineRule('L', 'S2026')
    expect(out.skippedReason).toBeNull()
    expect(out.applied.map((a) => [a.rosterId, a.keepers.map((k) => k.playerId)])).toEqual([['new-silent', ['p1', 'p2']]])
    const created = db.prisma.keeperRecord.create.mock.calls.map((c) => c[0].data)
    expect(created.map((d) => [d.seasonId, d.rosterId, d.playerId, d.costRound])).toEqual([['S2026', 'new-silent', 'p1', 9], ['S2026', 'new-silent', 'p2', 14]])
    // Never drafted here, so no round; the season is the one he is kept FROM (2025), not the window's (2026).
    expect(created.map((d) => [d.originalDraftRound, d.originalDraftYear])).toEqual([[null, 2025], [null, 2025]])
    expect(recompute).not.toHaveBeenCalled()
  })

  it('a manager who had no team last season has nothing to keep — never someone else\'s players', async () => {
    db.state.rosters = db.state.rosters.filter((r) => r.id !== 'old-silent')
    const out = await applyMissedDeadlineRule('L', 'S2026')
    expect(out.applied).toEqual([])
    expect(db.prisma.keeperRecord.create).not.toHaveBeenCalled()
  })

  it('with no eligibility yet, it computes it for the season just played, not the empty one', async () => {
    db.state.eligibility = []
    await applyMissedDeadlineRule('L', 'S2026')
    expect(recompute).toHaveBeenCalledWith('L', 'S2025')
  })
})
