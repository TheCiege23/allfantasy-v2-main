/**
 * Best ball audit item E (docs/audits/best-ball-audit-2026-12-03.md): live / offline / auto can be changed after
 * create from the Draft tab, and an auto auction is never saved. An auto draft is filled pick by pick and stops at
 * an auction (lib/live-draft-engine/autoDraftFill.ts), so an auto auction sat with no picks forever.
 * These pin PATCH /api/leagues/[id]/draft/settings, the route the Draft tab saves through.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isAutoAuction } from '@/lib/draft-types/draftTypeRegistry'

const m = vi.hoisted(() => ({
  prisma: {
    league: { findUnique: vi.fn() },
    draftSession: { findFirst: vi.fn() },
    leagueSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  },
  updateVariant: vi.fn(),
  getVariant: vi.fn(),
  syncSession: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: 'commish' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/commissioner/permissions', () => ({ assertCommissioner: vi.fn().mockResolvedValue(undefined), isCommissioner: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: vi.fn().mockResolvedValue(false), SEASON_DRAFT_MUTATION_BLOCKED: 'blocked' }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({ validateDraftRoundsFitRoster: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({ getDraftVariantSettings: m.getVariant, updateDraftVariantSettings: m.updateVariant }))
vi.mock('@/lib/leagues/leagueTeamLifecycle', () => ({ CURRENT_TEAMS: {} }))
vi.mock('@/lib/league-settings-validation', () => ({ validateLeagueSettings: vi.fn().mockReturnValue({ valid: true, errors: [] }) }))
vi.mock('@/lib/draft-lottery/lotteryConfigStorage', () => ({
  getDraftOrderModeAndLotteryConfig: vi.fn().mockResolvedValue({ draftOrderMode: 'randomize', lotteryConfig: null, lotteryLastSeed: null, lotteryLastRunAt: null }),
  setDraftOrderModeAndLotteryConfig: vi.fn(),
}))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ getOrphanRosterIdsForLeague: vi.fn() }))
vi.mock('@/lib/commissioner-ai-draft-manager', () => ({ buildApiResponse: vi.fn(), parseCommissionerAiManagers: vi.fn() }))
vi.mock('@/lib/orphan-ai-manager/OrphanAIManagerService', () => ({ getRecentAuditEntries: vi.fn() }))
vi.mock('@/lib/provider-config', () => ({ getProviderStatus: vi.fn() }))
vi.mock('@/lib/draft-notifications', () => ({ notifyOrphanAiManagerAssigned: vi.fn(), notifyDraftTimeSet: vi.fn() }))
vi.mock('@/lib/sport-scope', async (orig) => ({ ...(await orig<typeof import('@/lib/sport-scope')>()), supportsIdpLeagueSport: vi.fn() }))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({ triggerDraftPoolPrewarmBackground: vi.fn() }))
vi.mock('@/lib/draft-room/currentDraftSession', () => ({ CURRENT_DRAFT_SESSION_ORDER: [] }))
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({ hasAfCommissionerPlan: vi.fn().mockResolvedValue(false) }))
vi.mock('@/lib/draft/computedDraftRounds', () => ({ getComputedDraftRounds: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/draft/syncDraftRoundsToRoster', () => ({ markDraftRoundsManual: vi.fn() }))
// The "What changed" card reads the rules before and after; not this test's subject, and heavy to load cold.
vi.mock('@/lib/league-rules-explainer/loadDraftRules', () => ({
  loadDraftRulesSafe: vi.fn().mockResolvedValue(null), loadRookieLotteryRulesSafe: vi.fn().mockResolvedValue(null), draftRuleChanges: vi.fn().mockReturnValue([]),
}))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: m.syncSession }))
vi.mock('@/lib/tournament/divisions/leagueDraftTimeToTournament', () => ({ copyLeagueDraftTimeToTournament: vi.fn().mockResolvedValue('not_linked') }))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { PATCH } from '@/app/api/leagues/[leagueId]/draft/settings/route'

function variant(draftType: string, executionMode: string) {
  return { config: { draft_type: draftType, rounds: 18, timer_seconds: 90 }, draftUISettings: { timerMode: 'per_pick', executionMode }, sessionVariant: null, leagueSize: 12 }
}
function given(draftType: string, executionMode: string, status = 'pre_draft') {
  m.getVariant.mockResolvedValue(variant(draftType, executionMode))
  m.updateVariant.mockResolvedValue(variant(draftType, executionMode))
  m.prisma.draftSession.findFirst.mockResolvedValue({ id: 'ds1', status })
}
function patch(body: Record<string, unknown>) {
  const req = new Request('http://x/api/leagues/L/draft/settings', { method: 'PATCH', body: JSON.stringify(body) })
  return PATCH(req as never, { params: Promise.resolve({ leagueId: 'L' }) })
}
/** The mode the save wrote for the draft room, or undefined when it left it alone. */
const writtenMode = () => m.updateVariant.mock.calls[0]?.[1]?.draftUISettings?.executionMode
const writtenAiAutoPick = () => m.prisma.leagueSettings.upsert.mock.calls[0]?.[0]?.update?.aiAutoPick
const wroteNothing = () => m.updateVariant.mock.calls.length === 0 && m.prisma.leagueSettings.upsert.mock.calls.length === 0

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.league.findUnique.mockResolvedValue({ leagueType: 'best_ball', leagueVariant: null, timezone: 'America/New_York', leagueSize: 12, settings: {} })
  m.prisma.leagueSettings.findUnique.mockResolvedValue(null)
  m.prisma.leagueSettings.upsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L', ...update }))
  m.syncSession.mockResolvedValue(undefined)
})

