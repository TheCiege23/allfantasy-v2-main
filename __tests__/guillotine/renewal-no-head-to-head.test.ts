/**
 * Year two of a Guilly league is built like year one: no head-to-head schedule and no playoffs.
 *
 * `ensureNextRedraftSeasonShell` used to generate a round-robin for every league it renewed, so a
 * guillotine league's second season paired survivors with chopped, emptied teams in matchups that
 * can never go final — the first season's writer (`ensureScheduleForNewSeason`) skips guillotine.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ isGuillotineLeague: vi.fn(), getGuillotineConfig: vi.fn(async (): Promise<{ eliminationEndWeek: number | null } | null> => null) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: m.isGuillotineLeague, getGuillotineConfig: m.getGuillotineConfig }))

import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'

function makeDb() {
  let n = 0
  return {
    redraftSeason: {
      findUnique: vi.fn(async () => ({ sport: 'NBA', season: 2026, totalWeeks: 22, playoffStartWeek: 19, medianGame: false })),
      findFirst: vi.fn(async () => null),
      createMany: vi.fn(async (_input: unknown) => ({ count: 1 })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 's-2027' })),
    },
    league: {
      findFirst: vi.fn(async () => ({ id: 'L1', userId: 'u-a', settings: {}, survivorMode: false, teams: [] })),
      update: vi.fn(async () => ({})),
    },
    redraftRoster: {
      findMany: vi.fn(async () =>
        ['u-a', 'u-b', 'u-c', 'u-d'].map((ownerId) => ({ ownerId, ownerName: ownerId, teamName: null, avatarUrl: null })),
      ),
      create: vi.fn(async () => ({ id: `r${++n}` })),
    },
    redraftMatchup: { create: vi.fn(async () => ({})) },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('renewing a guillotine league', () => {
  it('🛑 creates the next season with no head-to-head matchups and no playoffs', async () => {
    m.isGuillotineLeague.mockResolvedValue(true)
    const db = makeDb()
    const next = await ensureNextRedraftSeasonShell('L1', 's-2026', db as any)
    expect(next).toEqual({ id: 's-2027', season: 2027 })
    const data = (db.redraftSeason.createMany.mock.calls[0] as any)[0].data
    expect(data.playoffStartWeek).toBe(data.totalWeeks + 1)
    expect(db.redraftMatchup.create).not.toHaveBeenCalled()
    expect(db.redraftRoster.create).toHaveBeenCalledTimes(4)
    expect(db.league.update).toHaveBeenCalledWith({ where: { id: 'L1' }, data: { season: 2027 } })
  })

  it('runs to the last chop week when the finished season was a one-week import', async () => {
    m.isGuillotineLeague.mockResolvedValue(true)
    m.getGuillotineConfig.mockResolvedValueOnce({ eliminationEndWeek: 18 })
    const db = makeDb()
    db.redraftSeason.findUnique.mockResolvedValue({ sport: 'NFL', season: 2026, totalWeeks: 1, playoffStartWeek: 2, medianGame: false })
    await ensureNextRedraftSeasonShell('L1', 's-2026', db as any)
    const data = (db.redraftSeason.createMany.mock.calls[0] as any)[0].data
    expect(data).toMatchObject({ totalWeeks: 18, playoffStartWeek: 19 })
  })

  it('[control] a redraft league still gets its schedule and keeps its playoff week', async () => {
    m.isGuillotineLeague.mockResolvedValue(false)
    const db = makeDb()
    await ensureNextRedraftSeasonShell('L1', 's-2026', db as any)
    expect((db.redraftSeason.createMany.mock.calls[0] as any)[0].data.playoffStartWeek).toBe(19)
    expect(db.redraftMatchup.create.mock.calls.length).toBeGreaterThan(0)
  })
})
