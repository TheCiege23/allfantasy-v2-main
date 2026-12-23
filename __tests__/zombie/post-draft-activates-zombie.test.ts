import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The draft is what gives a zombie league its season, so post-draft artifacts is where the league
 * starts. A failure there must not cost the rest of the post-draft work.
 */

const m = vi.hoisted(() => ({
  finalizeRosterAssignments: vi.fn(),
  sync: vi.fn(),
  tournament: vi.fn(),
  ensureGuillotineSeason: vi.fn(),
  bootstrapSurvivorGuillotine: vi.fn(),
  activate: vi.fn(),
  rankings: vi.fn(),
}))
import { journal, resetJournal, due } from '@/__tests__/draft/phase-one-journal-fixture'
vi.mock('@/lib/prisma', async () => ({ prisma: (await import('@/__tests__/draft/phase-one-journal-fixture')).fixtureDb }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: async () => ({ applied: false, from: 'post_draft' }) }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftCompletion', () => ({ completeSeasonDraft: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: vi.fn().mockResolvedValue(false) }))
vi.mock('@/lib/live-draft-engine/RosterAssignmentService', () => ({ finalizeRosterAssignments: m.finalizeRosterAssignments }))
vi.mock('@/lib/redraft/finalizeDraftToRedraftSeason', () => ({ emitSeasonActivated: vi.fn(), syncCompletedDraftToRedraftSeason: m.sync }))
vi.mock('@/lib/bestball/nativeTournament', () => ({ ensureNativeTournamentEntries: m.tournament }))
vi.mock('@/lib/guillotine/ensureGuillotineSeason', () => ({ ensureGuillotineSeason: m.ensureGuillotineSeason }))
vi.mock('@/lib/survivor-guillotine/operations', () => ({ bootstrapSGAfterDraft: m.bootstrapSurvivorGuillotine }))
vi.mock('@/lib/zombie/activateNativeZombieLeague', () => ({ ensureZombieSeasonActivated: m.activate }))
vi.mock('@/lib/post-draft-manager-ranking', () => ({ computeAndPersistDraftRankings: m.rankings }))
vi.mock('@/lib/survivor/SurvivorDraftBootstrapService', () => ({
  runSurvivorPostDraftBootstrap: vi.fn().mockResolvedValue({ isSurvivor: false, warnings: [] }),
}))

import { runPostDraftFinalizationArtifacts } from '@/lib/live-draft-engine/postDraftFinalizeArtifacts'

beforeEach(() => {
  vi.clearAllMocks()
  resetJournal('L1')
  m.finalizeRosterAssignments.mockResolvedValue({})
  m.sync.mockResolvedValue({ skipped: false, seasonId: 's1', redraftRostersCreated: 8, redraftPlayersCreated: 128, redraftPlayersAlreadyPresent: 0, skippedPicks: 0 })
  m.tournament.mockResolvedValue(undefined)
  m.ensureGuillotineSeason.mockResolvedValue({ ok: false, reason: 'NOT_GUILLOTINE' })
  m.bootstrapSurvivorGuillotine.mockResolvedValue({ status: 'not_applicable' })
  m.activate.mockResolvedValue({ ok: false, reason: 'NOT_ZOMBIE' })
  m.rankings.mockResolvedValue(true)
})

it('runs Survivor Guillotine setup after the shared draft-to-roster handoff', async () => {
  await runPostDraftFinalizationArtifacts('L1')
  expect(m.bootstrapSurvivorGuillotine).toHaveBeenCalledWith('L1')
  expect(m.sync.mock.invocationCallOrder[0]).toBeLessThan(m.bootstrapSurvivorGuillotine.mock.invocationCallOrder[0])
})

describe('runPostDraftFinalizationArtifacts — zombie', () => {
  it('starts the zombie league on the season the draft just created', async () => {
    await runPostDraftFinalizationArtifacts('L1')
    expect(m.activate).toHaveBeenCalledWith({ leagueId: 'L1', redraftSeasonId: 's1' })
  })

  it('a failed activation does not cost the rest of the post-draft work', async () => {
    m.activate.mockRejectedValueOnce(new Error('db blip'))
    await runPostDraftFinalizationArtifacts('L1')
    expect(journal).toMatchObject({ state: 'retry', issue: 'specialty' })
    expect(m.rankings).not.toHaveBeenCalled()
    due()
    await runPostDraftFinalizationArtifacts('L1')
    expect(m.rankings).toHaveBeenCalledWith('L1')
    expect(m.sync).toHaveBeenCalledTimes(1)
    expect(journal.state).toBe('ready')
  })

  it('a tournament entry failure does not stop zombie activation or rankings', async () => {
    m.tournament.mockRejectedValueOnce(new Error('tournament unavailable'))
    await runPostDraftFinalizationArtifacts('L1')
    expect(journal).toMatchObject({ state: 'retry', issue: 'specialty' })
    expect(m.rankings).not.toHaveBeenCalled()
    due()
    await runPostDraftFinalizationArtifacts('L1')
    expect(m.activate).toHaveBeenCalledWith({ leagueId: 'L1', redraftSeasonId: 's1' })
    expect(m.rankings).toHaveBeenCalledWith('L1')
    expect(m.sync).toHaveBeenCalledTimes(1)
    expect(journal.state).toBe('ready')
  })

  it('does not try when the draft produced no season', async () => {
    m.sync.mockResolvedValue({ skipped: true, reason: 'draft_not_completed' })
    await runPostDraftFinalizationArtifacts('L1')
    expect(m.activate).not.toHaveBeenCalled()
  })
})
