import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const state = {
    league: {} as Record<string, unknown>,
    rosters: [] as Array<{ id: string; players: Array<Record<string, unknown>> }>,
    records: [] as Array<{ rosterId: string; playerId?: string }>,
    marks: [] as Array<{ metadata: unknown }>,
    eligibility: [] as Array<Record<string, unknown>>,
  }
  const prisma = {
    league: { findFirst: vi.fn(async () => state.league) },
    redraftRoster: { findMany: vi.fn(async () => state.rosters) },
    keeperRecord: {
      findMany: vi.fn(async () => state.records),
      create: vi.fn(async ({ data }: { data: { rosterId: string; playerId: string } }) => { state.records.push(data); return data }),
    },
    leagueAuditLog: { findMany: vi.fn(async () => state.marks), create: vi.fn(async () => ({})) },
    keeperEligibility: { findMany: vi.fn(async () => state.eligibility) },
    draftSession: { findFirst: vi.fn(async () => ({ rounds: 15 })) },
    // No keeper window on these ids: they already hold the season just played (lib/keeper/keeperSourceRoster.ts).
    keeperSelectionSession: { findFirst: vi.fn(async () => null) },
    // Original draft round and season of each keeper (lib/keeper/originalDraft.ts): no history here.
    draftPick: { findMany: vi.fn(async () => []) },
    redraftSeason: { findFirst: vi.fn(async () => null) },
  }
  return { state, prisma }
})
const gate = vi.hoisted(() => vi.fn(async () => ({ allowed: true })))
const chart = vi.hoisted(() => vi.fn())
const recompute = vi.hoisted(() => vi.fn(async () => []))
vi.mock('@/lib/prisma', () => ({ prisma: db.prisma }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({ FeatureGateService: class { evaluateUserFeatureAccess = gate } }))
vi.mock('@/lib/fantasycalc-db', () => ({ getFantasyCalcValuesDbFirst: chart }))
vi.mock('@/lib/keeper/eligibilityEngine', () => ({ computeKeeperEligibility: recompute }))

import { applyMissedDeadlineRule } from '@/lib/keeper/missedDeadlineService'

const player = (playerId: string, playerName: string) => ({ playerId, playerName, position: 'WR', team: 'X', sport: 'NFL', acquisitionType: 'drafted', droppedAt: null })
const fc = (sleeperId: string, name: string, overallRank: number) => ({ player: { sleeperId, name, position: 'WR' }, overallRank })

beforeEach(() => {
  vi.clearAllMocks()
  gate.mockResolvedValue({ allowed: true })
  db.state.league = { id: 'L', userId: 'commish', sport: 'NFL', leagueSize: 12, keeperCount: 2, keeperMissedDeadlineRule: 'auto_best_value', keeperCostSystem: 'round_based', keeperRoundPenalty: 1, keeperConflictRule: 'player_chooses', settings: {} }
  db.state.rosters = [
    { id: 'silent', players: [player('p1', 'Star Guy'), player('p2', 'Bust Guy'), player('p3', 'Name Match')] },
    { id: 'answered', players: [player('p9', 'Other')] },
    { id: 'choseNone', players: [player('p8', 'Ignored')] },
  ]
  db.state.records = [{ rosterId: 'answered', playerId: 'p9' }]
  db.state.marks = [{ metadata: { rosterId: 'choseNone' } }]
  db.state.eligibility = [
    { rosterId: 'silent', playerId: 'p1', isEligible: true, projectedCostRound: 9 },
    { rosterId: 'silent', playerId: 'p2', isEligible: true, projectedCostRound: 3 },
    { rosterId: 'silent', playerId: 'p3', isEligible: true, projectedCostRound: 7 },
    { rosterId: 'choseNone', playerId: 'p8', isEligible: true, projectedCostRound: 12 },
  ]
  chart.mockResolvedValue([fc('p1', 'Star Guy', 10), fc('xx', 'Bust Guy', 80), fc('zz', 'Name Match', 30), fc('p8', 'Ignored', 1)])
})

describe('applying the missed-deadline rule at lock', () => {
  it('keeps best value only for the team that said nothing, as pending records, and audits it', async () => {
    const out = await applyMissedDeadlineRule('L', 'S')
    expect(out.skippedReason).toBeNull()
    expect(out.applied.map((a) => [a.rosterId, a.keepers.map((k) => k.playerId)])).toEqual([['silent', ['p1', 'p3']]])
    expect(db.prisma.keeperRecord.create).toHaveBeenCalledTimes(2)
    expect(db.prisma.keeperRecord.create.mock.calls[0][0].data).toMatchObject({ seasonId: 'S', rosterId: 'silent', playerId: 'p1', status: 'pending', costRound: 9 })
    expect(db.prisma.keeperRecord.create.mock.calls[0][0].data.costLabel).toContain('kept by AF')
    expect(db.prisma.leagueAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ actionType: 'keeper_missed_deadline_applied' }) }))
  })

  it('"keeps nobody" (the default) writes nothing', async () => {
    db.state.league.keeperMissedDeadlineRule = 'auto_no_keepers'
    expect(await applyMissedDeadlineRule('L', 'S')).toMatchObject({ rule: 'auto_no_keepers', applied: [] })
    expect(db.prisma.keeperRecord.create).not.toHaveBeenCalled()
    expect(chart).not.toHaveBeenCalled()
  })

  it('a lapsed plan or a sport without market values falls back to no keepers, and says why', async () => {
    gate.mockResolvedValue({ allowed: false })
    expect(await applyMissedDeadlineRule('L', 'S')).toMatchObject({ applied: [], skippedReason: 'not_entitled' })
    gate.mockResolvedValue({ allowed: true })
    db.state.league.sport = 'NBA'
    expect(await applyMissedDeadlineRule('L', 'S')).toMatchObject({ applied: [], skippedReason: 'no_market_values' })
    expect(db.prisma.keeperRecord.create).not.toHaveBeenCalled()
  })

  it('propagates a failed write so the deadline transaction rolls back partial defaults', async () => {
    db.prisma.keeperRecord.create.mockRejectedValueOnce(new Error('unique'))
    await expect(applyMissedDeadlineRule('L', 'S')).rejects.toThrow('unique')
    expect(db.prisma.keeperRecord.create).toHaveBeenCalledTimes(1)
  })
})

