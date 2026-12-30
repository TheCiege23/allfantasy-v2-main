import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Work order 2026-12-12 §5.5, through the page's real generateMetadata: a thin player page carries
 * `noindex, follow`, a rostered one carries no robots override.
 */
const h = vi.hoisted(() => ({
  detail: null as unknown,
  visits: 0,
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => null) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ getDashboardLeagueListForUser: vi.fn(async () => []) }))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: vi.fn() }))
vi.mock('@/lib/core-app/afIntelligenceWithhold', () => ({ afIntelligenceFor: vi.fn() }))
vi.mock('@/components/core-app/screens/PlayerFinder', () => ({ default: () => null }))
vi.mock('@/lib/core-app/playerFinder', () => ({
  resolvePublicPlayer: vi.fn(async () => ({
    name: 'Sample Player',
    sport: 'NFL',
    sleeperId: '9999',
    // A new reference each visit: the page holds one player's facts for a minute, title and body together.
    playerReference: `NFL:9999:${++h.visits}`,
  })),
  getPlayerDetail: vi.fn(async () => h.detail),
  getRelatedPlayers: vi.fn(async () => []),
}))

const unavailable = { available: false }

function detail(team: string | null, stats: boolean, projection: boolean) {
  return {
    player: { team, position: 'WR', imageUrl: null },
    seasonStats: stats ? { available: true, data: [{ season: '2025', stats: { rec: '80' } }] } : unavailable,
    projection: projection ? { available: true, data: { points: 12.3, week: 15, season: '2026' } } : unavailable,
    injury: unavailable,
  }
}

async function robotsFor(d: unknown) {
  h.detail = d
  const { generateMetadata } = await import('@/app/players/[slug]/page')
  const meta = await generateMetadata({ params: Promise.resolve({ slug: 'sample-player-nfl-9999' }) })
  return meta.robots
}

describe('player page robots (§5.5)', () => {
  beforeEach(() => {
    h.detail = null
  })

  it('a thin page asks not to be indexed but keeps its links followed', async () => {
    expect(await robotsFor(detail(null, false, false))).toEqual({ index: false, follow: true })
  })

  it('a rostered player, or one with stats or a projection, sets no robots override', async () => {
    expect(await robotsFor(detail('SF', false, false))).toBeUndefined()
    expect(await robotsFor(detail(null, true, false))).toBeUndefined()
    expect(await robotsFor(detail(null, false, true))).toBeUndefined()
  })

  it('a failed detail read stays indexable', async () => {
    expect(await robotsFor(null)).toBeUndefined()
  })
})
