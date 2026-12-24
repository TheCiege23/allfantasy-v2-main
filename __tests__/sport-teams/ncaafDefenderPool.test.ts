// @vitest-environment node
/** College defenders gained photos and a second row on 2026-12-24; the pool must read as it did before. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ players: [] as Array<Record<string, unknown>> }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: vi.fn(async () => h.players) },
    playerIdentityMap: { findMany: vi.fn(async () => []) },
    sportsInjury: { findMany: vi.fn(async () => []) },
  },
}))

const row = (id: string, name: string, position: string, source: string, imageUrl: string | null, team = 'University of Alabama') => ({
  id, name, position, team, teamId: null, status: null, sleeperId: null, externalId: id, age: 20, imageUrl, source, yearsExp: null,
})
const poolOf = async (limit: number, players: ReturnType<typeof row>[]) => {
  h.players = players
  const { getPlayerPoolForSport } = await import('@/lib/sport-teams/SportPlayerPoolResolver')
  return getPlayerPoolForSport('NCAAF', { limit })
}
beforeEach(() => vi.resetModules()) // the pool is memoised in-process

describe('NCAAF pool with photographed defenders', () => {
  it('a photo does not lift a defender over an offensive player when the list is cut', async () => {
    const pool = await poolOf(1, [
      row('1', 'Aaron Edge', 'DE', 'rolling_insights', 'https://x/edge.png'),
      row('2', 'Zack Receiver', 'WR', 'cfbd', 'https://x/wr.png'),
    ])
    expect(pool.map((p) => p.full_name)).toEqual(['Zack Receiver'])
  })

  it('lists one man once when CFBD says DL and Rolling Insights says DE, and keeps his photo', async () => {
    const pool = await poolOf(10, [
      row('1', 'Same Man', 'DE', 'rolling_insights', null),
      row('2', 'Same Man', 'DL', 'cfbd', 'https://x/same.png'),
    ])
    expect(pool.map((p) => [p.player_id, p.image_url])).toEqual([['2', 'https://x/same.png']])
  })

  it('keeps namesakes at two schools, and a namesake on offense', async () => {
    const pool = await poolOf(10, [
      row('1', 'Same Name', 'DE', 'rolling_insights', null),
      row('2', 'Same Name', 'DL', 'cfbd', null, 'Auburn University'),
      row('3', 'Same Name', 'WR', 'cfbd', null),
    ])
    expect(pool.map((p) => p.player_id).sort()).toEqual(['1', '2', '3'])
  })
})