describe('isAutoAuction', () => {
  it('is true only for an auction on Auto', () => {
    expect(isAutoAuction('auction', 'auto')).toBe(true)
    expect(isAutoAuction('devy_auction', 'auto')).toBe(true)
    expect(isAutoAuction('auction', 'live')).toBe(false)
    expect(isAutoAuction('auction', 'offline')).toBe(false)
    expect(isAutoAuction('snake', 'auto')).toBe(false)
    expect(isAutoAuction('linear', 'auto')).toBe(false)
    expect(isAutoAuction(null, 'auto')).toBe(false)
  })
})

describe('switching live / offline / auto before the draft', () => {
  it('live → offline is saved where the draft room reads it, and Auto is off', async () => {
    given('snake', 'live')
    expect((await patch({ draft_type: 'snake', executionMode: 'offline' })).status).toBe(200)
    expect(writtenMode()).toBe('offline')
    expect(writtenAiAutoPick()).toBe(false)
  })

  it('offline → auto is saved, and LeagueSettings.aiAutoPick follows it the way create sets it', async () => {
    given('snake', 'offline')
    expect((await patch({ draft_type: 'snake', executionMode: 'auto' })).status).toBe(200)
    expect(writtenMode()).toBe('auto')
    expect(writtenAiAutoPick()).toBe(true)
    expect(m.syncSession.mock.calls[0]?.[3]).toEqual(new Set(['aiAutoPick']))
  })

  it('auto → live is saved', async () => {
    given('linear', 'auto')
    expect((await patch({ draft_type: 'linear', executionMode: 'live' })).status).toBe(200)
    expect(writtenMode()).toBe('live')
    expect(writtenAiAutoPick()).toBe(false)
  })

  it('the mode the draft already has is not rewritten (and the "CPU auto pick" toggle is never touched)', async () => {
    given('snake', 'offline')
    expect((await patch({ draft_type: 'snake', timer_seconds: 120, executionMode: 'offline' })).status).toBe(200)
    expect(writtenMode()).toBeUndefined()
    expect(writtenAiAutoPick()).toBeUndefined()
    expect(m.prisma.leagueSettings.upsert.mock.calls[0]?.[0]?.update?.cpuAutoPick).toBeUndefined()
  })

  it('a mode that is not live, offline or auto is refused', async () => {
    given('snake', 'live')
    const res = await patch({ executionMode: 'team' })
    expect(res.status).toBe(400)
    expect(wroteNothing()).toBe(true)
  })
})