describe('missed-deadline keepers stack undrafted pickups like a manager’s save', () => {
  it('two pickups (labelled "not drafted") are kept at the last round and the round before', async () => {
    db.state.eligibility = [
      { rosterId: 'silent', playerId: 'p1', isEligible: true, projectedCostRound: 15, projectedCost: 'Round 15 (not drafted)' },
      { rosterId: 'silent', playerId: 'p3', isEligible: true, projectedCostRound: 15, projectedCost: 'Round 15 (not drafted)' },
    ]
    const out = await applyMissedDeadlineRule('L', 'S')
    expect(out.applied[0].keepers.map((k) => k.playerId)).toEqual(['p1', 'p3'])
    expect(db.prisma.keeperRecord.create.mock.calls.map((c) => [c[0].data.playerId, c[0].data.costRound])).toEqual([['p1', 15], ['p3', 14]])
  })

  // Owner's rule (2026-12-02): two keepers in one round never cancel each other; the second moves a round.
  it('keeper_waiver_stack: false leaves both at the last round, and the second moves a round', async () => {
    db.state.league.settings = { keeper_waiver_stack: false }
    db.state.eligibility = [
      { rosterId: 'silent', playerId: 'p1', isEligible: true, projectedCostRound: 15, projectedCost: 'Round 15 (not drafted)' },
      { rosterId: 'silent', playerId: 'p3', isEligible: true, projectedCostRound: 15, projectedCost: 'Round 15 (not drafted)' },
    ]
    await applyMissedDeadlineRule('L', 'S')
    expect(db.prisma.keeperRecord.create.mock.calls.map((c) => [c[0].data.playerId, c[0].data.costRound])).toEqual([['p1', 15], ['p3', 14]])
  })
})

describe('a missed-deadline keeper records where he originally came from', () => {
  it('his round in this league\'s draft and the season he is kept from, not null and the calendar year', async () => {
    db.prisma.draftPick.findMany.mockResolvedValueOnce([{ playerId: 'p1', playerName: 'Star Guy', position: 'WR', round: 3, createdAt: new Date() }] as never)
    db.prisma.redraftSeason.findFirst.mockResolvedValueOnce({ season: 2025 } as never)
    await applyMissedDeadlineRule('L', 'S')
    expect(db.prisma.keeperRecord.create.mock.calls.map((c) => [c[0].data.playerId, c[0].data.originalDraftRound, c[0].data.originalDraftYear])).toEqual([['p1', 3, 2025], ['p3', null, 2025]])
  })
})
