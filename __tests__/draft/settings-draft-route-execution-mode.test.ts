/**
 * Best ball audit item E, the older post-create route (PATCH /api/leagues/[id]/settings/draft): it can set the draft
 * type and the mode too, so it refuses an auto auction the same way the Draft tab's route does. Its GET reads the
 * mode the way the draft room does (DraftUISettingsResolver) — it used to rebuild it from aiAutoPick and
 * draft_execution_offline, which a league created as offline never set, so it showed "live".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNextRequest } from '../helpers/createMockNextRequest'

const m = vi.hoisted(() => ({
  mode: 'live' as string,
  prisma: {
    league: { findUnique: vi.fn(), update: vi.fn() },
    leagueSettings: { findUnique: vi.fn(), update: vi.fn() },
    draftSession: { findFirst: vi.fn(), update: vi.fn() },
    dynastyLeagueConfig: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
  },
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'commish' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: vi.fn(async () => false), SEASON_DRAFT_MUTATION_BLOCKED: 'blocked' }))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/league-rules-explainer/loadDraftRules', () => ({ loadDraftRulesSafe: vi.fn(async () => null), draftRuleChanges: vi.fn(() => []) }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: vi.fn(async () => ({ executionMode: m.mode })) }))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { GET, PATCH } from '@/app/api/leagues/[leagueId]/settings/draft/route'

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const patch = (body: unknown) => PATCH(createMockNextRequest('http://x/api/leagues/L/settings/draft', { method: 'PATCH', body }) as never, ctx)

function given(lsDraftType: string, mode: string) {
  m.mode = mode
  m.prisma.leagueSettings.findUnique.mockResolvedValue({ draftType: lsDraftType, cpuAutoPick: true, aiAutoPick: false })
}

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.league.findUnique.mockResolvedValue({ id: 'L', userId: 'commish', leagueType: 'best_ball', leagueVariant: null, isDynasty: false, settings: {} })
  m.prisma.draftSession.findFirst.mockResolvedValue({ id: 'ds1', status: 'pre_draft', thirdRoundReversal: false, reversalRound: null, draftType: 'snake' })
})

describe('PATCH /settings/draft: 🛑 an auction never runs on Auto', () => {
  it('an auto draft switched to auction is refused, and nothing is written', async () => {
    given('snake', 'auto')
    const res = await patch({ draftType: 'auction' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('AUTO_AUCTION_UNSUPPORTED')
    expect(m.prisma.leagueSettings.update).not.toHaveBeenCalled()
    expect(m.prisma.league.update).not.toHaveBeenCalled()
  })

  it('an auction switched to Auto is refused', async () => {
    given('auction', 'live')
    const res = await patch({ executionMode: 'auto' })
    expect(res.status).toBe(400)
    expect(m.prisma.leagueSettings.update).not.toHaveBeenCalled()
  })

  it('auction + live, and snake + auto, are both fine', async () => {
    given('snake', 'auto')
    expect((await patch({ draftType: 'auction', executionMode: 'live' })).status).toBe(200)
    given('auction', 'live')
    expect((await patch({ draftType: 'snake', executionMode: 'auto' })).status).toBe(200)
  })
})

describe('GET /settings/draft', () => {
  it('reports the mode the draft room runs, including a league created as offline', async () => {
    given('snake', 'offline')
    const body = await (await GET(createMockNextRequest('http://x/api/leagues/L/settings/draft') as never, ctx)).json()
    expect(body.current.executionMode).toBe('offline')
  })
})
