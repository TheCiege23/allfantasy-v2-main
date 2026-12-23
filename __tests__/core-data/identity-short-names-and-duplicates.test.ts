/**
 * The three players the first real Yahoo import could not match (2026-12-22), with the registry rows
 * production held for them, and the look-alikes that must still be refused.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryResolutionCache } from '@/lib/shared-services/player-identity/ResolutionCache'
import { resolvePlayers } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'

type Row = Record<string, string | null>
const db = vi.hoisted(() => ({ rows: [] as Array<Record<string, string | null>> }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: async () => [] },
    playerIdentityMap: {
      findMany: async ({ where }: { where: { sport: string; OR: Array<{ normalizedName?: { in?: string[]; endsWith?: string } }> } }) =>
        db.rows.filter((r) => r.sport === where.sport && where.OR.some(({ normalizedName: n }) =>
          n?.in?.includes(r.normalizedName!) || (n?.endsWith && r.normalizedName!.endsWith(n.endsWith)))),
    },
  },
}))

const row = (id: string, normalizedName: string, position: string, currentTeam: string | null, sleeperId: string | null, more: Row = {}): Row => ({
  id, canonicalName: normalizedName, normalizedName, position, currentTeam, sport: 'NFL', sleeperId,
  espnId: null, mflId: null, fleaflickerId: null, fantraxId: null, dob: null, ...more,
})
const match = async (nameHint: string, positionHint?: string, teamHint?: string, sport = 'NFL') =>
  (await resolvePlayers([{ provider: 'yahoo', sport, sourceId: '1', nameHint, positionHint, teamHint }], { cache: new InMemoryResolutionCache() }))[0]
    .player?.canonicalPlayerId ?? null

beforeEach(() => {
  db.rows = [
    row('ward', 'cameron ward', 'QB', 'TEN', '12522'),
    row('okonkwo', 'chigoziem okonkwo', 'TE', 'WAS', '8210'),
    row('rodriguez-empty', 'chris rodriguez', 'RB', 'JAX', null),
    row('rodriguez', 'chris rodriguez', 'RB', 'JAX', '10219', { espnId: '4362619' }),
  ]
})

describe('NFL players a provider names differently, or we hold twice', () => {
  it('matches all three from the owner’s import, with Yahoo’s club spelling', async () => {
    expect(await match('Cam Ward', 'QB', 'Ten')).toBe('ward')
    expect(await match('Chig Okonkwo', 'TE', 'Was')).toBe('okonkwo')
    expect(await match('Chris Rodriguez Jr.', 'RB', 'Jax')).toBe('rodriguez')
  })

  it('refuses a short name when the club, position, first name or evidence does not fit', async () => {
    expect(await match('Cam Ward', 'QB', 'Dal')).toBeNull()
    expect(await match('Cam Ward', 'CB', 'Ten')).toBeNull()
    expect(await match('Jay Ward', 'QB', 'Ten')).toBeNull()
    expect(await match('Cam Ward', 'QB')).toBeNull()
    expect(await match('Cam Ward', undefined, 'Ten')).toBeNull()
  })

  it('refuses a short name that fits two players', async () => {
    db.rows.push(row('camden', 'camden ward', 'QB', 'TEN', '999'))
    expect(await match('Cam Ward', 'QB', 'Ten')).toBeNull()
  })

  it('prefers the player actually filed under the name', async () => {
    db.rows.push(row('exact', 'cam ward', 'QB', 'TEN', '777'))
    expect(await match('Cam Ward', 'QB', 'Ten')).toBe('exact')
  })

  it('refuses duplicates that could be two people', async () => {
    db.rows[2]!.espnId = '555'
    expect(await match('Chris Rodriguez', 'RB', 'Jax')).toBeNull()
    db.rows[2]!.espnId = null
    db.rows[2]!.dob = '1990-01-01'
    db.rows[3]!.dob = '2000-01-01'
    expect(await match('Chris Rodriguez', 'RB', 'Jax')).toBeNull()
  })

  it('refuses duplicates without a club to check', async () => {
    expect(await match('Chris Rodriguez', 'RB')).toBeNull()
  })

  it('leaves other sports to exact names', async () => {
    db.rows = [row('nba', 'cameron johnson', 'SF', 'DEN', null, { sport: 'NBA', sleeperNbaId: '1' })]
    expect(await match('Cam Johnson', 'SF', 'DEN', 'NBA')).toBeNull()
  })
})
