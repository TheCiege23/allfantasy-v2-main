/**
 * "Overnight pause" chosen in the draft room's Timer mode menu (2026-12-23 audit).
 *
 * The room sends the mode alone. The clock stops at night only when the league also has pause hours, and only
 * League Settings saved those. So the choice saved, showed as on, and the clock ran all night. On a fast clock
 * League Settings does not offer the pause at all, while the room took the choice and did nothing with it.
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
  reconcileClock: vi.fn(),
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
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ getOrphanRosterIdsForLeague: vi.fn().mockResolvedValue([]) }))
vi.mock('@/lib/commissioner-ai-draft-manager', () => ({ buildApiResponse: vi.fn(), parseCommissionerAiManagers: vi.fn() }))
vi.mock('@/lib/orphan-ai-manager/OrphanAIManagerService', () => ({ getRecentAuditEntries: vi.fn() }))
vi.mock('@/lib/provider-config', () => ({ getProviderStatus: vi.fn().mockReturnValue({ anyAi: false }) }))
vi.mock('@/lib/draft-notifications', () => ({ notifyOrphanAiManagerAssigned: vi.fn(), notifyDraftTimeSet: vi.fn() }))
vi.mock('@/lib/sport-scope', async (orig) => ({ ...(await orig<typeof import('@/lib/sport-scope')>()), supportsIdpLeagueSport: vi.fn() }))
vi.mock('@/lib/draft-room/ensureDraftPoolReady', () => ({ triggerDraftPoolPrewarmBackground: vi.fn() }))
vi.mock('@/lib/draft-room/currentDraftSession', () => ({ CURRENT_DRAFT_SESSION_ORDER: [] }))
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({ hasAfCommissionerPlan: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/draft/computedDraftRounds', () => ({ getComputedDraftRounds: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/draft/syncDraftRoundsToRoster', () => ({ markDraftRoundsManual: vi.fn() }))
vi.mock('@/lib/league-rules-explainer/loadDraftRules', () => ({
  loadDraftRulesSafe: vi.fn().mockResolvedValue(null), loadRookieLotteryRulesSafe: vi.fn().mockResolvedValue(null), draftRuleChanges: vi.fn().mockReturnValue([]),
}))
vi.mock('@/lib/league-rules-explainer/publishRuleChanges', () => ({ publishRuleChangesEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/tournament/divisions/leagueDraftTimeToTournament', () => ({ copyLeagueDraftTimeToTournament: vi.fn().mockResolvedValue('not_linked') }))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ reconcileOvernightDraftTimerForLeague: m.reconcileClock }))

import { PATCH } from '@/app/api/leagues/[leagueId]/draft/settings/route'

const HOURS = { start: '23:00', end: '07:30', timezone: 'America/Chicago' }

function given(timerSeconds: number, ui: Record<string, unknown> = {}) {
  const variant = { config: { draft_type: 'snake', rounds: 15, timer_seconds: timerSeconds }, draftUISettings: { timerMode: 'per_pick', executionMode: 'live', ...ui }, sessionVariant: null, leagueSize: 12 }
  m.getVariant.mockResolvedValue(variant)
  m.updateVariant.mockResolvedValue(variant)
  m.prisma.draftSession.findFirst.mockResolvedValue({ id: 'ds1', status: 'pre_draft' })
  m.prisma.league.findUnique.mockResolvedValue({ leagueType: 'pirate', leagueVariant: 'pirate', timezone: 'America/Denver', leagueSize: 12, settings: {} })
}
const patch = (body: Record<string, unknown>) =>
  PATCH(new Request('http://x/api/leagues/L/draft/settings', { method: 'PATCH', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'L' }) })
/** What the draft room will read, and what League Settings will read. */
const room = () => m.updateVariant.mock.calls[0]?.[1]?.draftUISettings as Record<string, unknown> | undefined
const settingsRow = () => m.prisma.leagueSettings.upsert.mock.calls[0]?.[0]?.update as Record<string, unknown> | undefined

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.leagueSettings.findUnique.mockResolvedValue(null)
  m.prisma.leagueSettings.upsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L', ...update }))
})

