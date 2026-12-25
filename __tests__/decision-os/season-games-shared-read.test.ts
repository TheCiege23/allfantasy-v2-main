// @vitest-environment node
/** A season's games are read once for everyone who asks within five minutes, not once per request (2026-12-25). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ fantasy: vi.fn(), generic: vi.fn(), sports: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    fantasyScheduleGame: { findMany: db.fantasy },
    gameSchedule: { findMany: db.generic },
    sportsGame: { findMany: db.sports },
  },
}))

import { loadScheduleGameRows } from '@/lib/decision-os/world/port'
import { resolveScheduleContext } from '@/lib/decision-os/world/scheduleBye'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'

const at = new Date('2026-12-25T15:00:00Z')
/** Kansas City is off in week 2; Buffalo and Dallas play every week. */
const games = [['KC', 'BUF', 1], ['DAL', 'NYG', 1], ['BUF', 'DAL', 2], ['KC', 'DAL', 3], ['BUF', 'NYG', 3]].map(([homeTeam, awayTeam, week]) => ({
  sport: 'NFL', season: 2026, week, homeTeam, awayTeam, startTime: at, status: 'final', source: 'feed', fetchedAt: at, expiresAt: at, updatedAt: at,
}))
const bye = async (team: string) =>
  (await resolveScheduleContext({ sport: 'NFL', season: 2026, currentWeek: null, teams: [team] })).byTeam.get(team)?.byeWeek

beforeEach(() => {
  setSharedReadCacheForTests(true)
  db.fantasy.mockReset().mockResolvedValue([])
  db.generic.mockReset().mockResolvedValue([])
  db.sports.mockReset().mockResolvedValue(games)
})
afterEach(() => setSharedReadCacheForTests(false))

it('reads the season once for several requests, and each gets its own right answer', async () => {
  expect(await Promise.all([bye('KC'), bye('BUF'), bye('KC')])).toEqual([2, null, 2])
  expect(await bye('KC')).toBe(2)
  for (const read of [db.fantasy, db.generic, db.sports]) expect(read).toHaveBeenCalledTimes(1)
})

it('reads again for another season, another sport, or named teams', async () => {
  await loadScheduleGameRows('NFL', 2026)
  await loadScheduleGameRows('NFL', 2025)
  await loadScheduleGameRows('NCAAF', 2026)
  await loadScheduleGameRows('NFL', 2026, ['KC'])
  await loadScheduleGameRows('NFL', 2026, ['KC'])
  expect(db.sports).toHaveBeenCalledTimes(5)
})

it('answers with what it has when the games read fails, and does not keep that answer', async () => {
  db.fantasy.mockResolvedValue([{ ...games[0], season: '2026', kickoffTime: at }])
  db.sports.mockRejectedValueOnce(new Error('down'))
  expect(await loadScheduleGameRows('NFL', 2026)).toHaveLength(1)
  expect(await loadScheduleGameRows('NFL', 2026)).toHaveLength(5)
})

it('still fails when the first two reads fail, and tries again next time', async () => {
  db.generic.mockRejectedValueOnce(new Error('down'))
  await expect(loadScheduleGameRows('NFL', 2026)).rejects.toThrow('down')
  expect(await loadScheduleGameRows('NFL', 2026)).toHaveLength(5)
})
