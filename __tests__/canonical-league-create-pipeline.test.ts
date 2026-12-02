import { beforeEach, describe, expect, it, vi } from 'vitest'

const executeCanonicalLeagueCreationMock = vi.hoisted(() => vi.fn())
const resolveSnapshotMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueSettings: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    leagueWaiverSettings: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    redraftLeagueExtendedSettings: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    redraftLeagueDraftProfile: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    redraftLeagueHomepageState: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    redraftLeagueSportIntegration: { findUnique: vi.fn().mockResolvedValue({ leagueId: 'league-1' }) },
    draftSession: { findFirst: vi.fn().mockResolvedValue({ id: 'draft-1' }) },
    roster: { count: vi.fn().mockResolvedValue(1) },
    leagueTeam: { count: vi.fn().mockResolvedValue(12) },
    redraftLeagueMember: { count: vi.fn().mockResolvedValue(1) },
    leagueEntrySlot: { count: vi.fn().mockResolvedValue(12) },
  },
}))

vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn(function EntitlementResolverMock(this: { resolveSnapshot?: typeof resolveSnapshotMock }) {
    this.resolveSnapshot = resolveSnapshotMock
  }),
}))

vi.mock('@/lib/meta-capi', () => ({
  trackMetaServerEvent: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/league-creation/canonical/executeCanonicalLeagueCreation', () => ({
  executeCanonicalLeagueCreation: executeCanonicalLeagueCreationMock,
}))

vi.mock('@/lib/redraft-creation/resolve-app-user-for-league', () => ({
  resolveAppUserIdForLeagueCreate: vi
    .fn()
    .mockResolvedValue({ ok: true, appUserId: 'app-user-1', resolvedVia: 'id' as const }),
}))

vi.mock('next-auth', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'app-user-1' } }),
}))

vi.mock('@/lib/auth', () => ({
  authOptions: {},
}))

