/**
 * The re-entry draft's server step (lib/guillotine/reentryDraftRun.ts): after the chop before the redemption week,
 * the best chopped team comes back (the rows the chop undo resets), gets the survivors' lowest FAAB, and drafts free
 * agents in a 'reentry' dispersal draft. Recorded once; a draft that failed to open is retried WITHOUT reviving again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const { state, calls, rec, tx, createDraft, startDraft, getActiveDraftForLeague, pickem } = vi.hoisted(() => {
const state: { settings: Record<string, unknown>; scores: Array<{ rosterId: string; weekOrPeriod: number; periodPoints: number }> | null } = { settings: {}, scores: null }
const calls: Record<string, unknown[]> = {}
const rec = (name: string) => (...a: unknown[]) => {
  ;(calls[name] ??= []).push(a[0])
  return undefined
}

const tx = {
  $queryRaw: async () => [],
  league: {
    findUnique: async () => ({ settings: state.settings }),
    update: async (a: { data: { settings: Record<string, unknown> } }) => {
      state.settings = a.data.settings
    },
  },
  roster: {
    findMany: async () => [
      { faabRemaining: 40, redraftRosterId: 'rr-s1' },
      { faabRemaining: 15, redraftRosterId: 'rr-s2' },
      { faabRemaining: 2, redraftRosterId: 'rr-dead' },
    ],
    updateMany: async (a: unknown) => rec('rosterFaab')(a),
  },
  redraftRoster: {
    findMany: async () => [{ id: 'rr-s1' }, { id: 'rr-s2' }],
    updateMany: async (a: unknown) => rec('revive')(a),
    count: async () => 3,
  },
  guillotineRosterState: { updateMany: async (a: unknown) => rec('stateCleared')(a) },
  leagueTeam: { updateMany: async (a: unknown) => rec('teamCleared')(a) },
  guillotineElimination: {
    findMany: async () => [{ id: 'el1', eliminatedRosterId: 'rr-a', scoringPeriod: 5 }],
    deleteMany: async (a: unknown) => rec('elimDeleted')(a),
  },
  guillotineSeason: { update: async (a: unknown) => rec('seasonActive')(a) },
  guillotineEventLog: { create: async (a: unknown) => rec('event')(a) },
  leagueAuditLog: { create: async (a: unknown) => rec('audit')(a) },
}

const createDraft = vi.fn()
const startDraft = vi.fn(async () => undefined)
const getActiveDraftForLeague = vi.fn(async () => null)
// Pick'em season points (lib/guillotine/nextChopPickStore.ts): Redemption's first tie-break after total.
const pickem = vi.fn(async () => new Map<string, number>())
  return { state, calls, rec, tx, createDraft, startDraft, getActiveDraftForLeague, pickem }
})

vi.mock('@/lib/prisma', () => ({
  prisma: {
    ...tx,
    redraftSeason: { findUnique: async () => ({ id: 'S1', leagueId: 'L1', status: 'active' }) },
    league: {
      findUnique: async () => ({ settings: state.settings, season: 2026, sport: 'NBA', rosterSize: 13, platform: 'allfantasy', userId: 'owner', name: 'Chop Shop' }),
      update: tx.league.update,
    },
    guillotineSeason: { findFirst: async () => ({ id: 'G1', status: 'active', currentScoringPeriod: 7, createdAt: new Date('2026-10-01') }) },
    guillotineRosterState: {
      findMany: async () => [
        { rosterId: 'a', choppedInPeriod: 5 },
        { rosterId: 'b', choppedInPeriod: 6 },
        { rosterId: 'orphan', choppedInPeriod: 4 },
      ],
    },
    roster: {
      findMany: async (a: { where: { id?: { in: string[] } } }) =>
        a.where.id?.in ? [{ id: 'a', platformUserId: 'u-a' }, { id: 'b', platformUserId: 'u-b' }, { id: 'orphan', platformUserId: 'orphan-xyz' }] : [],
    },
    guillotinePeriodScore: {
      findMany: async () => state.scores ?? [
        { rosterId: 'a', weekOrPeriod: 4, periodPoints: 100 },
        { rosterId: 'a', weekOrPeriod: 5, periodPoints: 90 },
        { rosterId: 'b', weekOrPeriod: 5, periodPoints: 60 },
        { rosterId: 'b', weekOrPeriod: 6, periodPoints: 70 },
        { rosterId: 'orphan', weekOrPeriod: 4, periodPoints: 999 },
      ],
    },
    redraftRosterPlayer: { findMany: async () => [{ playerId: 'p2' }] },
    waiverClaim: { findMany: async () => [{ addPlayerId: 'p3' }] },
    redraftWaiverClaim: { findMany: async () => [] },
    guillotineWaiverRelease: { findMany: async () => [] },
    dispersalDraft: { findUnique: async () => null },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  },
}))
vi.mock('@/lib/guillotine/importedLeagueGuard', () => ({ isImportedLeague: async () => false }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: async () => new Map([['a', 'Axes']]) }))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ resolveRedraftRosterIds: async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `rr-${id}`])) }))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async (_t: unknown, ids: string[]) => rec('faabMirror')(ids) }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({
  getResolvedDraftPoolForLeague: async (_l: string, opts: unknown) => {
    rec('board')(opts)
    return { entries: ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => ({ playerId: id, name: id.toUpperCase(), position: 'PG', team: 'BOS' })) }
  },
}))
vi.mock('@/lib/waiver-wire', () => ({ getEffectiveLeagueWaiverSettings: async () => ({ normalizedWaiverType: 'faab' }) }))
vi.mock('@/lib/waiver-wire/dropped-player-waivers', () => ({
  loadDroppedPlayerHoldPolicy: async () => ({ hours: 24, byPosition: {} }),
  loadDroppedPlayerHolds: async () => new Map([['p4', { until: new Date() }]]),
}))
vi.mock('@/lib/dispersal-draft/DispersalDraftEngine', () => ({
  DispersalDraftEngine: {
    createDraft: (...a: unknown[]) => createDraft(...a),
    startDraft: (...a: unknown[]) => startDraft(...(a as [])),
    getActiveDraftForLeague: (...a: unknown[]) => getActiveDraftForLeague(...(a as [])),
  },
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: async (...a: unknown[]) => rec('chat')(a) }))
vi.mock('@/lib/notifications/resolveAppUserIds', () => ({ resolveRecipients: async () => ({ userIds: ['app-a'] }) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: async (a: unknown) => rec('notify')(a) }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadPickemSeasonPoints: pickem }))

import { runReentryDraftForSeason } from '@/lib/guillotine/reentryDraftRun'
import { readReentryRun } from '@/lib/guillotine/reentryDraft'

const ON = { enabled: true, week: 8, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 300 }

describe('the re-entry draft step', () => {
  beforeEach(() => {
    for (const k of Object.keys(calls)) delete calls[k]
    state.settings = { guillotineRedemption: ON }
    state.scores = null
    pickem.mockReset()
    pickem.mockResolvedValue(new Map())
    createDraft.mockReset()
    createDraft.mockResolvedValue({ id: 'D1', status: 'configuring', scenario: 'reentry' })
    getActiveDraftForLeague.mockResolvedValue(null)
  })

  it('🛑 brings back the best managed chopped team, with the survivors’ lowest FAAB, and opens its draft', async () => {
    const out = await runReentryDraftForSeason({ seasonId: 'S1' })
    // a: 100 + 90 = 190 beats b: 130. The orphan's 999 does not count: nobody would draft for it.
    expect(out).toEqual({ outcome: 'opened', week: 8, draftId: 'D1', rosterIds: ['a'] })
    expect(calls.stateCleared![0]).toMatchObject({ where: { rosterId: { in: ['a'] } }, data: { choppedAt: null, choppedInPeriod: null } })
    expect(calls.revive![0]).toMatchObject({ where: { id: { in: ['rr-a'] } }, data: { isEliminated: false } })
    expect(calls.teamCleared![0]).toMatchObject({ data: { eliminatedAt: null } })
    expect(calls.elimDeleted![0]).toEqual({ where: { id: { in: ['el1'] } } })
    // Survivors are the ALIVE season teams only (rr-dead is someone already chopped): lowest is 15.
    expect(calls.rosterFaab![0]).toMatchObject({ where: { id: { in: ['a'] } }, data: { faabRemaining: 15 } })
    expect(calls.seasonActive![0]).toMatchObject({ data: { currentTeamsActive: 3 } })

    const [config, owner] = createDraft.mock.calls[0]!
    expect(owner).toBe('owner')
    expect(config).toMatchObject({ scenario: 'reentry', participantRosterIds: ['a'], manualOrder: ['a'], orderMode: 'commissioner_set', pickTimeSeconds: 300, autoPickOnTimeout: true, rounds: 13 })
    // Free agents only: p2 is on a team, p3 is claimed, p4 is on waivers.
    expect((config.assets as Array<{ playerId: string; freeAgent: boolean }>).map((a) => a.playerId)).toEqual(['p1', 'p5'])
    expect((config.assets as Array<{ freeAgent: boolean }>).every((a) => a.freeAgent)).toBe(true)
    expect(calls.board![0]).toMatchObject({ modeOverride: { draftModeLabel: 'supplemental', playerPool: 'all' } })
    expect(startDraft).toHaveBeenCalledWith('D1', 'owner')

    expect(readReentryRun(state.settings)).toMatchObject({ week: 8, status: 'opened', draftId: 'D1', rosterIds: ['a'] })
    expect(String((calls.chat![0] as unknown[])[2])).toContain('Redemption! Axes is back from the chop for week 8')
    expect(calls.notify![0]).toMatchObject({ userIds: ['app-a'], actionHref: '/league/L1/dispersal-draft/D1' })
  })

  it('🛑 level on total, the team with more pick’em season points comes back — ahead of the more recent chop', async () => {
    // a (chopped week 5) and b (chopped week 6) both total 130 over their last two weeks.
    state.scores = [
      { rosterId: 'a', weekOrPeriod: 4, periodPoints: 70 },
      { rosterId: 'a', weekOrPeriod: 5, periodPoints: 60 },
      { rosterId: 'b', weekOrPeriod: 5, periodPoints: 60 },
      { rosterId: 'b', weekOrPeriod: 6, periodPoints: 70 },
    ]
    // Without pick'em the more recent chop (b) would return.
    pickem.mockResolvedValue(new Map([['a', 3], ['b', 1]]))
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toEqual({ outcome: 'opened', week: 8, draftId: 'D1', rosterIds: ['a'] })
    expect(pickem).toHaveBeenCalledWith('L1', 2026)
  })

  it('level on total with no pick’em points: the more recent chop returns, as before', async () => {
    state.scores = [
      { rosterId: 'a', weekOrPeriod: 4, periodPoints: 70 },
      { rosterId: 'a', weekOrPeriod: 5, periodPoints: 60 },
      { rosterId: 'b', weekOrPeriod: 5, periodPoints: 60 },
      { rosterId: 'b', weekOrPeriod: 6, periodPoints: 70 },
    ]
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toMatchObject({ outcome: 'opened', rosterIds: ['b'] })
  })

  it('once: the next tick finds it done and revives nobody', async () => {
    await runReentryDraftForSeason({ seasonId: 'S1' })
    for (const k of Object.keys(calls)) delete calls[k]
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toEqual({ outcome: 'done' })
    expect(calls.revive).toBeUndefined()
    expect(createDraft).toHaveBeenCalledTimes(1)
  })

  it('🛑 a draft that failed to open is retried by the next tick, WITHOUT reviving the team again', async () => {
    createDraft.mockRejectedValueOnce(new Error('pool build failed'))
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toMatchObject({ outcome: 'failed' })
    expect(readReentryRun(state.settings)).toMatchObject({ status: 'opened', draftId: null })
    for (const k of Object.keys(calls)) delete calls[k]
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toEqual({ outcome: 'opened', week: 8, draftId: 'D1', rosterIds: ['a'] })
    expect(calls.revive).toBeUndefined()
    expect(readReentryRun(state.settings)).toMatchObject({ draftId: 'D1' })
  })

  it('never opens a second free-agent draft beside another running one', async () => {
    getActiveDraftForLeague.mockResolvedValueOnce({ id: 'X', status: 'in_progress', scenario: 'supplemental' } as never)
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toMatchObject({ outcome: 'failed' })
    expect(createDraft).not.toHaveBeenCalled()
  })

  it('off: nothing read past the settings, nothing written', async () => {
    state.settings = {}
    expect(await runReentryDraftForSeason({ seasonId: 'S1' })).toEqual({ outcome: 'off' })
    expect(Object.keys(calls)).toEqual([])
  })
})
