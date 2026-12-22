import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * A league skin picked in the create wizard (lib/league/leagueCustomSkin.ts) is an AF Commissioner
 * option: POST /api/leagues refuses it without the plan, and a body with no skin never asks.
 */
const h = vi.hoisted(() => ({
  hasPlan: false,
  executeMock: vi.fn(),
  resizeMock: vi.fn(),
  prismaMock: {
    league: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    leagueTeam: { count: vi.fn() },
    userProfile: { findFirst: vi.fn() },
    leagueSettings: { upsert: vi.fn() },
    redraftSeason: { findFirst: vi.fn() },
    redraftPlayoffRound: { findFirst: vi.fn() },
    draftSession: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}))

vi.mock('@/lib/prisma', () => ({ prisma: h.prismaMock }))
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({
  hasAfCommissionerPlan: vi.fn(async () => h.hasPlan),
  AF_COMMISSIONER_PLAN_FEATURE: 'commissioner_ai_tools',
}))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({
  EntitlementResolver: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.resolveForUser = vi.fn(async () => ({ hasAccess: h.hasPlan }))
    this.resolveSnapshot = vi.fn(async () => ({ plans: [], status: 'none' }))
  }),
}))
vi.mock('@/lib/league/permissions', () => ({
  requireCommissionerRole: vi.fn(async () => undefined),
  getLeagueRole: vi.fn(async () => 'commissioner'),
  isCommissionerRole: () => true,
}))
vi.mock('@/lib/league-creation/canonical/executeCanonicalLeagueCreation', () => ({
  executeCanonicalLeagueCreation: h.executeMock,
}))
vi.mock('@/lib/redraft-creation/resolve-app-user-for-league', () => ({
  resolveAppUserIdForLeagueCreate: vi.fn(async () => ({ ok: true, appUserId: 'app-user-1', resolvedVia: 'id' as const })),
}))
vi.mock('@/lib/meta-capi', () => ({ trackMetaServerEvent: vi.fn(async () => undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'app-user-1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/resizeNativeLeague', () => ({ resizeNativeLeague: h.resizeMock }))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({ validateDraftRoundsFitRoster: vi.fn() }))
vi.mock('@/lib/league/commissioner-settings-derived-sync', () => ({ syncCommissionerDerivedLeagueState: vi.fn() }))
vi.mock('@/server/services/commissionerService', () => ({ assertSettingsEditAllowed: vi.fn() }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn(async () => undefined) }))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: vi.fn() }))
vi.mock('@/lib/league-events/publisher', () => ({ publishLeagueFanoutEvent: vi.fn() }))

// The first request loads the whole create pipeline, which takes far longer than a test should.
vi.setConfig({ testTimeout: 180_000 })

import { postCreateLeague } from '@/lib/league-creation/canonical/createLeagueHandler'
import { hasAfCommissionerPlan } from '@/lib/entitlements/afCommissionerPlan'

function post(conceptSetup?: Record<string, unknown>) {
  return postCreateLeague(new Request('http://localhost/api/leagues', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      concept: 'redraft', sport: 'NFL', scoringPreset: 'fb_half_ppr', teamCount: 12, draftType: 'snake', leagueName: 'Skin Test',
      ...(conceptSetup ? { conceptSetup } : {}),
    }),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.hasPlan = false
  h.executeMock.mockResolvedValue({
    ok: true,
    response: { success: true, league: { id: 'league-new', concept: 'redraft', sport: 'NFL' }, homepageUrl: '/league/league-new' },
  })
})

describe('creating a league with a skin', () => {
  it('is refused without AF Commissioner, and nothing is created', async () => {
    const res = await post({ leagueSkin: 'cyberpunk' })
    expect(res.status).toBe(403)
    expect((await res.json()).errors[0]).toMatchObject({ path: 'conceptSetup.leagueSkin', code: 'LEAGUE_SKIN_REQUIRES_AF_COMMISSIONER' })
    expect(h.executeMock).not.toHaveBeenCalled()
  })

  it('goes through for a subscriber, with the skin still in the body', async () => {
    h.hasPlan = true
    const res = await post({ leagueSkin: 'cyberpunk' })
    expect(res.status).toBe(200)
    expect(h.executeMock.mock.calls[0][0].body.conceptSetup.leagueSkin).toBe('cyberpunk')
  })

  it('refuses a skin that does not exist, even for a subscriber', async () => {
    h.hasPlan = true
    const res = await post({ leagueSkin: 'vaporwave' })
    expect(res.status).toBe(400)
    expect(h.executeMock).not.toHaveBeenCalled()
  })

  it('a league with no skin never asks for the plan', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(hasAfCommissionerPlan).not.toHaveBeenCalled()
  })
})
