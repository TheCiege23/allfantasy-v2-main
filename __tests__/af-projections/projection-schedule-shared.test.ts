// @vitest-environment node
/**
 * Each team's games are counted once for every league of a sport, not once per league (2026-12-25): the count held the
 * only thread of the web server while one person's 100 leagues were priced.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const findGames = vi.fn()
vi.mock('@/lib/prisma', () => ({ prisma: { sportsGame: { findMany: (...a: unknown[]) => findGames(...a) } } }))

import { loadProjectionSchedule } from '@/lib/af-projections/leagueProjectionSchedule'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'

const WEEKS = 17
let counted = 0
const load = (week: number, now = '2026-12-25T15:30:05Z', day?: string) =>
  loadProjectionSchedule({ sport: 'NFL', season: 2026, week, day, now: new Date(now) })

beforeEach(() => {
  setSharedReadCacheForTests(true)
  counted = 0
  findGames.mockReset().mockResolvedValue(Array.from({ length: WEEKS }, (_, i) => ({
    startTime: new Date(Date.UTC(2026, 8, 13 + 7 * i, 17)), week: i + 1, awayTeam: 'BUF', status: 'scheduled',
    seasonType: 'regular', source: 'feed', get homeTeam() { counted++; return 'KC' },
  })))
})
afterEach(() => setSharedReadCacheForTests(false))

it('counts the games once for two leagues in the same week, and gives both the same answer', async () => {
  const [first, together] = await Promise.all([load(15), load(15)])
  const after = await load(15, '2026-12-25T15:30:50Z')
  expect(counted).toBe(WEEKS)
  expect(first.get('KC')).toEqual({ weekGames: 1, seasonGames: 17, remainingGames: 2 })
  expect(together).toBe(first)
  expect(after).toBe(first)
})

it('counts again for another week, another day or a later minute', async () => {
  await load(15)
  expect((await load(16, '2026-12-25T15:30:05Z', '2026-12-27')).get('KC')).toMatchObject({ weekGames: 1, dayGames: 1 })
  expect((await load(16)).get('KC')).not.toHaveProperty('dayGames')
  // Week 16 is over by then, so one game is left.
  expect((await load(15, '2026-12-28T15:30:05Z')).get('KC')).toMatchObject({ remainingGames: 1 })
  expect(counted).toBe(4 * WEEKS)
})

it('does not keep a failed read', async () => {
  findGames.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue([])
  await expect(load(15)).rejects.toThrow('down')
  expect((await load(15)).size).toBe(0)
})
