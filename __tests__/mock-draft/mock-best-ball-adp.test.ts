// @vitest-environment node
/**
 * A best ball mock reads the best ball AF ADP board (follow-up to #4586 and #4577): the same board, by the same hash,
 * as a best ball league's live draft room. Before this, every mock read the redraft (or dynasty) board, so a best
 * ball mock showed redraft AF ADP.
 *
 * Pins the route, the pool cache (its key, so a cached redraft pool is never served to a best ball mock) and the
 * context the board is loaded for. The room's own request is pinned in mock-best-ball.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ loadAdpBoard: vi.fn(), signedIn: true }))

vi.mock('@/lib/sleeper-client', () => ({ getAllPlayers: vi.fn(async () => ({})) }))
vi.mock('@/lib/adp-data', () => ({
  getLiveADP: vi.fn(async () => [{ name: 'Atlas Runner', position: 'RB', team: 'NYJ', adp: 14, source: 'ffc' }]),
  fetchFFCADP: vi.fn(async () => ({ players: [], meta: {} })),
  fetchAllFFCFormats: vi.fn(async () => ({})),
}))
vi.mock('@/lib/injuries/injuryReadPort', () => ({ injuryCoverageFor: () => ({ covered: false }), resolveInjuryFacts: vi.fn() }))
vi.mock('@/lib/multi-platform-adp', () => ({ primeMultiPlatformADP: async () => {}, findMultiADP: () => null }))
vi.mock('@/lib/mock-draft/sport-player-pool', () => ({ loadSportAwareDraftPlayerPool: vi.fn(async () => []) }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/adp/loadAdpBoard', () => ({ loadAdpBoard: h.loadAdpBoard }))
vi.mock('next-auth', () => ({ getServerSession: async () => (h.signedIn ? { user: { id: 'viewer' } } : null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/core-app/afIntelligenceGate', () => ({ afJson: async (_id: string, body: unknown) => new Response(JSON.stringify(body)) }))

import { buildMockDraftPoolCacheKey, getCachedMockDraftPool } from '@/lib/mock-draft/mock-draft-pool-cache'
import { buildMockDraftContext } from '@/lib/mock-draft/mockPoolAfAdp'
import { buildContextHash } from '@/lib/adp/computeAllFantasyAdp'
import { buildDraftContext } from '@/lib/adp/draftContextKey'
import { GET } from '@/app/api/mock-draft/adp/route'

const BASE = { sport: 'NFL', type: 'redraft', teamCount: 12, scoring: 'ppr', draftType: 'snake', season: '2026' } as const

beforeEach(() => {
  h.loadAdpBoard.mockReset().mockResolvedValue({ corpora: new Map() })
  h.signedIn = true
})

describe('the board a mock reads', () => {
  it('a best ball mock loads the best ball board', async () => {
    await getCachedMockDraftPool({ ...BASE, bestBall: true, forceRefresh: true })
    expect(h.loadAdpBoard.mock.calls[0]?.[0]).toMatchObject({ leagueType: 'best_ball', teamCount: 12, scoringFormat: 'ppr' })
  })

  it('any other mock loads the redraft board, as before (positive control)', async () => {
    await getCachedMockDraftPool({ ...BASE, forceRefresh: true })
    expect(h.loadAdpBoard.mock.calls[0]?.[0]).toMatchObject({ leagueType: 'redraft' })
  })

  it('a dynasty best ball mock reads dynasty best ball', () => {
    expect(buildMockDraftContext({ sport: 'NFL', season: '2026', scoring: 'ppr', isDynasty: true, teamCount: 12, draftType: 'snake', bestBall: true }).leagueType).toBe(
      'dynasty:best_ball',
    )
  })

  it('🛑 the same hash as a best ball league’s live draft room, so the mock shows that league’s AF ADP', () => {
    const mock = buildMockDraftContext({ sport: 'NFL', season: '2026', scoring: 'ppr', isDynasty: false, teamCount: 12, draftType: 'snake', bestBall: true })
    const league = buildDraftContext({
      league: { sport: 'NFL', season: 2026, scoring: 'ppr', isDynasty: false, leagueVariant: null, leagueSize: 12, settings: {}, bestBallMode: true, leagueType: 'best_ball' },
      session: { draftType: 'snake', teamCount: 12 },
    })
    expect(buildContextHash(mock)).toBe(buildContextHash(league))
  })
})

describe('the pool cache key', () => {
  it('a best ball mock is cached apart, so a redraft pool is never served to it', () => {
    expect(buildMockDraftPoolCacheKey({ ...BASE, bestBall: true })).not.toBe(buildMockDraftPoolCacheKey(BASE))
  })

  it('every other mock keeps the key it always had, so no cached pool is thrown away', () => {
    const key = buildMockDraftPoolCacheKey(BASE)
    expect(buildMockDraftPoolCacheKey({ ...BASE, bestBall: false })).toBe(key)
    expect(key).not.toMatch(/best_ball/)
  })
})

describe('/api/mock-draft/adp', () => {
  it('?bestBall=1 reaches the pool as best ball', async () => {
    const response = await GET(new NextRequest('https://allfantasy.ai/api/mock-draft/adp?sport=NFL&draftType=snake&teamCount=12&bestBall=1'))
    expect(response.status).toBe(200)
    expect(h.loadAdpBoard.mock.calls[0]?.[0]).toMatchObject({ leagueType: 'best_ball' })
  })

  it('without it, the redraft board', async () => {
    await GET(new NextRequest('https://allfantasy.ai/api/mock-draft/adp?sport=NFL&draftType=snake&teamCount=12'))
    expect(h.loadAdpBoard.mock.calls[0]?.[0]).toMatchObject({ leagueType: 'redraft' })
  })
})
