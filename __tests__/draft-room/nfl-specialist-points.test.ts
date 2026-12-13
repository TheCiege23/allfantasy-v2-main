// @vitest-environment node
import { expect, it, vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import type { NormalizedDraftEntry } from '@/lib/draft-sports-models/types'
import { specialistPoints } from '@/lib/draft-room/nflSpecialistDraftProjection'
import { applyPositionAwareProjectionFallbacks } from '@/lib/draft-room/position-aware-projection-fallback'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

const defender = { playerId: '1234', name: 'D. Example Jr.', team: 'BAL', position: 'CB' }
const line = { ...defender, stats: { idp_tkl: 3, idp_sack: 1, pts_ppr: 40, def_td: 1 } }
const rules = { idp_tkl: 2, idp_sack: 3, sack: 1, pts_ppr: 1, def_td: 6 }

it('prices defender components once with league IDP weights and refuses offensive-only leagues', () => {
  expect(specialistPoints(defender, line, rules)).toBe(9)
  expect(specialistPoints(defender, line, { sack: 1, rec: 1 })).toBeNull()
  expect(specialistPoints(defender, { ...line, stats: { idp_tkl: 0 } }, rules)).toBe(0)
  for (const mismatch of [{ team: 'CLE' }, { position: 'QB' }, { name: 'D Example' }, { stats: null }]) {
    expect(specialistPoints(defender, { ...line, ...mismatch }, rules)).toBeNull()
  }
})

it('prices a fullback only from measured offensive components and saved weights', () => {
  const fb = { ...defender, position: 'FB' }
  const scoring = { rush_yd: 0.1, rec: 0.5 }
  expect(specialistPoints(fb, { ...fb, stats: { rush_yd: 12, rec: 1 } }, scoring)).toBeCloseTo(1.7)
  expect(specialistPoints(fb, { ...fb, stats: { provider_stat_row: 1 } }, scoring)).toBeNull()
})

it('limits reads to eligible unpriced players, uses one fresh NFL week and preserves existing scores', async () => {
  const findMany = vi.fn().mockResolvedValue([{ playerId: '1234', stats: line }])
  const db = { playerSeasonStats: { findMany: vi.fn().mockResolvedValue([]) },
    fantasyProjection: { findFirst: vi.fn().mockResolvedValue({ week: 14 }), findMany } } as unknown as PrismaClient
  const entry = (id: string, points: number | null, namespace = 'sleeper') => ({
    ...defender, playerId: id, draftIdProvenance: { namespace }, display: { stats: { fantasyPointsPerGame: points } },
  } as NormalizedDraftEntry)
  const result = await applyPositionAwareProjectionFallbacks({ sport: 'NFL', leagueSeason: 2026,
    leagueSettings: { scoring_settings: rules }, prismaClient: db,
    entries: [entry('1234', null), entry('2345', 12), entry('3456', null, 'unknown')] })
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
    sport: 'NFL', season: '2026', source: 'sleeper', scoringPresetId: 'ppr', week: 14,
    playerId: { in: ['1234'] }, expiresAt: { gt: expect.any(Date) },
  } }))
  expect(result.entries.map(e => e.display.stats.fantasyPointsPerGame)).toEqual([9, 12, null])
  expect(result.entries[0].projectionSource).toBe('sleeper_weekly_league_scored')
  expect(result.diagnostics.stillMissingProjectionCount).toBe(1)
})
