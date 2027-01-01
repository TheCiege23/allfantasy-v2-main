/**
 * How the projection writer hands its rows over: a batch at a time, one statement at a time, and with the counts and
 * errors it always reported. The stored rows themselves are checked against a real PostgreSQL in
 * save-projection-rows-db.test.ts. Driven through a prisma double; nothing here touches a database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  players: 250,
  open: 0,
  mostOpen: 0,
  /** The rows of each statement, read back from the JSON it was sent. */
  batches: [] as Array<Array<{ playerId: string; playerName: string }>>,
  single: [] as string[],
  refuse: null as string | null,
}))

const call = vi.hoisted(() => async (work: () => void) => {
  state.open++
  state.mostOpen = Math.max(state.mostOpen, state.open)
  await new Promise((resolve) => setTimeout(resolve, 0))
  try {
    work()
  } finally {
    state.open--
  }
})

vi.mock('@/lib/prisma', () => ({
  prisma: {
    fantasyStatLine: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    playerGameStat: {
      findFirst: vi.fn(async (args: any) => (args?.where?.season?.lt != null ? null : { season: 2026 })),
      findMany: vi.fn(async () =>
        Array.from({ length: state.players }, (_, n) => n).flatMap((n) =>
          // The last ten played once, below the engine's two-game floor, so they are refused.
          ['05', '12'].slice(0, n >= state.players - 10 ? 1 : 2).map((day) => ({
            playerId: `p${n}`,
            gameId: `202609${day}-1:fielders`,
            season: 2026,
            team: 'RAC',
            gameDate: new Date(`2026-09-${day}T04:00:00Z`),
            normalizedStatMap: { group: 'fielders', position: 'Forward', stats: { goals: 1, minutes_played: 90 } },
          })),
        ),
      ),
    },
    depthChart: { findMany: vi.fn(async () => []) },
    sportsInjury: { findMany: vi.fn(async () => []) },
    playerIdentityMap: {
      findMany: vi.fn(async () =>
        Array.from({ length: state.players }, (_, n) => ({ id: `p${n}`, canonicalName: `Player ${n}`, sleeperId: null })),
      ),
    },
    sportsGame: { aggregate: vi.fn(async () => ({ _max: { season: 2026 } })) },
    aFProjectionSnapshot: {
      upsert: vi.fn((args: any) =>
        call(() => {
          if (args.create.playerId === state.refuse) throw new Error(`cannot store ${args.create.playerId}`)
          state.single.push(args.create.playerId)
        }),
      ),
    },
    fantasyProjection: { upsert: vi.fn(async () => ({})) },
    $executeRaw: vi.fn((_sql: TemplateStringsArray, json: string) =>
      call(() => {
        const rows = JSON.parse(json)
        if (rows.some((r: { playerId: string }) => r.playerId === state.refuse)) throw new Error('the whole batch is refused')
        state.batches.push(rows)
      }),
    ),
  },
}))
vi.mock('@/lib/sports-data/sleeperMarketService', () => ({ getWeekBoard: vi.fn(async () => null) }))

import { writeAfProjectionSnapshots } from '@/lib/af-projections/writeAfProjectionSnapshots'

beforeEach(() => {
  Object.assign(state, { open: 0, mostOpen: 0, batches: [], single: [], refuse: null })
})

describe('the projection writer saves in batches', () => {
  it('sends 100 players per statement, never two at once, and every player once', async () => {
    const result = await writeAfProjectionSnapshots({ sport: 'SOCCER' })
    expect(state.batches.map((b) => b.length)).toEqual([100, 100, 40])
    expect(new Set(state.batches.flat().map((r) => r.playerId)).size).toBe(240)
    expect(state.single).toEqual([])
    // The worker's pool holds five connections and other jobs need them.
    expect(state.mostOpen).toBe(1)
    expect(result).toMatchObject({ written: 240, refused: 10, refusalsByReason: { insufficient_sample: 10 }, errors: [] })
    expect(result.saving.rowsSavedOneByOne).toBe(0)
  })

  it('saves a refused batch one player at a time, so a bad row costs only itself', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    state.refuse = 'p150'
    const result = await writeAfProjectionSnapshots({ sport: 'SOCCER' })
    expect(state.batches.map((b) => b.length)).toEqual([100, 40])
    expect(state.single).toHaveLength(99)
    expect(state.single).not.toContain('p150')
    expect(result).toMatchObject({ written: 239, refused: 10, errors: ['Player 150: cannot store p150'] })
    expect(result.saving.rowsSavedOneByOne).toBe(100)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('saves nothing on a dry run', async () => {
    const result = await writeAfProjectionSnapshots({ sport: 'SOCCER', dryRun: true })
    expect(result.written).toBe(240)
    expect([state.batches, state.single]).toEqual([[], []])
  })
})
