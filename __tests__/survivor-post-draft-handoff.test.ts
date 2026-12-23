import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/tournament/seasonDraftMutationGate', () => ({ isSeasonTournamentDraft: async () => false }))
vi.mock('@/lib/tournament/seasonDraftCompletion', () => ({ completeSeasonDraft: vi.fn() }))
vi.mock('@/lib/bestball/nativeTournament', () => ({ ensureNativeTournamentEntries: vi.fn() }))
vi.mock('@/lib/guillotine/ensureGuillotineSeason', () => ({ ensureGuillotineSeason: async () => ({ ok: false, reason: 'NOT_GUILLOTINE' }) }))
vi.mock('@/lib/survivor-guillotine/operations', () => ({ bootstrapSGAfterDraft: async () => ({ status: 'not_applicable' }) }))
vi.mock('@/lib/zombie/activateNativeZombieLeague', () => ({ ensureZombieSeasonActivated: async () => ({ ok: false, reason: 'NOT_ZOMBIE' }) }))

const m = vi.hoisted(() => ({
  survivor: vi.fn(), finalize: vi.fn(), sync: vi.fn(), rankings: vi.fn(),
}))
import { journal, resetJournal, due } from '@/__tests__/draft/phase-one-journal-fixture'
vi.mock('@/lib/prisma', async () => ({ prisma: (await import('@/__tests__/draft/phase-one-journal-fixture')).fixtureDb }))
vi.mock('@/server/services/leagueLifecycleService', () => ({ applyPostDraftLifecycleInTransaction: async () => ({ applied: false, from: 'post_draft' }) }))
vi.mock('@/server/services/auditService', () => ({ logAction: vi.fn() }))
vi.mock('@/lib/live-draft-engine/RosterAssignmentService', () => ({ finalizeRosterAssignments: m.finalize }))
vi.mock('@/lib/redraft/finalizeDraftToRedraftSeason', () => ({ emitSeasonActivated: vi.fn(), syncCompletedDraftToRedraftSeason: m.sync }))
vi.mock('@/lib/survivor/SurvivorDraftBootstrapService', () => ({ runSurvivorPostDraftBootstrap: m.survivor }))
vi.mock('@/lib/post-draft-manager-ranking', () => ({ computeAndPersistDraftRankings: m.rankings }))

import { runPostDraftFinalizationArtifacts, syncPostDraftArtifactsIfCompletedThrottled } from '@/lib/live-draft-engine/postDraftFinalizeArtifacts'

describe('Survivor completion handoff and repair', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.restoreAllMocks()
    resetJournal('survivor-handoff')
    m.sync.mockResolvedValue({ skipped: false, seasonId: 's1' })
    m.rankings.mockResolvedValue(true)
    m.survivor.mockResolvedValue({ isSurvivor: true, setupComplete: true, warnings: [] })
  })

  it('does not finish the artifact handoff while Survivor initialization is still pending', async () => {
    let release!: (value: unknown) => void
    m.survivor.mockReturnValue(new Promise((resolve) => { release = resolve }))
    let completed = false
    const pending = runPostDraftFinalizationArtifacts('survivor-handoff').then(() => { completed = true })
    await vi.waitFor(() => expect(m.survivor).toHaveBeenCalled())
    expect(completed).toBe(false)
    expect(m.finalize).toHaveBeenCalledWith('survivor-handoff', 'board', { attempt: 1, seats: ['r'] })
    expect(m.survivor).toHaveBeenCalledWith('survivor-handoff', { canonicalOnly: true })
    release({ isSurvivor: true, setupComplete: true, warnings: [] })
    await pending
    expect(completed).toBe(true)
    expect(m.rankings).toHaveBeenCalledWith('survivor-handoff')
  })

  it('retries a failed setup on the next completed-draft poll, then throttles successful repeats', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    m.survivor.mockRejectedValueOnce(new Error('transaction rolled back'))
    await syncPostDraftArtifactsIfCompletedThrottled('survivor-handoff')
    await syncPostDraftArtifactsIfCompletedThrottled('survivor-handoff')
    expect(m.survivor).toHaveBeenCalledTimes(1)
    expect(journal.state).toBe('retry')
    due()
    await syncPostDraftArtifactsIfCompletedThrottled('survivor-handoff')
    expect(m.survivor).toHaveBeenCalledTimes(2)
    expect(m.rankings).toHaveBeenCalledTimes(1)
    await syncPostDraftArtifactsIfCompletedThrottled('survivor-handoff')
    expect(m.survivor).toHaveBeenCalledTimes(2)
  })

  it('keeps the specialty checkpoint pending for rule or ownership blockers', async () => {
    m.survivor.mockResolvedValue({ isSurvivor: true, setupComplete: false, warnings: ['Claim the remaining team.'] })
    await runPostDraftFinalizationArtifacts('survivor-handoff')
    expect(journal).toMatchObject({ state: 'retry', issue: 'specialty', readyAt: null })
    expect(m.rankings).not.toHaveBeenCalled()
    expect(m.sync).toHaveBeenCalledTimes(1)
  })
})
