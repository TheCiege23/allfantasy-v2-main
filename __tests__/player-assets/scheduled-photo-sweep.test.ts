/**
 * The nightly photo sweep moves on from players nobody has a photo of (2026-12-24).
 *
 * Production: the college run picked the 500 players with the oldest `lastSyncedAt`. A failed lookup does
 * not move that date, so it retried the same 500 every night while about 27,500 others were never tried.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Args = { where: { imageUrl?: null; position?: unknown; id?: { gt?: string; lte?: string; in?: string[]; notIn?: string[] } }; take?: number; orderBy?: { id?: string } }
const h = vi.hoisted(() => ({ players: [] as string[], photos: new Set<string>(), tried: [] as string[], bookmark: null as unknown, cacheDown: false, stopAfter: Infinity }))

vi.mock('@/lib/prisma', () => ({ prisma: {
  player: {
    findMany: async ({ where, take, orderBy }: Args) => {
      if (where.imageUrl !== null) return []
      const { gt, lte, notIn = [] } = where.id ?? {}
      const rows = h.players.filter((id) => !h.photos.has(id) && !notIn.includes(id) && (!gt || id > gt) && (!lte || id <= lte))
      // Table order unless the query sorts by id, as `lastSyncedAt` ties do.
      return (orderBy?.id ? [...rows].sort() : rows).slice(0, take).map((id) => ({ id, name: id, team: 'UGA', sport: 'NCAAF', position: 'WR', providerIds: {} }))
    },
    update: async () => ({}),
  },
  playerImage: { findMany: async () => [], findFirst: async () => null },
  sportsPlayer: { updateMany: async () => ({}), findMany: async () => [] },
  sportsDataCache: {
    findUnique: async () => { if (h.cacheDown) throw new Error('down'); return h.bookmark },
    upsert: async ({ create }: { create: unknown }) => { if (h.cacheDown) throw new Error('down'); h.bookmark = create },
  },
} }))
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({ recordSyncJobRun: vi.fn(async () => undefined) }))
vi.mock('@/lib/sport-teams/teamImageStore', () => ({ TEAM_IMAGE_TYPE_LOGO: 'logo', writePrimaryTeamImage: vi.fn() }))
vi.mock('@/lib/player-assets/resolvePlayerHeadshot', () => ({
  createBatchPlayerHeadshotResolver: async () => ({
    resolve: async ({ playerId }: { playerId: string }) => {
      h.tried.push(playerId)
      if (h.tried.length >= h.stopAfter) vi.setSystemTime(Date.now() + 600_000)
      return { imageUrl: null, source: 'none', confidence: 'none' }
    },
    stats: () => ({ clearSportsCacheSize: 0, sport: 'NCAAF' }),
  }),
}))
vi.mock('@/lib/player-assets/playerImageStore', async (original) => ({
  ...(await original<typeof import('@/lib/player-assets/playerImageStore')>()),
  listDetectablyWrongPlayerImageIds: async () => [],
}))

import { GET } from '@/app/api/cron/sync-player-images/route'

/** One night's run: the players it tried. */
async function night(limit = 3, extra = '') {
  h.tried = []
  const done = GET(new Request(`https://worker.invalid/api/cron/sync-player-images?sport=NCAAF&scope=players&limit=${limit}${extra}`) as never)
  await vi.runAllTimersAsync()
  expect((await done).status).toBe(200)
  return h.tried
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 24, 9, 10))
  Object.assign(h, { players: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'], photos: new Set(), tried: [], bookmark: null, cacheDown: false, stopAfter: Infinity })
})

describe('the scheduled photo sweep', () => {
  it('tries different players each night, reaches everyone, then starts over', async () => {
    expect(await night()).toEqual(['p1', 'p2', 'p3'])
    expect(await night()).toEqual(['p4', 'p5', 'p6'])
    expect(await night()).toEqual(['p7', 'p8', 'p1'])
  })

  it('resumes after the last player it reached when time runs out', async () => {
    h.stopAfter = 2
    expect(await night()).toEqual(['p1', 'p2'])
    h.stopAfter = Infinity
    expect(await night()).toEqual(['p3', 'p4', 'p5'])
  })

  it('does not move the bookmark on a dry run', async () => {
    await night()
    const before = h.bookmark
    expect(await night(3, '&dryRun=true')).toEqual([])
    expect(h.bookmark).toBe(before)
  })

  it('still runs when the bookmark cannot be read or saved', async () => {
    h.cacheDown = true
    expect(await night()).toEqual(['p1', 'p2', 'p3'])
  })
})
