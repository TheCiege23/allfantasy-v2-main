import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * GET renew tells the renewal popup whether last season's standings are POINTS (a season-total best ball
 * league, where the head-to-head record decides nothing) so "worst first" reads "fewest points first".
 * Finding 8 of the best ball season-end audit seated those drafts by points; this is its wording.
 */

const m = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  leagueFindUnique: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: m.getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: vi.fn().mockResolvedValue({ ok: true }) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.leagueFindUnique },
    roster: { findMany: vi.fn().mockResolvedValue([]) },
    leagueSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    legacyTournamentLeague: { findFirst: vi.fn().mockResolvedValue(null) },
    findLeagueListing: { findFirst: vi.fn().mockResolvedValue(null) },
  },
}))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromOwner(() => 'commish'))

function league(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'commish',
    season: 2026,
    sport: 'NFL',
    isDynasty: false,
    leagueType: 'best_ball',
    bestBallMode: true,
    leagueVariant: 'redraft',
    status: 'complete',
    settings: { league_type: 'best_ball', best_ball_settings: { matchupFormat: 'cumulative' } },
    scoring: 'ppr',
    zombieLeague: null,
    name: 'Season Total',
    leagueSize: 12,
    lifecycleState: 'offseason',
    lifecycleMetadata: null,
    teams: [],
    ...overrides,
  }
}

async function get() {
  const { GET } = await import('@/app/api/commissioner/leagues/[leagueId]/renew/route')
  const res = await GET(new Request('http://localhost/api/commissioner/leagues/L1/renew') as never, {
    params: Promise.resolve({ leagueId: 'L1' }),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.getServerSession.mockResolvedValue({ user: { id: 'commish' } })
})

describe('GET renew — draftOrderByPoints', () => {
  it('a season-total best ball league reads its standings as points', async () => {
    m.leagueFindUnique.mockResolvedValue(league())
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(body.draftOrderByPoints).toBe(true)
  })

  it('the league columns are enough: settings that never stored league_type still count', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ settings: { best_ball_settings: { matchupFormat: 'cumulative' } } }))
    expect((await get()).body.draftOrderByPoints).toBe(true)
  })

  it('control: a head-to-head best ball league keeps its record', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ settings: { league_type: 'best_ball', best_ball_settings: { matchupFormat: 'h2h' } } }))
    expect((await get()).body.draftOrderByPoints).toBe(false)
  })

  it('control: a league that is not best ball keeps its record', async () => {
    m.leagueFindUnique.mockResolvedValue(league({ leagueType: 'redraft', bestBallMode: false, settings: { cumulativeScoring: true } }))
    expect((await get()).body.draftOrderByPoints).toBe(false)
  })
})