describe('Canonical native league creation pipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resolveSnapshotMock.mockResolvedValue({
      plans: [],
      status: 'none',
      currentPeriodEnd: null,
      gracePeriodEnd: null,
    })
    executeCanonicalLeagueCreationMock.mockResolvedValue({
      ok: true,
      response: {
        success: true,
        league: {
          id: 'league-1',
          leagueName: 'Pipeline Test',
          concept: 'redraft',
          sport: 'NFL',
          teamCount: 12,
          draftType: 'snake',
          scoringPreset: 'fb_half_ppr',
          status: 'setup',
          presetKey: 'pk-test',
        },
        homepageUrl: '/league/league-1',
      },
    })
  })

  it('postCreateLeague (POST /api/leagues) resolves through executeCanonicalLeagueCreation', async () => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const req = new Request('http://localhost/api/leagues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept: 'redraft',
        sport: 'NFL',
        scoringPreset: 'fb_half_ppr',
        teamCount: 12,
        draftType: 'snake',
        leagueName: 'Pipeline Test',
      }),
    })
    const res = await postCreateLeague(req)
    expect(res.status).toBe(200)
    expect(executeCanonicalLeagueCreationMock).toHaveBeenCalledTimes(1)
    expect(executeCanonicalLeagueCreationMock.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        appUserId: 'app-user-1',
        body: expect.objectContaining({
          leagueName: 'Pipeline Test',
          sport: 'NFL',
          teamCount: 12,
        }),
      })
    )
  })

  it.each([
    ['NFL', 20, 'fb_half_ppr'], ['NBA', 30, 'nba_points'], ['NHL', 32, 'nhl_points'],
    ['MLB', 30, 'mlb_points'], ['NCAAF', 32, 'ncaaf_half_ppr'], ['NCAAB', 32, 'ncaab_points'], ['SOCCER', 40, 'soc_points'],
  ])('accepts the expanded Zombie catalog through the actual handler: %s', async (sport, teamCount, scoringPreset) => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const res = await postCreateLeague(new Request('http://localhost/api/leagues', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concept: 'zombie', sport, teamCount, scoringPreset, draftType: 'snake',
        leagueName: 'Zombie universe', conceptSetup: { zombieLeagueCount: 6 },
        ...(sport === 'SOCCER' ? { soccerPipeline: 'euro' } : {}) }),
    }))
    expect(res.status, JSON.stringify(await res.json())).toBe(200)
    expect(executeCanonicalLeagueCreationMock.mock.calls[0]?.[0]).toMatchObject({
      appUserId: 'app-user-1', body: { concept: 'zombie', sport, teamCount, conceptSetup: { zombieLeagueCount: 6 } },
    })
  })

  it.each([
    ['NFL', 22, 'fb_half_ppr'], ['NFL', 32, 'fb_ppr'], ['NBA', 8, 'nba_points'], ['NBA', 30, 'nba_points'],
  ])('accepts Survivor Guilly through the actual handler: %s %i teams', async (sport, teamCount, scoringPreset) => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const res = await postCreateLeague(new Request('http://localhost/api/leagues', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concept: 'survivor_guillotine', sport, teamCount, scoringPreset, draftType: 'snake',
        leagueName: 'Tribal Chop', conceptSetup: { survivorGuillotineTribeCount: 2 } }),
    }))
    expect(res.status, JSON.stringify(await res.json())).toBe(200)
    expect(executeCanonicalLeagueCreationMock.mock.calls[0]?.[0]).toMatchObject({
      body: { concept: 'survivor_guillotine', sport, teamCount, conceptSetup: { survivorGuillotineTribeCount: 2 } },
    })
  })

  it.each([
    // MLB runs Survivor Guilly since 2026-12-02; 31 is past its 30-club ceiling.
    ['MLB', 31, 'mlb_points', 'teamCount'],
    ['NBA', 31, 'nba_points', 'teamCount'],
    ['NFL', 7, 'fb_half_ppr', 'teamCount'],
    ['NBA', 22, 'nba_9cat', 'scoringPreset'],
  ])('refuses Survivor Guilly outside its catalog: %s %i teams %s', async (sport, teamCount, scoringPreset, path) => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const res = await postCreateLeague(new Request('http://localhost/api/leagues', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concept: 'survivor_guillotine', sport, teamCount, scoringPreset, draftType: 'snake', leagueName: 'Tribal Chop' }),
    }))
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(400)
    expect(json.errors?.[0]?.path).toBe(path)
    expect(executeCanonicalLeagueCreationMock).not.toHaveBeenCalled()
  })

  it('rejects premium advanced settings without AF Commissioner', async () => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const req = new Request('http://localhost/api/leagues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept: 'redraft',
        sport: 'NFL',
        scoringPreset: 'fb_half_ppr',
        teamCount: 12,
        draftType: 'snake',
        leagueName: 'Pipeline Test',
        conceptSetup: {
          advancedSetup: {
            aiCommissionerTools: true,
          },
        },
      }),
    })

    const res = await postCreateLeague(req)
    expect(res.status).toBe(403)
    expect(executeCanonicalLeagueCreationMock).not.toHaveBeenCalled()
  })

  // Creating a league is free. Superflex, IDP, TE premium and custom scoring used to be
  // "premium advanced setup" here and a free commissioner got 403 — for flags league creation
  // never even reads. A stale one (sessionStorage, an old client) must not block a create.
  it.each([
    ['superflex'],
    ['idp'],
    ['tePremium'],
    ['customScoring'],
    ['customPlayoffRules'],
    ['advancedDraftRules'],
    ['customWaiverRules'],
  ])('does NOT refuse a free commissioner a league-format flag (%s)', async (flag) => {
    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const req = new Request('http://localhost/api/leagues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept: 'redraft',
        sport: 'NFL',
        scoringPreset: 'fb_half_ppr',
        teamCount: 12,
        draftType: 'snake',
        leagueName: 'Pipeline Test',
        conceptSetup: {
          advancedSetup: {
            [flag]: true,
          },
        },
      }),
    })

    const res = await postCreateLeague(req)
    expect(res.status).toBe(200)
    expect(executeCanonicalLeagueCreationMock).toHaveBeenCalledTimes(1)
  })

  it('allows premium advanced settings with AF Commissioner', async () => {
    resolveSnapshotMock.mockResolvedValue({
      plans: ['commissioner'],
      status: 'active',
      currentPeriodEnd: null,
      gracePeriodEnd: null,
    })

    const { postCreateLeague } = await import('@/lib/league-creation/canonical/createLeagueHandler')
    const req = new Request('http://localhost/api/leagues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        concept: 'redraft',
        sport: 'NFL',
        scoringPreset: 'fb_half_ppr',
        teamCount: 12,
        draftType: 'snake',
        leagueName: 'Pipeline Test',
        conceptSetup: {
          advancedSetup: {
            aiCommissionerTools: true,
          },
        },
      }),
    })

    const res = await postCreateLeague(req)
    expect(res.status).toBe(200)
    expect(executeCanonicalLeagueCreationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          conceptSetup: expect.objectContaining({
            advancedSetup: { aiCommissionerTools: true },
          }),
        }),
      }),
    )
  })
})
