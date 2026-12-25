/** The photo sweep spends its time on current players, not former ones (2026-12-25). */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Args = { where: { imageUrl?: null; id?: { gt?: string; lte?: string; in?: string[]; notIn?: string[] } }; take?: number }
const h = vi.hoisted(() => ({
  photoless: [] as string[], stale: [] as string[], wrong: [] as string[], tried: [] as string[],
  current: [] as string[] | Error, bookmark: null as unknown,
}))
const row = (id: string) => ({ id, name: id, team: 'NYY', sport: 'MLB', position: 'UTIL', providerIds: {} })

vi.mock('@/lib/prisma', () => ({ prisma: {
  $queryRaw: async () => { if (h.current instanceof Error) throw h.current; return h.current.map((id) => ({ id })) },
  player: {
    findMany: async ({ where, take }: Args) => {
      if (where.imageUrl !== null) return (where.id?.in ?? []).map(row)
      const { gt, lte, notIn = [] } = where.id ?? {}
      return [...h.photoless].sort().filter((id) => !notIn.includes(id) && (!gt || id > gt) && (!lte || id <= lte)).slice(0, take).map(row)
    },
    update: async () => ({}),
  },
  playerImage: {
    findMany: async ({ take }: { take?: number }) => h.stale.slice(0, take).map((playerId) => ({ playerId })),
    findFirst: async () => null,
  },
  sportsPlayer: { updateMany: async () => ({}), findMany: async () => [] },
  sportsDataCache: { findUnique: async () => h.bookmark, upsert: async ({ create }: { create: unknown }) => { h.bookmark = create } },
} }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/canonical/backfillCanonical', () => ({ backfillCanonicalPlayers: vi.fn(async () => undefined) }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ recordSyncJobRun: vi.fn(async () => undefined) }))
vi.mock('@/lib/sport-teams/teamImageStore', () => ({ TEAM_IMAGE_TYPE_LOGO: 'logo', writePrimaryTeamImage: vi.fn() }))
vi.mock('@/lib/player-assets/resolvePlayerHeadshot', () => ({
  createBatchPlayerHeadshotResolver: async () => ({
    resolve: async ({ playerId }: { playerId: string }) => { h.tried.push(playerId); return { imageUrl: null, source: 'none', confidence: 'none' } },
    stats: () => ({ clearSportsCacheSize: 0, sport: 'MLB' }),
  }),
}))
vi.mock('@/lib/player-assets/playerImageStore', async (original) => ({
  ...(await original<typeof import('@/lib/player-assets/playerImageStore')>()),
  listDetectablyWrongPlayerImageIds: async () => h.wrong,
}))

import { GET } from '@/app/api/cron/sync-player-images/route'

async function run(limit: number, extra = '') {
  h.tried = []
  const done = GET(new Request(`https://worker.invalid/api/cron/sync-player-images?sport=MLB&scope=players&limit=${limit}${extra}`) as never)
  await vi.runAllTimersAsync()
  expect((await done).status).toBe(200)
  // The priority and general tiers can return the same player here, because this mock ignores positions.
  return [...new Set(h.tried)]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 25, 5, 10))
  Object.assign(h, { photoless: [], stale: [], wrong: [], tried: [], current: [], bookmark: null })
})

describe('the photo sweep and former players', () => {
  it('looks up current players only, night after night', async () => {
    h.photoless = ['a-former', 'b-now', 'c-former', 'd-now', 'e-now']
    h.current = ['b-now', 'd-now', 'e-now']
    expect(await run(2)).toEqual(['b-now', 'd-now'])
    expect((await run(2))[0]).toBe('e-now')
  })

  it('reaches a current player who sits behind thousands of former ones', async () => {
    h.photoless = [...Array.from({ length: 2_500 }, (_, i) => `a-former-${String(i).padStart(5, '0')}`), 'z-now']
    h.current = ['z-now']
    expect(await run(5)).toEqual(['z-now'])
  })

  it('refreshes the oldest photos of current players, even when older former ones fill the queue', async () => {
    h.stale = ['old-former-1', 'old-former-2', 'now-1', 'now-2', 'now-3']
    h.current = ['now-1', 'now-2', 'now-3']
    expect(await run(2)).toEqual(['now-1', 'now-2'])
  })

  it('still replaces a photo of the wrong person on a former player', async () => {
    h.wrong = ['former-with-wrong-face']
    h.current = ['someone-else']
    expect(await run(5)).toEqual(['former-with-wrong-face'])
  })

  it('covers everyone when it cannot tell who is current', async () => {
    h.photoless = ['a-former', 'b-now']
    for (const unknown of [new Error('database busy'), [] as string[]]) {
      h.bookmark = null
      h.current = unknown
      expect(await run(5)).toEqual(['a-former', 'b-now'])
    }
  })

  it('covers everyone on a hand-run backfill', async () => {
    h.photoless = ['a-former', 'b-now']
    h.current = ['b-now']
    expect(await run(5, '&backfill=1')).toEqual(['a-former', 'b-now'])
  })
})
