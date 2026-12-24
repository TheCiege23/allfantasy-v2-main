/**
 * The draft room's settings window has two Round 1 switches: "Round 1 on-screen pick reveal" and its narration.
 * It sent both to PATCH /api/leagues/[id]/draft/settings, which took neither, saved nothing and answered ok with the
 * old value. So the reveal could never be turned off and the narration could never be turned on.
 *
 * The last block reads the list of switches off the window itself, so a switch added there without a line in the
 * route fails here instead of shipping as a control that does nothing.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
vi.mock('@/lib/league/league-settings-draft-sync', () => ({ syncDraftSessionFromLeagueSettings: m.syncSession }))
vi.mock('@/lib/tournament/divisions/leagueDraftTimeToTournament', () => ({ copyLeagueDraftTimeToTournament: vi.fn().mockResolvedValue('not_linked') }))
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromLegacyMocks())

import { PATCH } from '@/app/api/leagues/[leagueId]/draft/settings/route'

const variant = () => ({ config: { draft_type: 'snake', rounds: 15, timer_seconds: 90 }, draftUISettings: { timerMode: 'per_pick', executionMode: 'live' }, sessionVariant: null, leagueSize: 12 })
function given(status = 'pre_draft', league: Record<string, unknown> = {}) {
  m.getVariant.mockResolvedValue(variant())
  m.updateVariant.mockResolvedValue(variant())
  m.prisma.draftSession.findFirst.mockResolvedValue({ id: 'ds1', status })
  m.prisma.league.findUnique.mockResolvedValue({ leagueType: 'pirate', leagueVariant: 'pirate', timezone: 'America/New_York', leagueSize: 12, settings: {}, ...league })
}
function patch(body: Record<string, unknown>) {
  const req = new Request('http://x/api/leagues/L/draft/settings', { method: 'PATCH', body: JSON.stringify(body) })
  return PATCH(req as never, { params: Promise.resolve({ leagueId: 'L' }) })
}
/** The draft-room switches this save wrote, or undefined when it wrote none. */
const written = () => m.updateVariant.mock.calls[0]?.[1]?.draftUISettings as Record<string, unknown> | undefined

beforeEach(() => {
  vi.clearAllMocks()
  m.prisma.leagueSettings.findUnique.mockResolvedValue(null)
  m.prisma.leagueSettings.upsert.mockImplementation(async ({ update }: { update: Record<string, unknown> }) => ({ leagueId: 'L', ...update }))
  m.syncSession.mockResolvedValue(undefined)
})

describe('the Round 1 switches are saved', () => {
  it('turning the Round 1 pick reveal off is written for the draft room', async () => {
    given()
    expect((await patch({ roundOnePickAnnouncementEnabled: false })).status).toBe(200)
    expect(written()).toEqual({ roundOnePickAnnouncementEnabled: false })
  })

  it('turning it back on is written too', async () => {
    given()
    expect((await patch({ roundOnePickAnnouncementEnabled: true })).status).toBe(200)
    expect(written()).toEqual({ roundOnePickAnnouncementEnabled: true })
  })

  it('the Round 1 narration switch is written', async () => {
    given()
    expect((await patch({ roundOneHeyGenHighlightEnabled: true })).status).toBe(200)
    expect(written()).toEqual({ roundOneHeyGenHighlightEnabled: true })
  })

  it('both can change in the same save, during a live draft as well as before it', async () => {
    for (const status of ['pre_draft', 'in_progress', 'paused']) {
      vi.clearAllMocks()
      given(status)
      const res = await patch({ roundOnePickAnnouncementEnabled: false, roundOneHeyGenHighlightEnabled: true })
      expect(res.status, status).toBe(200)
      expect(written(), status).toEqual({ roundOnePickAnnouncementEnabled: false, roundOneHeyGenHighlightEnabled: true })
    }
  })

  it('[control] a value that is not on or off is not saved', async () => {
    given()
    expect((await patch({ roundOnePickAnnouncementEnabled: 'no', roundOneHeyGenHighlightEnabled: 1 })).status).toBe(200)
    expect(m.updateVariant).not.toHaveBeenCalled()
  })

  it('[control] a switch the route always took is still written the same way', async () => {
    given()
    expect((await patch({ commissionerPauseControlsEnabled: false })).status).toBe(200)
    expect(written()).toEqual({ commissionerPauseControlsEnabled: false })
  })
})

describe('every on/off switch in the draft room settings window reaches the save', () => {
  const source = readFileSync(join(process.cwd(), 'components/app/draft-room/DraftRoomSettingsModal.tsx'), 'utf8')
  // Each switch in the window writes one key: `onChange={(v) => setDraftUI((p) => ({ ...p, <key>: v }))}`.
  const switches = [...new Set([...source.matchAll(/setDraftUI\(\(p\) => \(\{ \.\.\.p, (\w+): v \}\)\)/g)].map((hit) => hit[1]!))].sort()

  it('[control] the list of switches was read off the window', () => {
    expect(switches.length).toBeGreaterThanOrEqual(12)
    expect(switches).toEqual(expect.arrayContaining(['roundOnePickAnnouncementEnabled', 'roundOneHeyGenHighlightEnabled', 'pickTradeEnabled', 'autoPickEnabled']))
  })

  it.each(switches)('%s is written, or refused out loud, never dropped in silence', async (key) => {
    // A plain redraft league: a Pirate League's pick-trading switch is refused by design
    // (lib/draft-defaults/DraftUISettingsResolver.ts forces it off; its own tests cover that).
    given('pre_draft', { leagueType: 'redraft', leagueVariant: null })
    const res = await patch({ [key]: true })
    const saved = written()
    const silentlyDropped = res.status === 200 && (!saved || !(key in saved))
    expect(silentlyDropped, `${key}: answered ${res.status} and wrote ${JSON.stringify(saved ?? null)}`).toBe(false)
  })
})
