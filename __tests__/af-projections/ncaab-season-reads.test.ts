// @vitest-environment node
/** Every college basketball league graded used to load the season's box scores and totals again (2026-12-27). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ boxes: vi.fn(), totals: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: { playerGameStat: { findMany: db.boxes }, fantasyStatLine: { findMany: db.totals } },
}))

import { loadNcaabGameRates, loadNcaabSeasonPlayers } from '@/lib/af-projections/ncaabGameRates'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'

const MINUTE = 60_000
const start = new Date('2026-12-27T15:00:00Z')
const at = (minutes: number) => {
  const now = new Date(start.getTime() + minutes * MINUTE)
  vi.setSystemTime(now)
  return now
}
const box = (points: number) => ({
  playerId: 'guard', team: 'DUKE', gameDate: new Date('2026-12-20'),
  normalizedStatMap: { seasonType: 'regular', gameFinal: true, stats: { minutes: 30, points } },
})

beforeEach(() => {
  vi.useFakeTimers({ now: start })
  setSharedReadCacheForTests(true)
  db.boxes.mockReset().mockResolvedValue([box(20)])
  db.totals.mockReset().mockResolvedValue([
    { playerId: 'played', stats: { regular_season: { games_played: 9, points: 90 } } },
    { playerId: 'never-played', stats: {} },
  ])
})
afterEach(() => {
  setSharedReadCacheForTests(false)
  vi.useRealTimers()
})

it('reads the box scores once for 15 minutes, then picks up a new final', async () => {
  expect((await loadNcaabGameRates(2026, at(0))).get('guard')?.games).toBe(1)
  await loadNcaabGameRates(2026, at(14))
  expect(db.boxes).toHaveBeenCalledTimes(1)

  db.boxes.mockResolvedValue([box(20), box(30)])
  expect((await loadNcaabGameRates(2026, at(16))).get('guard')?.games).toBe(2)
  expect(db.boxes).toHaveBeenCalledTimes(2)
})

it('does not keep a failed box score read', async () => {
  db.boxes.mockRejectedValueOnce(new Error('down'))
  await expect(loadNcaabGameRates(2027, at(0))).rejects.toThrow('down')
  expect((await loadNcaabGameRates(2027, at(0))).size).toBe(1)
})

it('reads who played this season once for every league, one season at a time', async () => {
  expect([...(await loadNcaabSeasonPlayers(2026))]).toEqual(['played'])
  await loadNcaabSeasonPlayers(2026)
  expect(db.totals).toHaveBeenCalledTimes(1)
  await loadNcaabSeasonPlayers(2025)
  expect(db.totals.mock.calls.map(([query]) => query.where.season)).toEqual(['2026', '2025'])
})
