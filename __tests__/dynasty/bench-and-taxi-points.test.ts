/**
 * Owner 2026-11-30:
 *  - "Bench points are recorded and shown, but do not count toward weekly or daily scoring."
 *  - "Taxi players score NO points. They score only once moved off taxi into the starting lineup."
 * Measured before this change: the scoring already recorded bench points (`isStarter: false`) and kept
 * them out of the score, but the hosted matchup dropped every bench row, so a weekly sport (NFL, NCAAF)
 * never showed a bench point anywhere; and a "Taxi players score points" switch saved `taxiScoringOn`,
 * which no scoring code read, while Chimmy told the league scoring on taxi was on.
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ configFindUnique: vi.fn(), configUpsert: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => ({ sport: 'NFL' })) },
    dynastyLeagueConfig: { findUnique: m.configFindUnique, upsert: m.configUpsert },
  },
}))
vi.mock('@/lib/multi-sport/RosterTemplateService', () => ({ getRosterTemplate: vi.fn(async () => ({ slots: [] })) }))
vi.mock('@/lib/multi-sport/ScoringTemplateResolver', () => ({ getScoringTemplate: vi.fn(async () => ({ name: 'Standard' })) }))

import { buildNativeBench, buildNativeStarters } from '@/lib/matchup-center/nativeMatchupModel'
import { upsertDynastyConfig } from '@/lib/dynasty-core/DynastySettingsService'

const player = (playerId: string, slotType: string, position = 'RB', droppedAt: Date | null = null) =>
  ({ playerId, playerName: `P ${playerId}`, position, team: 'DAL', slotType, droppedAt })

const players = [
  player('s1', 'starter', 'QB'), player('b1', 'bench', 'WR'), player('b2', 'BN', 'RB'), player('b3', 'bench', 'TE'),
  player('ir1', 'ir'), player('tx1', 'taxi'), player('gone', 'bench', 'WR', new Date()),
]
const scores = [
  { playerId: 's1', points: 21.4, isStarter: true },
  { playerId: 'b1', points: 12.5, isStarter: false },
  { playerId: 'b2', points: 3.1, isStarter: false },
]

describe('the bench is shown with its points and never counted', () => {
  it('lists every bench player with the points recorded for him, and their total', () => {
    const bench = buildNativeBench({ players, slotOf: (p) => p.slotType, scores })
    expect(bench.players.map((p) => [p.playerId, p.points])).toEqual([['b2', 3.1], ['b1', 12.5], ['b3', null]])
    expect(bench.total).toBe(15.6)
  })

  it('leaves out IR, taxi and dropped players, and anyone the scoring counted as a starter', () => {
    const counted = [...scores, { playerId: 'b3', points: 9, isStarter: true }]
    const ids = buildNativeBench({ players, slotOf: (p) => p.slotType, scores: counted }).players.map((p) => p.playerId)
    expect(ids).toEqual(['b2', 'b1'])
  })

  it('the starters, and so the team score, still hold no bench player', () => {
    const starters = buildNativeStarters({ players, currentStarterIds: new Set(['s1']), scores })
    expect(starters.map((s) => s.playerId)).toEqual(['s1'])
  })

  it('reads the saved lineup for the week, not the stored slot', () => {
    const bench = buildNativeBench({ players, slotOf: (p) => (p.playerId === 's1' ? 'bench' : p.slotType), scores: [] })
    expect(bench.players.map((p) => p.playerId)).toContain('s1')
  })
})

describe('taxi players never score', () => {
  it('saving the dynasty settings can no longer turn taxi scoring on, even over a stored "on"', async () => {
    m.configFindUnique.mockResolvedValue({ taxiScoringOn: true, regularSeasonWeeks: 14 })
    m.configUpsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L1', ...update }))
    await upsertDynastyConfig('L1', { taxiScoringOn: true })
    expect(m.configUpsert.mock.calls[0]![0].update.taxiScoringOn).toBe(false)
    expect(m.configUpsert.mock.calls[0]![0].create.taxiScoringOn).toBe(false)
  })
})