describe('🛑 an auction never runs on Auto', () => {
  it('an auto draft switched to auction is refused, and nothing is written', async () => {
    given('snake', 'auto')
    const res = await patch({ draft_type: 'auction' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('AUTO_AUCTION_UNSUPPORTED')
    expect(wroteNothing()).toBe(true)
  })

  it('an auction switched to Auto is refused', async () => {
    given('auction', 'live')
    const res = await patch({ draft_type: 'auction', executionMode: 'auto' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('AUTO_AUCTION_UNSUPPORTED')
    expect(wroteNothing()).toBe(true)
  })

  it('switching to auction AND to live in one save is fine', async () => {
    given('snake', 'auto')
    expect((await patch({ draft_type: 'auction', executionMode: 'live' })).status).toBe(200)
    expect(writtenMode()).toBe('live')
  })

  it('a league already stuck as an auto auction can still save the timer, and can fix itself', async () => {
    given('auction', 'auto')
    expect((await patch({ draft_type: 'auction', timer_seconds: 120 })).status).toBe(200)
    vi.clearAllMocks()
    given('auction', 'auto')
    m.prisma.leagueSettings.upsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L', ...update }))
    expect((await patch({ draft_type: 'auction', executionMode: 'offline' })).status).toBe(200)
    expect(writtenMode()).toBe('offline')
  })
})

/**
 * A type the league's format does not have used to be dropped in silence: the save answered 200, wrote the rest
 * of the form (pick order included), and the draft kept its old type. `isDraftTypeAllowedOnSettingsTab` is real here.
 */
describe('a draft type the league cannot have', () => {
  const league = (leagueType: string, leagueVariant: string | null = null) =>
    m.prisma.league.findUnique.mockResolvedValue({ leagueType, leagueVariant, timezone: 'America/New_York', leagueSize: 12, settings: {} })
  const writtenConfig = () => m.updateVariant.mock.calls[0]?.[1]?.config

  it.each([
    ['Guilly', 'guillotine', 'guillotine'],
    ['Survivor Guilly (a redraft shell)', 'redraft', 'survivor_guillotine'],
  ])('🛑 %s: changing to linear is refused and nothing is saved', async (_label, type, leagueVariant) => {
    league(type, leagueVariant)
    given('snake', 'live')
    const res = await patch({ draft_type: 'linear', snake_or_linear: 'linear', pick_order_rules: 'linear', timer_seconds: 120 })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBe('DRAFT_TYPE_NOT_ALLOWED')
    expect(body.error).toBe('Draft type "linear" is not available in this league.')
    expect(body.allowed).toEqual(expect.arrayContaining(['snake', 'auction']))
    expect(body.allowed).not.toContain('linear')
    expect(wroteNothing()).toBe(true)
  })

  // The Draft tab sends its whole form with every save, the draft's own type included.
  it.each([
    ['a Guilly league already on linear', 'guillotine', 'linear'],
    ['a devy league, whose stored type reads back as plain snake', 'devy', 'snake'],
    ['a C2C league', 'c2c', 'snake'],
  ])('%s still saves the rest of the form', async (_label, type, stored) => {
    league(type)
    given(stored, 'live')
    expect((await patch({ draft_type: stored, snake_or_linear: stored, timer_seconds: 120 })).status).toBe(200)
    expect(writtenConfig()).toMatchObject({ timer_seconds: 120 })
    expect(writtenConfig()).not.toHaveProperty('draft_type')
  })

  it('[control] a type the league has is saved', async () => {
    league('guillotine', 'guillotine')
    given('snake', 'live')
    expect((await patch({ draft_type: 'auction' })).status).toBe(200)
    expect(writtenConfig()).toMatchObject({ draft_type: 'auction' })
  })
})

describe('once the draft starts', () => {
  it.each(['in_progress', 'paused', 'completed'])('a %s draft keeps its mode', async (status) => {
    given('snake', 'live', status)
    const res = await patch({ executionMode: 'auto' })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('DRAFT_MODE_LOCKED')
    expect(wroteNothing()).toBe(true)
  })

  it('sending the mode it already has is not a change, so other saves still go through', async () => {
    given('snake', 'live', 'paused')
    expect((await patch({ executionMode: 'live', timerMode: 'per_pick' })).status).toBe(200)
    expect(writtenMode()).toBeUndefined()
  })
})
