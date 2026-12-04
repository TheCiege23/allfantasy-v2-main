/**
 * Best ball audit item I (docs/audits/best-ball-audit-2026-12-03.md): a Draft tab save that does not change the
 * round count must leave it alone. The panel used to send the roster-computed count with every save, and the
 * route gave anyone without AF Commissioner that count, so saving the timer or the reversal round turned an
 * 18-round draft into 21 with no word. These pin the route's half: the same count the draft already has is a
 * no-op (rounds, LeagueSettings row and the manual-override flag), and a real change still follows the rules.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  prisma: {
    league: { findUnique: vi.fn() },
    draftSession: { findFirst: vi.fn() },
    leagueSettings: { findUnique: vi.fn(), upsert: vi.fn() },
  },
  updateVariant: vi.fn(),
  getVariant: vi.fn(),
  hasPlan: vi.fn(),
  computed: vi.fn(),
  markManual: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: 'commish' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/lib/commissioner/permissions', () => ({ assertCommissioner: vi.fn().mockResolvedValue(undefined), isCommissioner: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: vi.fn().mockResolvedValue(false), SEASON_DRAFT_MUTATION_BLOCKED: 'blocked' }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterFitValidation', () => ({ validateDraftRoundsFitRoster: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({ getDraftVariantSettings: m.getVariant, updateDraftVariantSettings: m.updateVariant }))
vi.mock('@/lib/draft-types/draftTypeRegistry', async (orig) => ({
  ...(await orig<typeof import('@/lib/draft-types/draftTypeRegistry')>()),
  isDraftTypeAllowedOnSettingsTab: vi.fn().mockReturnValue(true),
}))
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
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({ hasAfCommissionerPlan: m.hasPlan }))
vi.mock('@/lib/draft/computedDraftRounds', () => ({ getComputedDraftRounds: m.computed }))
vi.mock('@/lib/draft/syncDraftRoundsToRoster', () => ({ markDraftRoundsManual: m.markManual }))
// The "What changed" card reads (and publishes) the rules before and after; not this test's subject, and its
// module graph is heavy enough that a cold first load ran past the test timeout.
vi.mock('@/lib/league-rules-explainer/loadDraftRules', () => ({
  loadDraftRulesSafe: vi.fn().mockResolvedValue(null), loadRookieLotteryRulesSafe: vi.fn().mockResolvedValue(null), draftRuleChanges: vi.fn().mockReturnValue([]),
}))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: vi.fn() }))
vi.mock('@/lib/tournament/divisions/leagueDraftTimeToTournament', () => ({ copyLeagueDraftTimeToTournament: vi.fn().mockResolvedValue('not_linked') }))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { PATCH } from '@/app/api/leagues/[leagueId]/draft/settings/route'

/** The draft has 18 rounds; the roster template says 21 (the best ball mismatch the audit found). */
const variant = { config: { rounds: 18, timer_seconds: 90 }, draftUISettings: { timerMode: 'per_pick' }, sessionVariant: null, leagueSize: 12 }

function patch(body: Record<string, unknown>) {
  const req = new Request('http://x/api/leagues/L/draft/settings', { method: 'PATCH', body: JSON.stringify(body) })
  return PATCH(req as never, { params: Promise.resolve({ leagueId: 'L' }) })
}
/** The rounds the save wrote to the draft config, or undefined when it left them alone. */
const writtenRounds = () => m.updateVariant.mock.calls[0]?.[1]?.config?.rounds
const rowRounds = () => m.prisma.leagueSettings.upsert.mock.calls[0]?.[0]?.update?.rounds

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.league.findUnique.mockResolvedValue({ leagueType: 'redraft', leagueVariant: 'best_ball', timezone: 'America/New_York', leagueSize: 12, settings: {} })
  m.prisma.draftSession.findFirst.mockResolvedValue({ id: 'ds1', status: 'pre_draft' })
  m.prisma.leagueSettings.findUnique.mockResolvedValue(null)
  m.prisma.leagueSettings.upsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L', ...update }))
  m.getVariant.mockResolvedValue(variant)
  m.updateVariant.mockResolvedValue(variant)
  m.computed.mockResolvedValue({ rounds: 21, rosterSpots: 21, countsTaxiAndDevy: false })
  m.markManual.mockResolvedValue(undefined)
})

describe('without AF Commissioner', () => {
  beforeEach(() => m.hasPlan.mockResolvedValue(false))

  it('🛑 saving the timer with the draft\'s own 18 rounds keeps 18 (it used to become the roster\'s 21)', async () => {
    expect((await patch({ rounds: 18, timer_seconds: 120 })).status).toBe(200)
    expect(writtenRounds()).toBeUndefined()
    expect(rowRounds()).toBeUndefined()
    expect(m.updateVariant.mock.calls[0]![1].config).toMatchObject({ timer_seconds: 120 })
    expect(m.markManual).not.toHaveBeenCalled()
  })

  it('a save with no rounds at all leaves them alone too', async () => {
    expect((await patch({ timer_seconds: 120 })).status).toBe(200)
    expect(writtenRounds()).toBeUndefined()
    expect(m.markManual).not.toHaveBeenCalled()
  })

  it('"Match roster spots" (the roster\'s 21) is a real change and is saved', async () => {
    expect((await patch({ rounds: 21 })).status).toBe(200)
    expect(writtenRounds()).toBe(21)
    expect(rowRounds()).toBe(21)
    expect(m.markManual).toHaveBeenCalledWith('L', false)
  })

  it('any other count is still the roster\'s: a hand-picked count stays an AF Commissioner tool', async () => {
    expect((await patch({ rounds: 16 })).status).toBe(200)
    expect(writtenRounds()).toBe(21)
  })
})

describe('with AF Commissioner', () => {
  beforeEach(() => m.hasPlan.mockResolvedValue(true))

  it('an unrelated save neither rewrites the count nor marks it a manual override', async () => {
    expect((await patch({ rounds: 18, timer_seconds: 120 })).status).toBe(200)
    expect(writtenRounds()).toBeUndefined()
    expect(m.markManual).not.toHaveBeenCalled()
  })

  it('a chosen count is saved and remembered as an override', async () => {
    expect((await patch({ rounds: 20 })).status).toBe(200)
    expect(writtenRounds()).toBe(20)
    expect(rowRounds()).toBe(20)
    expect(m.markManual).toHaveBeenCalledWith('L', true)
  })
})
