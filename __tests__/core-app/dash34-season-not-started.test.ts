// @vitest-environment node
/**
 * Home's lineup alarms for a league whose season has not begun (audit of the /core home, 2026-12-29).
 *
 * A 2027 football league drafted early carries `in_season`, so it sat second on a December 2026 home as
 * "1 starter out" with its first game nine months away.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('@/lib/injuries/injurySyncState', () => ({ readInjurySyncFreshness: async () => null }))
vi.mock('@/lib/player-values/latestPlayerValueSnapshots', () => ({
  loadLatestPlayerValueSnapshots: vi.fn(async () => []),
}))

const now = new Date('2026-12-29T18:00:00Z')
const { rows } = vi.hoisted(() => ({ rows: (list: unknown[]) => ({ findMany: vi.fn(async () => list) }) }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    guillotineRosterState: rows([]),
    guillotineElimination: rows([]),
    leagueTeam: rows([
      { leagueId: 'L1', id: 'T1', teamName: 'Mine', ownerName: 'me', platformUserId: 'p1', externalId: '1', isCommissioner: false, isCoCommissioner: false },
    ]),
    sportsGame: rows([]),
    roster: rows([{ id: 'R1', leagueId: 'L1', playerData: { players: ['6038', '6039'], starters: ['6038', '0'] } }]),
    sportsPlayer: rows([{ sleeperId: '6038', name: 'Hurt Starter', position: 'WR', team: 'NYJ', sport: 'NFL', imageUrl: null }]),
    sportsInjury: rows([
      { playerName: 'Hurt Starter', status: 'Out', description: 'Concussion', date: new Date('2026-12-29T12:00:00Z'), position: 'WR', team: 'NYJ' },
    ]),
    league: rows([{ id: 'L1', platform: 'manual', guillotineMode: false, leagueVariant: null, settings: {} }]),
    weeklyMatchup: rows([]),
  },
}))

import { getDash34Data } from '@/lib/core-app/dash34'

const league = (season: number, status = 'in_season') => ({
  id: 'L1', name: 'Next Year', sport: 'NFL', status, season, platform: 'manual', platformLeagueId: 'M1',
  leagueType: 'redraft', settings: {}, hasUnifiedRecord: true, lastSyncedAt: null,
})
type Row = { id: string; hurtStarters?: number; emptyStarters?: number; flaggedStarters?: unknown[]; priority?: string }
const read = async (season: number, status?: string) => {
  const result = await getDash34Data('u1', [league(season, status)], now)
  return { text: JSON.stringify(result), row: ((result as { allLeagues?: Row[] }).allLeagues ?? []).find((l) => l.id === 'L1') }
}

beforeEach(() => { vi.clearAllMocks() })

describe('getDash34Data — a league whose season has not begun', () => {
  it('raises no lineup alarm, flags no starter, and still lists the league', { timeout: 60_000 }, async () => {
    const { text, row } = await read(2027)
    expect(row).toBeTruthy()
    expect(row?.hurtStarters ?? 0).toBe(0)
    expect(row?.emptyStarters ?? 0).toBe(0)
    expect(row?.flaggedStarters ?? []).toEqual([])
    expect(text).not.toContain('Hurt Starter')
  })

  it('CONTROL: the same league in the season being played keeps every alarm', { timeout: 60_000 }, async () => {
    const { text, row } = await read(2026)
    expect(row?.hurtStarters).toBe(1)
    expect(row?.flaggedStarters).toHaveLength(1)
    expect(text).toContain('Hurt Starter')
  })

  it('still says a live draft for next season needs you', { timeout: 60_000 }, async () => {
    expect((await read(2027, 'drafting')).row?.priority).toBe('draft')
  })
})
