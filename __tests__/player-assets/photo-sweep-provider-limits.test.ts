/**
 * The nightly photo job against TheSportsDB's limits (2026-12-24).
 *
 * Production: the job sent about 280 searches a minute to a source that documents 100, and read every refusal
 * as "this player has no photo". It also counted an old photo it could not refresh as refreshed, and asked
 * about the same ones again the next night. The route, resolver and provider below are the real ones; only the
 * network and the database are fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Photo = { url: string; expiresAt: Date }
const h = vi.hoisted(() => ({
  missing: [] as string[],
  photos: new Map<string, { url: string; expiresAt: Date }>(),
  bookmark: null as { data: { general: string | null } } | null,
  sentAt: [] as number[],
  searched: [] as string[],
  reply: (_name: string, _n: number): { status: number; body?: unknown } => ({ status: 200, body: { player: null } }),
  runs: [] as Array<{ status?: string; warnings: string[]; metadata: Record<string, unknown> }>,
  logos: [] as string[],
}))
// About what production has and takes: 30 teams, 150ms each. The player passes stop a moment BEFORE the time is
// up, so with one instant logo the old order (logos last) looked fine here while saving next to none for real.
const { LOGOS_PER_SPORT, LOGO_WRITE_MS } = vi.hoisted(() => ({ LOGOS_PER_SPORT: 30, LOGO_WRITE_MS: 150 }))
const row = (id: string) => ({ id, name: id, team: null, sport: 'NHL', position: 'C', providerIds: {} })

vi.mock('@/lib/prisma', () => {
  const playerImage = {
    findMany: async () => [...h.photos].filter(([, p]) => p.expiresAt < new Date()).map(([playerId]) => ({ playerId })),
    findFirst: async ({ where }: { where: { playerId: string } }) => {
      const p = h.photos.get(where.playerId)
      return p ? { ...p, provider: 'sportsdb', confidence: 1, fetchedAt: null, rawPayload: { headshotResolver: 'v2' } } : null
    },
    updateMany: async ({ where, data }: { where: { playerId: string }; data: Partial<Photo> }) => {
      const p = h.photos.get(where.playerId)
      if (p && data.expiresAt) p.expiresAt = data.expiresAt
      return { count: p ? 1 : 0 }
    },
    create: async () => ({}),
    update: async () => ({}),
  }
  const player = {
    findMany: async ({ where, take }: { where: { imageUrl?: null; position?: unknown; id?: { gt?: string; lte?: string; in?: string[] } }; take?: number }) => {
      if (where.id?.in) return where.id.in.map(row)
      if (where.position) return [] // no priority tier: one flat list is enough here
      const { gt, lte } = where.id ?? {}
      return h.missing.filter((id) => (!gt || id > gt) && (!lte || id <= lte)).slice(0, take).map(row)
    },
    findUnique: async () => ({ id: 'x' }),
    update: async () => ({}),
  }
  const prisma = {
    player,
    playerImage,
    sportsPlayer: { findMany: async () => [], updateMany: async () => ({}) },
    sportsTeam: { findMany: async ({ where }: { where: { sport: string } }) => Array.from({ length: LOGOS_PER_SPORT }, () => ({ logo: `${where.sport}.png`, source: 's', externalId: where.sport })) },
    teamProviderIdentity: { findMany: async ({ where }: { where: { sportKey: string } }) => [{ teamId: where.sportKey, provider: 's', providerTeamId: where.sportKey }] },
    sportsDataCache: {
      findUnique: async () => h.bookmark,
      upsert: async ({ create }: { create: never }) => { h.bookmark = create },
    },
    $transaction: async (run: (tx: unknown) => unknown) => run(prisma),
  }
  return { prisma }
})
vi.mock('@/app/api/cron/_auth', () => ({ requireCronAuth: () => true }))
vi.mock('@/lib/production-health/syncJobRunTelemetry', () => ({
  recordSyncJobRun: vi.fn(async (_job: unknown, run: never) => { h.runs.push(run) }),
}))
vi.mock('@/lib/sport-teams/teamImageStore', () => ({ TEAM_IMAGE_TYPE_LOGO: 'logo', writePrimaryTeamImage: async ({ teamId }: { teamId: string }) => {
  await new Promise((resolve) => setTimeout(resolve, LOGO_WRITE_MS))
  h.logos.push(teamId)
  return { written: true }
} }))
vi.mock('@/lib/player-assets/playerImageStore', async (original) => ({
  ...(await original<typeof import('@/lib/player-assets/playerImageStore')>()),
  listDetectablyWrongPlayerImageIds: async () => [],
}))

import { GET } from '@/app/api/cron/sync-player-images/route'
import { theSportsDbJson } from '@/lib/providers/theSportsDbSweep'

const START = Date.UTC(2026, 11, 25, 5, 10)
const photoOf = (name: string) => ({
  status: 200,
  body: { player: [{ idPlayer: '1', strPlayer: name, strSport: 'Ice Hockey', strCutout: `https://r2.thesportsdb.com/images/media/player/cutout/${name.replace(/ /g, '')}.png` }] },
})

async function night(limit = 5, query = 'sport=NHL&scope=players') {
  h.sentAt = []
  h.searched = []
  const done = GET(new Request(`https://worker.invalid/api/cron/sync-player-images?${query}&limit=${limit}`) as never)
  await vi.runAllTimersAsync()
  const res = await done
  expect(res.status).toBe(200)
  return (await res.json()) as {
    totals: Record<string, number>
    unansweredBy: Record<string, number>
    providerStop: string | null
    bySport: Array<{ sport: string; players: { fill: { considered: number; timedOut: boolean } } }>
    durationMs: number
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  Object.assign(h, { missing: [], photos: new Map(), bookmark: null, runs: [], logos: [], sentAt: [], searched: [], reply: () => ({ status: 200, body: { player: null } }) })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const name = new URL(input).searchParams.get('p') ?? ''
    h.sentAt.push(Date.now())
    h.searched.push(name)
    const { status, body } = h.reply(name, h.searched.length)
    return new Response(JSON.stringify(body ?? {}), { status })
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('nightly photo job: TheSportsDB limits', () => {
  it('never sends more than the documented 100 searches in any minute', async () => {
    h.missing = Array.from({ length: 450 }, (_, i) => `Player ${String(i).padStart(3, '0')}`)
    const { totals, bySport } = await night(450)
    expect(h.sentAt.length).toBeGreaterThan(200)
    const busiest = Math.max(...h.sentAt.map((t) => h.sentAt.filter((u) => u >= t && u < t + 60_000).length))
    expect(busiest).toBeLessThanOrEqual(90)
    // Out of time is the job's own limit: nobody is reported as unanswered for it.
    expect(bySport[0]!.players.fill.timedOut).toBe(true)
    expect(totals.unanswered).toBe(0)
  })

  it('searches a plain name once, not once per capitalisation', async () => {
    h.missing = ['Jeff Kubiak']
    await night()
    expect(h.searched).toEqual(['Jeff Kubiak'])
  })

  it('waits out a 429 and then finds the photo', async () => {
    h.missing = ['Jeff Kubiak']
    h.reply = (name, n) => (n === 1 ? { status: 429 } : photoOf(name))
    const { totals, providerStop } = await night()
    expect(totals).toMatchObject({ resolved: 1, failed: 0 })
    expect(providerStop).toBeNull()
    expect(h.sentAt[1]! - h.sentAt[0]!).toBeGreaterThanOrEqual(60_000)
  })

  it('stops when still refused, says so, and starts with the same player next time', async () => {
    h.missing = ['Aa Aa', 'Bb Bb', 'Cc Cc']
    h.reply = (name) => (name === 'Aa Aa' ? { status: 200, body: { player: null } } : { status: 429 })
    const { totals, providerStop, unansweredBy } = await night()
    expect(providerStop).toBe('rate_limited')
    expect(totals).toMatchObject({ noPhoto: 1, unanswered: 1, failed: 2 })
    expect(unansweredBy.thesportsdb).toBe(1)
    expect(h.searched).not.toContain('Cc Cc')
    expect(h.runs[0]!.warnings.join()).toContain('rate_limited')

    h.reply = () => ({ status: 200, body: { player: null } })
    await night(1)
    expect(h.searched).toEqual(['Bb Bb'])
  })

  it('stops after an outage instead of writing everyone off as having no photo', async () => {
    h.missing = Array.from({ length: 20 }, (_, i) => `Player ${String(i).padStart(2, '0')}`)
    h.reply = () => ({ status: 503 })
    const { totals, providerStop } = await night(20)
    expect(providerStop).toBe('unavailable')
    expect(totals).toMatchObject({ noPhoto: 0, unanswered: 5 })
    expect(h.bookmark).toBeNull()
  })

  it('does not call an old photo refreshed, and leaves it alone for a week', async () => {
    h.photos.set('Old Photo', { url: 'https://r2.thesportsdb.com/images/media/player/cutout/old.png', expiresAt: new Date(START - 1000) })
    const { totals } = await night()
    expect(totals).toMatchObject({ resolved: 0, kept: 1, failed: 0 })
    await night()
    expect(h.searched).toEqual([])
    vi.setSystemTime(START + 8 * 86_400_000)
    await night()
    expect(h.searched).toEqual(['Old Photo'])
  })

  it('does not rest an old photo when the source never answered', async () => {
    h.photos.set('Old Photo', { url: 'https://r2.thesportsdb.com/images/media/player/cutout/old.png', expiresAt: new Date(START - 1000) })
    h.reply = () => ({ status: 503 })
    expect((await night()).totals).toMatchObject({ kept: 0, unanswered: 1 })
    await night()
    expect(h.searched).toEqual(['Old Photo'])
  })

  it('calls a night that ran out of time a success that says so', async () => {
    h.missing = Array.from({ length: 500 }, (_, i) => `P${String(i).padStart(3, '0')} Player`)
    await night(500)
    expect(h.runs[0]).toMatchObject({ status: 'success', warnings: ['NHL: ran out of budget during fill'] })
  })

  it('still reports a night that ran out of time without one answer', async () => {
    h.missing = Array.from({ length: 30 }, (_, i) => `P${String(i).padStart(3, '0')} Player`)
    // A source that takes 100 seconds to refuse: too slow to reach the five refusals that stop the run.
    const slow = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      await new Promise((resolve) => setTimeout(resolve, 100_000))
      return slow(input)
    }))
    h.reply = () => ({ status: 503 })
    await night(30)
    expect(h.runs[0]).toMatchObject({ status: 'partial', metadata: { providerStop: null } })
  })

  it('reports a night the source cut short', async () => {
    h.missing = Array.from({ length: 30 }, (_, i) => `P${String(i).padStart(3, '0')} Player`)
    h.reply = () => ({ status: 503 })
    await night(30)
    expect(h.runs[0]).toMatchObject({ status: 'partial', metadata: { providerStop: 'unavailable' } })
  })

  it('saves the logos even when the players use up the night', async () => {
    h.missing = Array.from({ length: 500 }, (_, i) => `P${String(i).padStart(3, '0')} Player`)
    const result = await night(500, 'sport=NHL')
    expect(result.bySport[0]!.players.fill.timedOut).toBe(true)
    expect(h.logos).toHaveLength(LOGOS_PER_SPORT)
  })

  it('spends the every-sport night on sports without a run of their own', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 20, 5, 10)) // the night the rotation starts with the NFL
    h.missing = Array.from({ length: 500 }, (_, i) => `P${String(i).padStart(3, '0')} Player`)
    const result = await night(500, 'sport=all')
    expect(result.bySport.map((s) => [s.sport, s.players.fill.considered > 0])).toEqual([['NFL', false], ['NCAAF', false], ['NCAAB', true]])
    expect([...new Set(h.logos)]).toEqual(['NFL', 'NCAAF', 'NCAAB'])
    expect(h.logos).toHaveLength(3 * LOGOS_PER_SPORT)
  })

  it('leaves live page lookups unpaced', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => theSportsDbJson(`https://sports.invalid/?p=${i}`)))
    expect(new Set(h.sentAt)).toEqual(new Set([START]))
  })
})
