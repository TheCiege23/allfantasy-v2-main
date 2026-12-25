// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  playerGameStat: { findMany: vi.fn() },
  sportsGame: { findMany: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'
import { loadObservedNbaTradeRates, readNbaAppearanceWin } from '@/lib/decision-os/trade/nbaTradeStatRates'

const appearance = {
  playerId: 'nba-player', gameId: 'game-one', gameDate: new Date('2026-12-04'), season: 2026,
  source: 'rolling_insights_live', team: 'BOS', opponent: 'NYK', statPayload: { points: 4, minutes: '08:00' },
}
const final = {
  externalId: 'game-one', season: 2026, startTime: new Date('2026-12-05T01:30:00Z'),
  homeTeam: 'BOS', awayTeam: 'NYK', homeScore: 90, awayScore: 99,
}

describe('NBA trade team-result scoring', () => {
  it('matches an actual appearance to the final score using the Eastern game date', () => {
    expect(readNbaAppearanceWin(appearance, final)).toBe(0)
    expect(readNbaAppearanceWin({ ...appearance, team: 'NYK', opponent: 'BOS' }, final)).toBe(1)
  })

  it('leaves a DNP, missing score, wrong team, tied score, or wrong date unobserved', () => {
    expect(readNbaAppearanceWin({ ...appearance, statPayload: { points: 0, minutes: 0 } }, final)).toBeUndefined()
    expect(readNbaAppearanceWin(appearance, { ...final, homeScore: null })).toBeUndefined()
    expect(readNbaAppearanceWin(appearance, { ...final, homeScore: 99 })).toBeUndefined()
    expect(readNbaAppearanceWin({ ...appearance, opponent: 'LAL' }, final)).toBeUndefined()
    expect(readNbaAppearanceWin({ ...appearance, gameDate: new Date('2026-12-05') }, final)).toBeUndefined()
  })

  it('includes an explicitly recorded official appearance even without a separate score row', () => {
    expect(readNbaAppearanceWin({ ...appearance, source: 'nba_official_live',
      statPayload: { ...appearance.statPayload, nba_wins: 1, nba_losses: 0 } }, undefined)).toBe(1)
  })

  it('calculates complementary win and loss rates without filling another scoring rule with zero', async () => {
    db.playerGameStat.findMany.mockResolvedValue([appearance, {
      ...appearance, gameId: 'game-two', team: 'NYK', opponent: 'BOS',
    }])
    db.sportsGame.findMany.mockResolvedValue([final, { ...final, externalId: 'game-two' }])
    const rates = await loadObservedNbaTradeRates(['nba-player'], 2026, new Date('2026-12-08'),
      [{ key: 'nba_wins' }, { key: 'nba_losses' }, { key: 'nba_flagrant_fouls' }], 2)
    expect(rates.get('nba-player')).toEqual({ nba_wins: 0.5, nba_losses: 0.5 })
    expect(db.sportsGame.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ source: 'rolling_insights', seasonType: 'regular',
        status: { in: ['final', 'completed'] } }),
    }))
  })
})

describe('one read for every league with the same rules', () => {
  const box = { points: 11, total_rebounds: 12, assists: 3, steals: 1, blocks: 0, minutes: '30:00' }
  const load = (ids: string[], keys: string[], now = '2026-12-08T20:00:00Z') =>
    loadObservedNbaTradeRates(ids, 2026, new Date(now), keys.map((key) => ({ key })), 1)

  afterEach(() => setSharedReadCacheForTests(false))

  it('shares the box scores between leagues, whatever order they list players and rules in', async () => {
    setSharedReadCacheForTests(true)
    db.playerGameStat.findMany.mockReset().mockResolvedValue([{ ...appearance, statPayload: box }])
    const first = await load(['nba-player', 'other'], ['dbl_dbl', 'trpl_dbl'])
    expect(first.get('nba-player')).toEqual({ dbl_dbl: 1, trpl_dbl: 0 })
    expect(await load(['other', 'nba-player'], ['trpl_dbl', 'dbl_dbl'], '2026-12-08T23:00:00Z')).toEqual(first)
    expect(db.playerGameStat.findMany).toHaveBeenCalledTimes(1)
  })

  it('reads again for other rules, other players or the next day', async () => {
    setSharedReadCacheForTests(true)
    db.playerGameStat.findMany.mockReset().mockResolvedValue([{ ...appearance, statPayload: box }])
    await load(['nba-player'], ['dbl_dbl'])
    await load(['nba-player'], ['trpl_dbl'])
    await load(['other'], ['dbl_dbl'])
    await load(['nba-player'], ['dbl_dbl'], '2026-12-09T20:00:00Z')
    expect(db.playerGameStat.findMany).toHaveBeenCalledTimes(4)
  })

  it('answers nothing when the read fails, and tries again on the next call', async () => {
    setSharedReadCacheForTests(true)
    db.playerGameStat.findMany.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue([{ ...appearance, statPayload: box }])
    expect((await load(['nba-player'], ['dbl_dbl'])).size).toBe(0)
    expect((await load(['nba-player'], ['dbl_dbl'])).get('nba-player')).toEqual({ dbl_dbl: 1 })
  })
})
