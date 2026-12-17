// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

/**
 * buildZombieAIContext named the Nth roster (by id) after the Nth team (by standings rank), so Chimmy gave one
 * manager's role and serums to another's team. Here the two lists are in opposite orders.
 */
const m = vi.hoisted(() => ({ isPublic: false }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NBA', zombieLeague: { universeId: null, season: 2026, whispererIsPublic: m.isPublic, whispererRecord: { isPubliclyRevealed: true } } })) },
    roster: {
      findFirst: vi.fn(async () => ({ id: 'r1' })),
      findMany: vi.fn(async () => ['r1', 'r2', 'r3'].map((id, i) => ({ id, platformUserId: `u${i + 1}`, playerData: null, redraftRoster: null }))),
    },
    leagueTeam: {
      findMany: vi.fn(async () => [3, 2, 1].map((n) => ({ id: `t${n}`, teamName: `Team ${n}`, ownerName: null, externalId: `x${n}`, platformUserId: `u${n}`, claimedByUserId: `u${n}` }))),
    },
    zombieResourceLedger: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/ai/historicalContextBuilder', () => ({ buildHistoricalContext: vi.fn(async () => null) }))
vi.mock('@/lib/zombie/ZombieLeagueConfig', () => ({ getZombieLeagueConfig: vi.fn(async () => ({ whispererSelection: 'random' })) }))
vi.mock('@/lib/zombie/ZombieOwnerStatusService', () => ({
  getWhispererRosterId: vi.fn(async () => 'r2'),
  getAllStatuses: vi.fn(async () => [{ rosterId: 'r1', status: 'Survivor' }, { rosterId: 'r2', status: 'Whisperer' }, { rosterId: 'r3', status: 'Survivor' }]),
}))
vi.mock('@/lib/zombie/ZombieWeeklyBoardService', () => ({ getWeeklyBoardData: vi.fn(async () => ({ survivors: ['r1', 'r3'], zombies: [], movementWatch: [] })) }))
vi.mock('@/lib/zombie/ZombieAmbushEngine', () => ({ getAmbushBalance: vi.fn(async () => 0) }))
vi.mock('@/lib/zombie/ZombieWeeklyWinningsLedger', () => ({ getTotalWinningsByRoster: vi.fn(async () => ({})) }))
vi.mock('@/lib/zombie/ZombieCollusionFlagService', () => ({
  evaluateCollusionFlags: vi.fn(async () => [{ leagueId: 'L1', rosterIdA: 'x1', rosterIdB: 'x3', teamNameA: 'Team 1', teamNameB: 'Team 3', flagType: 'collusion', severity: 'medium', summary: 'Three one-way trades.' }]),
}))
vi.mock('@/lib/zombie/ZombieValuableDropGuard', () => ({
  evaluateDangerousDrops: vi.fn(async () => [{ leagueId: 'L1', rosterId: 'r3', playerId: 'p', playerName: 'Star Back', estimatedValue: 21, threshold: 15, droppedAt: new Date() }]),
}))
vi.mock('@/lib/zombie/ZombieInfectionEngine', () => ({
  loadNativeWeekResults: vi.fn(async () => [
    { matchupId: 'm1', homeRosterId: 'r1', awayRosterId: 'r2', homeScore: 90, awayScore: 10, final: false },
    { matchupId: 'm2', homeRosterId: 'r3', awayRosterId: 'r9', homeScore: 50, awayScore: 5, final: false },
  ]),
}))

import { buildZombieAIContext } from '@/lib/zombie/ai/ZombieAIContext'
import { buildZombieAIPrompt } from '@/lib/zombie/ai/ZombieAIPrompts'

describe('Zombie AI context', () => {
  it('names every roster after its own team, whatever order the lists come in', async () => {
    const ctx = await buildZombieAIContext({ leagueId: 'L1', week: 3, userId: 'u1' })
    expect(ctx!.rosterDisplayNames).toEqual({ r1: 'Team 1', r2: 'Team 2', r3: 'Team 3' })
  })

  it('a secret Whisperer stays on the low-score list; an open one is left out because they cannot turn', async () => {
    m.isPublic = false
    expect((await buildZombieAIContext({ leagueId: 'L1', week: 3, userId: 'u1' }))!.chompinBlockCandidates).toEqual(['r2', 'r3', 'r1'])
    m.isPublic = true
    expect((await buildZombieAIContext({ leagueId: 'L1', week: 3, userId: 'u1' }))!.chompinBlockCandidates).toEqual(['r3', 'r1'])
  })

  it('the commissioner summary names the teams and the player, never raw ids', async () => {
    const ctx = await buildZombieAIContext({ leagueId: 'L1', week: 3, userId: 'u1' })
    const { user } = buildZombieAIPrompt(ctx!, 'commissioner_review_summary')
    expect(user).toContain('Team 1 / Team 3: Three one-way trades.')
    expect(user).toContain('Team 3 dropped Star Back, who averaged 21 points a week')
    expect(user).not.toMatch(/\bx1\b|\br3\b/)
  })
})
