// @vitest-environment node
/** Every caller asking about the present shares one read of the injury list, also one that passes its clock (2026-12-25). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { sportsInjury: { findMany } } }))

import { resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { setSharedReadCacheForTests } from '@/lib/af-projections/sharedReadCache'

const HOUR = 3_600_000
const row = (playerName: string, status: string, team: string, hoursAgo: number) => {
  const at = new Date(Date.now() - hoursAgo * HOUR)
  return { playerName, status, type: null, description: null, date: at, week: 16, source: 'rolling_insights', fetchedAt: at, team, position: null }
}
const ask = (name: string, now?: Date, sport = 'NFL', team?: string) => resolveInjuryFacts({ sport, players: [{ name, team }], now })
const status = async (...a: Parameters<typeof ask>) => (await ask(...a)).byPlayer.values().next().value?.status

beforeEach(() => {
  setSharedReadCacheForTests(true)
  findMany.mockReset().mockResolvedValue([
    row('Ty Johnson', 'Questionable', 'Buffalo Bills', 30), row('Ty Johnson', 'Out', 'BUF', 1),
    row('Josh Allen', 'Out', 'JAX', 2), row('Josh Allen', 'Questionable', 'BUF', 2),
  ])
})
afterEach(() => setSharedReadCacheForTests(false))

it('reads once for callers with and without a clock, and answers each about its own player', async () => {
  expect(await Promise.all([status('Ty Johnson', new Date()), status('Ty Johnson'), status('Josh Allen', new Date(), 'NFL', 'BUF')]))
    .toEqual(['Out', 'Out', 'Questionable'])
  expect((await ask('Josh Allen', new Date())).ambiguous).toEqual(['Josh Allen'])
  expect(await status('Nobody Hurt', new Date())).toBeUndefined()
  expect(findMany).toHaveBeenCalledTimes(1)
})

it('measures age by the clock of the caller, not of whoever read first', async () => {
  await ask('Ty Johnson')
  const now = new Date(Date.now() + 60_000)
  const fact = (await ask('Ty Johnson', now)).byPlayer.values().next().value
  expect(fact?.ageHours).toBeCloseTo(1 + 1 / 60, 2)
  expect(findMany).toHaveBeenCalledTimes(1)
})

it('gives a caller set to another time, and another sport, its own read', async () => {
  await ask('Ty Johnson')
  const then = new Date(Date.now() - 24 * HOUR)
  await ask('Ty Johnson', then)
  expect(findMany.mock.calls[1]![0].where.expiresAt).toEqual({ gt: then })
  await ask('Ty Johnson', new Date(), 'NBA')
  expect(findMany).toHaveBeenCalledTimes(3)
})

it('does not keep a failed read', async () => {
  findMany.mockRejectedValueOnce(new Error('down'))
  expect(await status('Ty Johnson', new Date())).toBeUndefined()
  expect(await status('Ty Johnson', new Date())).toBe('Out')
})
