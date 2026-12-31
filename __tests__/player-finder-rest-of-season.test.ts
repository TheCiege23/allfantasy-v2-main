/**
 * "Rest of season" on Player Finder for basketball, hockey, baseball and college basketball (2026-12-30):
 * his projected points a game times the games his club REALLY has left.
 *
 * The stored season projection multiplies by 17, the football season, for every sport. The numbers here are
 * chosen so that 17 and the real count cannot be mistaken for each other.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ schedule: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    fantasyProjection: { findMany: vi.fn(async () => []) },
    playerGameStat: { findMany: vi.fn(async () => []) },
    league: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/core-app/playerCard', async () => {
  const { mergeNewsItems } = await vi.importActual<typeof import('@/lib/core-app/playerCard')>('@/lib/core-app/playerCard')
  return {
    mergeNewsItems,
    loadNews: vi.fn(async () => ({ available: false, reason: 'No recent item mentions this player.' })),
    loadPlayerBlurbs: vi.fn(async () => []),
    loadSchedule: vi.fn(async () => ({ schedule: { available: false, reason: 'x' }, byeWeek: null })),
  }
})
vi.mock('@/lib/odds/gameOddsReads', () => ({ readWeekMarketContextByTeam: vi.fn(async () => new Map()) }))
vi.mock('@/lib/af-projections/leagueProjectionSchedule', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadProjectionSchedule: h.schedule,
}))

import { projectionTeamKey } from '@/lib/af-projections/leagueProjectionSchedule'
import { clearPlayerDepthCache, getPlayerDepth } from '@/lib/core-app/playerDepth'
import type { PlayerDetail } from '@/lib/core-app/playerFinder'
import { reasonText } from '@/lib/core-app/playerFinderCopy'

const detail = (over: { sport?: string; team?: string | null; perGame?: number | null } = {}) =>
  ({
    player: { sport: over.sport ?? 'NHL', externalId: 'mc97', sleeperId: null, name: 'Connor McDavid', team: over.team === undefined ? 'Edmonton Oilers' : over.team, position: 'C', imageUrl: null },
    injury: { available: false, reason: 'x' },
    seasonStats: { available: false, reason: 'x' },
    scheduleWeek: null,
    game: { available: false, reason: 'x' },
    leagues: { available: false, reason: 'x' },
    afBaseline: over.perGame === null
      ? { available: false, reason: 'no season baseline is stored for this player' }
      : { available: true, data: { pointsPerGame: over.perGame ?? 17.6, season: 2026 } },
  }) as unknown as PlayerDetail

const club = (sport: string, team: string, remainingGames: number | null) =>
  new Map([[projectionTeamKey(sport, team)!, { weekGames: null, seasonGames: 82, remainingGames }]])

beforeEach(() => {
  clearPlayerDepthCache()
  h.schedule.mockReset()
})

describe('rest of season', () => {
  it('multiplies by the games his club has left, not by 17', async () => {
    h.schedule.mockResolvedValue(club('NHL', 'Edmonton Oilers', 48))
    const depth = await getPlayerDepth(detail())
    // 17.6 × 48. Seventeen games would have read 299.
    expect(depth.restOfSeason).toEqual({ available: true, data: { points: 845, games: 48 } })
    expect(h.schedule.mock.calls[0]![0]).toMatchObject({ sport: 'NHL', season: 2026, week: null })
  })

  it('finds his club whichever way each feed spells it', async () => {
    h.schedule.mockResolvedValue(club('NHL', 'EDM', 48))
    expect((await getPlayerDepth(detail())).restOfSeason).toMatchObject({ available: true, data: { games: 48 } })
  })

  it('says so, in both languages, when the club’s full schedule is not on file', async () => {
    h.schedule.mockResolvedValue(club('NHL', 'Edmonton Oilers', null))
    const { restOfSeason } = await getPlayerDepth(detail())
    expect(restOfSeason).toEqual({ available: false, reason: 'his club’s full schedule is not on file yet' })
    expect(reasonText((restOfSeason as { reason: string }).reason, 'es')).toBe('todavía no tenemos el calendario completo de su equipo')
  })

  it('is absent once the season is over, without a club, or with nothing to multiply', async () => {
    h.schedule.mockResolvedValue(club('NHL', 'Edmonton Oilers', 0))
    expect(await getPlayerDepth(detail())).not.toHaveProperty('restOfSeason')
    clearPlayerDepthCache()
    expect(await getPlayerDepth(detail({ team: null }))).not.toHaveProperty('restOfSeason')
    clearPlayerDepthCache()
    expect(await getPlayerDepth(detail({ perGame: null }))).not.toHaveProperty('restOfSeason')
  })

  it('never appears on a football card, and a failed read costs only this number', async () => {
    h.schedule.mockRejectedValue(new Error('database is away'))
    const depth = await getPlayerDepth(detail())
    expect(depth).not.toHaveProperty('restOfSeason')
    expect(depth.news).toBeDefined()
    h.schedule.mockClear()
    clearPlayerDepthCache()
    expect(await getPlayerDepth(detail({ sport: 'NFL', team: 'BUF' }))).not.toHaveProperty('restOfSeason')
    expect(h.schedule).not.toHaveBeenCalled()
  })
})
