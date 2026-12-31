/**
 * A dispersal draft is offered only where the dispersal route accepts one (2026-12-30). Renewing a redraft league with
 * two open teams, and the open-teams screen of any league, both offered it and were refused with "requires a dynasty
 * league".
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({
  league: {} as Record<string, unknown>,
  orphans: 2,
  update: vi.fn(async (_args: { data: Record<string, unknown> }) => ({ id: 'L' })),
}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'commish' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/CommissionerChangeNotifier', () => ({ notifyCommissionerChange: vi.fn(async () => undefined) }))
vi.mock('@/lib/commissioner/CommissionerRatingTrigger', () => ({ checkAndTriggerRatingIfOffseason: vi.fn(async () => undefined) }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSlotOrderForLeague: vi.fn(async () => []) }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: vi.fn(async () => true), commissionerAccessResponse: vi.fn(async () => null), assertCommissionerAccess: vi.fn(async () => undefined) }))
vi.mock('@/lib/redraft/offseason/renewRedraftLeague', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/offseason/renewRedraftLeague')>()),
  renewRedraftLeague: vi.fn(async () => ({ ok: false, code: 'NO_SEASON', message: 'no season' })),
}))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ getOrphanRosterIdsForLeague: vi.fn(async () => Array.from({ length: m.orphans }, (_, i) => `r${i}`)) }))
vi.mock('@/lib/dispersal-draft/assetPoolBuilder', () => ({ buildAssetPoolFromRosters: vi.fn(async () => ({ playerCount: 20, draftPickCount: 3, totalFaab: 100 })) }))
vi.mock('@/lib/dispersal-draft/DispersalDraftEngine', () => ({ DispersalDraftEngine: { getActiveDraftForLeague: vi.fn(async () => null) } }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({ EntitlementResolver: class { async resolveForUser() { return { hasAccess: true } } } }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => m.league, findFirst: async () => m.league, update: m.update },
    leagueSeason: { findUnique: async () => null, upsert: async () => ({}) },
    redraftSeason: { findFirst: async () => null },
    leagueTeam: { updateMany: async () => ({ count: 0 }), count: async () => m.orphans, findFirst: async () => null },
    roster: { updateMany: async () => ({ count: 0 }), findMany: async () => [], findFirst: async () => ({ platformUserId: 'orphan-1' }) },
    leagueSettings: { findUnique: async () => null },
    leagueWaiverSettings: { findUnique: async () => null },
    findLeagueListing: { upsert: async () => ({}), findFirst: async () => null },
    zombieLeague: { findUnique: async () => null },
    tournamentLeague: { findUnique: async () => null },
    legacyTournamentLeague: { findFirst: async () => null },
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: true }) }))
vi.mock('@/hooks/useSubscriptionGate', () => ({ useSubscriptionGateOptional: () => null }))
vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

import { GET as renewGET, POST as renewPOST } from '@/app/api/commissioner/leagues/[leagueId]/renew/route'
import { GET as orphansGET } from '@/app/api/leagues/[leagueId]/orphaned-teams/handler'
import OrphanTeamsClient from '@/app/orphan-teams/OrphanTeamsClient'

const REDRAFT = { leagueType: 'redraft', leagueVariant: 'redraft', isDynasty: false }
const KEEPER = { leagueType: 'keeper', leagueVariant: 'keeper', isDynasty: false }
const DYNASTY = { leagueType: 'dynasty', leagueVariant: 'dynasty', isDynasty: true }
const team = (id: string, isOrphan: boolean) => ({ id, teamName: id, ownerName: isOrphan ? 'orphan-x' : id, avatarUrl: null, isOrphan, isCommissioner: id === 't1', wins: 8, losses: 6, pointsFor: 1500, platformUserId: id, currentRank: null })

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const readRenew = async () => (await renewGET(new Request('http://localhost') as never, ctx)).json()
const renew = async (body: Record<string, unknown> = {}) => (await renewPOST(new Request('http://localhost', { method: 'POST', body: JSON.stringify(body) }) as never, ctx)).json()

function use(format: Record<string, unknown>) {
  m.league = {
    id: 'L', userId: 'commish', season: 2026, status: 'pre_draft', lifecycleState: 'offseason', lifecycleMetadata: {}, settings: {}, platform: 'manual',
    sport: 'NFL', name: 'League', scoring: 'ppr', waiverBudget: 100, bestBallMode: false, zombieLeague: null, leagueSize: 5, ...format,
    teams: [team('t1', false), team('t2', false), team('t3', false), team('t4', true), team('t5', true)],
  }
}

beforeEach(() => { m.orphans = 2; m.update.mockClear() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('renewing a league with two open teams', () => {
  it('🛑 never offers one to a redraft or keeper league', async () => {
    for (const format of [REDRAFT, KEEPER]) {
      use(format)
      expect((await readRenew()).dispersalDraftEligible, String(format.leagueType)).toBe(false)
      expect(await renew(), String(format.leagueType)).toMatchObject({ ok: true, orphanCount: 2, dispersalDraftEligible: false })
    }
  })

  it('still offers one to a dynasty league (control)', async () => {
    use(DYNASTY)
    expect((await readRenew()).dispersalDraftEligible).toBe(true)
    expect(await renew()).toMatchObject({ ok: true, orphanCount: 2, dispersalDraftEligible: true })
  })

  it('judges the format the league renews as, not the one it had', async () => {
    use(DYNASTY)
    expect(await renew({ leagueType: 'keeper' })).toMatchObject({ ok: true, dispersalDraftEligible: false })
  })
})

describe('the open-teams screen', () => {
  async function show(format: Record<string, unknown>) {
    use(format)
    const payload = await (await orphansGET(new Request('http://localhost'), ctx)).json()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => payload })))
    render(<OrphanTeamsClient leagueId="L" />)
    await waitFor(() => expect(screen.getAllByText(/Assign Chimmy Manager/).length).toBeGreaterThan(0))
    return payload
  }

  it('🛑 leaves the dispersal card out for a redraft league', async () => {
    expect(await show(REDRAFT)).toMatchObject({ canRunDispersalDraft: false, dispersalDraftAllowed: false })
    expect(screen.queryByText(/Dispersal Draft/)).toBeNull()
  })

  it('keeps it for a dynasty league (control)', async () => {
    expect(await show(DYNASTY)).toMatchObject({ canRunDispersalDraft: true, dispersalDraftAllowed: true })
    expect(screen.getByTestId('orphan-dispersal-card').textContent).toContain('Run Dispersal Draft')
  })
})