describe('Overnight pause chosen in the draft room', () => {
  it('🛑 a slow draft with no hours yet gets them, in the league’s time zone, and managers can still pick', async () => {
    given(8 * 3600)
    expect((await patch({ timerMode: 'overnight_pause' })).status).toBe(200)
    expect(room()).toEqual({
      timerMode: 'overnight_pause',
      slowDraftPauseWindow: { start: '21:00', end: '09:00', timezone: 'America/Denver' },
      allowPicksDuringOvernightPause: true,
    })
    // League Settings shows the same switch and hours.
    expect(settingsRow()).toMatchObject({ slowDraftPause: true, slowPauseFrom: '21:00', slowPauseUntil: '09:00' })
  })

  it('the hours the commissioner already chose are kept', async () => {
    given(4 * 3600, { slowDraftPauseWindow: HOURS })
    expect((await patch({ timerMode: 'overnight_pause' })).status).toBe(200)
    expect(room()?.slowDraftPauseWindow).toEqual(HOURS)
    expect(settingsRow()).toMatchObject({ slowDraftPause: true, slowPauseFrom: '23:00', slowPauseUntil: '07:30' })
  })

  it('🛑 a fast clock is told why, and nothing is saved', async () => {
    given(90)
    const res = await patch({ timerMode: 'overnight_pause' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('30 minutes or more per pick')
    expect(m.updateVariant).not.toHaveBeenCalled()
    expect(m.prisma.leagueSettings.upsert).not.toHaveBeenCalled()
  })

  it('exactly 30 minutes per pick is a slow draft', async () => {
    given(30 * 60)
    expect((await patch({ timerMode: 'overnight_pause' })).status).toBe(200)
  })

  it('🛑 choosing another mode turns the League Settings switch off with it', async () => {
    given(8 * 3600, { timerMode: 'overnight_pause', slowDraftPauseWindow: HOURS })
    expect((await patch({ timerMode: 'per_pick' })).status).toBe(200)
    expect(room()).toEqual({ timerMode: 'per_pick' })
    expect(settingsRow()).toMatchObject({ slowDraftPause: false })
  })

  it('[control] a pause that is already on with its hours is not rewritten', async () => {
    given(8 * 3600, { timerMode: 'overnight_pause', slowDraftPauseWindow: HOURS, allowPicksDuringOvernightPause: false })
    expect((await patch({ timerMode: 'overnight_pause' })).status).toBe(200)
    expect(room()).toEqual({ timerMode: 'overnight_pause' })
    expect(m.prisma.leagueSettings.upsert).not.toHaveBeenCalled()
  })

  it('[control] the other modes save as before', async () => {
    given(90)
    expect((await patch({ timerMode: 'none' })).status).toBe(200)
    expect(room()).toEqual({ timerMode: 'none' })
    expect(m.prisma.leagueSettings.upsert).not.toHaveBeenCalled()
  })

  it('[control] League Settings still saves its own hours', async () => {
    given(8 * 3600)
    expect((await patch({ slowDraftPauseEnabled: true, slowDraftPauseFrom: '22:00', slowDraftPauseTo: '08:00' })).status).toBe(200)
    expect(room()).toMatchObject({ timerMode: 'overnight_pause', slowDraftPauseWindow: { start: '22:00', end: '08:00' }, allowPicksDuringOvernightPause: true })
  })
})

/** 2026-12-27: Soft pause saved, read as on, and the clock ran on to zero. */
describe('Soft pause chosen in the draft room', () => {
  const givenType = (draftType: string, ui: Record<string, unknown> = {}) => {
    given(90, ui)
    const variant = { config: { draft_type: draftType, rounds: 15, timer_seconds: 90 }, draftUISettings: { timerMode: 'per_pick', executionMode: 'live', ...ui }, sessionVariant: null, leagueSize: 12 }
    m.getVariant.mockResolvedValue(variant)
    m.updateVariant.mockResolvedValue(variant)
  }

  it.each(['snake', 'linear'])('stops the clock of a %s draft in the same save', async (type) => {
    givenType(type)
    expect((await patch({ timerMode: 'soft_pause' })).status).toBe(200)
    expect(room()).toEqual({ timerMode: 'soft_pause' })
    expect(m.reconcileClock).toHaveBeenCalledWith('L')
    // After the write, or it would read the mode the league just left.
    expect(m.reconcileClock.mock.invocationCallOrder[0]!).toBeGreaterThan(m.updateVariant.mock.invocationCallOrder[0]!)
  })

  it('starting the clock again does the same, the other way', async () => {
    givenType('snake', { timerMode: 'soft_pause' })
    expect((await patch({ timerMode: 'per_pick' })).status).toBe(200)
    expect(m.reconcileClock).toHaveBeenCalledWith('L')
  })

  it('🛑 an auction is told to use Pause draft, and nothing is saved', async () => {
    givenType('auction')
    const res = await patch({ timerMode: 'soft_pause' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'SOFT_PAUSE_NOT_FOR_AUCTION' })
    expect(m.updateVariant).not.toHaveBeenCalled()
    expect(m.reconcileClock).not.toHaveBeenCalled()
  })

  it('a save that does not touch the timer mode leaves the clock alone', async () => {
    givenType('snake', { timerMode: 'soft_pause' })
    expect((await patch({ rounds: 15 })).status).toBe(200)
    expect(m.reconcileClock).not.toHaveBeenCalled()
  })

  it('a clock that could not be moved right away does not fail the save: the next poll moves it', async () => {
    givenType('snake')
    m.reconcileClock.mockRejectedValueOnce(new Error('busy'))
    expect((await patch({ timerMode: 'soft_pause' })).status).toBe(200)
  })
})
