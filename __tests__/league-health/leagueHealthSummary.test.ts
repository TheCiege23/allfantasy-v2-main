// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * lib/league-health/leagueHealthSummary.ts — the one league-health read behind the Settings hub's meter, the Decide
 * tab's redraft panel and the League Intelligence page (2026-12-02). Format rules: best ball has no empty-starter
 * flags; an AllFantasy league between seasons gets no score and no quiet-manager flags, but its open teams.
 */

const m = vi.hoisted(() => ({
  league: vi.fn(),
  teams: vi.fn(async () => [] as unknown[]),
  phase: vi.fn(async () => 'in_season'),
  hub: vi.fn(),
  managers: vi.fn(),
  orphans: vi.fn(async () => ({ totalTeams: 12, orphanCount: 2, ownedTeamNames: [], eliminatedTeamNames: [] })),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: m.league }, leagueTeam: { findMany: m.teams } } }))
vi.mock('@/lib/commissioner/weeklyChecklistService', async () => {
  const real = await vi.importActual<Record<string, unknown>>('@/lib/commissioner/weeklyChecklistService')
  return { ...real, nativeSeasonPhase: m.phase }
})
vi.mock('@/lib/commissioner-hub/commissionerHubHealth', () => ({ getCommissionerHubHealthForUser: m.hub }))
vi.mock('@/lib/commissioner-hub/managerHealth', () => ({ getLeagueManagerHealth: m.managers }))
vi.mock('@/lib/commissioner-workspace/rosterReads', () => ({ readOrphanTeamCounts: m.orphans }))

import { buildLeagueHealthSummary } from '@/lib/league-health/leagueHealthSummary'

const NATIVE = { id: 'L', name: 'Kingdom North', platform: 'allfantasy', settings: {}, sport: 'NFL', season: 2026, status: 'active', lastSyncedAt: null,
  leagueType: 'redraft', leagueVariant: null, isDynasty: false, bestBallMode: false, guillotineMode: false }

const snapshot = { leagueId: 'L', source: 'database', dataConfidence: 'high', healthScore: 76, overallStatus: 'healthy', engagementScore: 70, fairnessScore: 80,
  sustainabilityScore: 75, confidencePct: 90, summary: 'Lineups are set.', participation: { activeManagers: 11, totalManagers: 12, score: 88 } }

const row = (over: Record<string, unknown>) => ({ rosterId: 'r', managerName: null, teamName: 'Team', lineupsSet: 7, expectedStarters: 9, lastActionAt: null, status: 'at_risk', ...over })

beforeEach(() => {
  vi.clearAllMocks()
  m.league.mockResolvedValue(NATIVE)
  m.phase.mockResolvedValue('in_season')
  m.hub.mockResolvedValue([snapshot])
  m.managers.mockResolvedValue({ rows: [row({ rosterId: 'a', lastActionAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })] })
})

describe('in season', () => {
  it('an AllFantasy redraft league: the score, its format, and a manager with empty starters', async () => {
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ source: { kind: 'native' }, format: 'redraft', phase: 'in_season', score: { available: true, score: expect.any(Number) } })
    expect(out!.managers).toEqual([expect.objectContaining({ rosterId: 'a', emptyStarters: 2 })])
  })

  it('best ball: no empty-starter flag, and a team at risk only for its lineup is not listed', async () => {
    m.league.mockResolvedValue({ ...NATIVE, bestBallMode: true })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.format).toBe('best_ball')
    expect(out!.managers).toEqual([])
  })

  it('best ball still lists a manager who has genuinely gone quiet, without the lineup count', async () => {
    m.league.mockResolvedValue({ ...NATIVE, bestBallMode: true })
    m.managers.mockResolvedValue({ rows: [row({ rosterId: 'q', lastActionAt: new Date(Date.now() - 9 * 86_400_000).toISOString() })] })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out!.managers).toEqual([expect.objectContaining({ rosterId: 'q', emptyStarters: 0, issues: ['No roster move in 9 days'] })])
  })

  it('a Guillotine league says so, so the meter can note chopped teams are not counted', async () => {
    m.league.mockResolvedValue({ ...NATIVE, guillotineMode: true })
    expect((await buildLeagueHealthSummary('L', 'viewer'))!.format).toBe('guillotine')
  })

  it('an imported league: scored from its sync, never asked for a season phase', async () => {
    const syncedAt = new Date('2026-12-02T09:00:00Z')
    m.league.mockResolvedValue({ ...NATIVE, platform: 'espn', lastSyncedAt: syncedAt })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ source: { kind: 'imported', platform: 'espn', syncedAt: syncedAt.toISOString() }, format: null, phase: 'in_season' })
    expect(m.phase).not.toHaveBeenCalled()
  })
})

describe('between seasons', () => {
  it('no score, nobody flagged as quiet, and the open teams to fill', async () => {
    m.phase.mockResolvedValue('not_in_season')
    m.league.mockResolvedValue({ ...NATIVE, leagueType: 'dynasty', isDynasty: true })
    const out = await buildLeagueHealthSummary('L', 'viewer')
    expect(out).toMatchObject({ format: 'dynasty', phase: 'not_in_season', openTeams: 2, managers: [], score: { available: false, reason: expect.stringMatching(/between seasons/) } })
    // The activity score is never computed for a league that has no season to read.
    expect(m.hub).not.toHaveBeenCalled()
    expect(m.managers).not.toHaveBeenCalled()
  })
})

describe('one read for every surface', () => {
  const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')
  it('the health-summary route and the Intelligence page both use it', () => {
    expect(src('app/api/commissioner/leagues/[leagueId]/health-summary/route.ts')).toMatch(/buildLeagueHealthSummary\(leagueId, userId\)/)
    const page = src('app/league/[leagueId]/intelligence/page.tsx')
    expect(page).toMatch(/buildLeagueHealthSummary\(leagueId, userId\)/)
    // 🛑 The rule that blanked every AllFantasy league's score on that page.
    expect(page).not.toMatch(/withhold = snapshot\.dataConfidence === 'low' \|\| !league\.lastSyncedAt/)
  })
})
