/**
 * The re-entry draft's server step (lib/guillotine/reentryDraftRun.ts), 2026-12-15:
 *
 *   - MULTI-WEEK PERIODS. The tick opened the draft at "redemption week − 1", a value a multi-week league's
 *     `currentScoringPeriod` never holds, so Redemption was silently recorded as missed. It now opens once the last
 *     period that ends before the redemption week has been recorded.
 *   - PER SEASON. The run record lives in League.settings, which outlives a season: last season's record made the
 *     next season read "done". A record now belongs to a Guilly season, and an earlier season's reads as absent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const { state, calls, rec, tx, createDraft, configReads } = vi.hoisted(() => {
  const state: {
    settings: Record<string, unknown>
    redraftSeason: { id: string; leagueId: string; status: string }
    gSeason: { id: string; status: string; currentScoringPeriod: number; createdAt: Date; redraftSeasonId: string | null } | null
    config: { eliminationStartWeek: number } | null
  } = {
    settings: {},
    redraftSeason: { id: 'S2', leagueId: 'L1', status: 'active' },
    gSeason: null,
    config: { eliminationStartWeek: 1 },
  }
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
        rec('settingsWritten')(a.data.settings)
        state.settings = a.data.settings
      },
    },
    roster: { findMany: async () => [{ faabRemaining: 40, redraftRosterId: 'rr-s1' }], updateMany: async (a: unknown) => rec('rosterFaab')(a) },
    redraftRoster: { findMany: async () => [{ id: 'rr-s1' }], updateMany: async (a: unknown) => rec('revive')(a), count: async () => 3 },
    guillotineRosterState: { updateMany: async (a: unknown) => rec('stateCleared')(a) },
    leagueTeam: { updateMany: async (a: unknown) => rec('teamCleared')(a) },
    guillotineElimination: { findMany: async () => [], deleteMany: async (a: unknown) => rec('elimDeleted')(a) },
    guillotineSeason: { update: async (a: unknown) => rec('seasonActive')(a) },
    guillotineEventLog: { create: async (a: unknown) => rec('event')(a) },
    leagueAuditLog: { create: async (a: unknown) => rec('audit')(a) },
  }
  const createDraft = vi.fn()
  const configReads = vi.fn()
  return { state, calls, rec, tx, createDraft, configReads }
})

vi.mock('@/lib/prisma', () => ({
  prisma: {
    ...tx,
    redraftSeason: { findUnique: async () => state.redraftSeason },
    league: {
      findUnique: async () => ({ settings: state.settings, season: 2027, sport: 'MLB', rosterSize: 13, platform: 'allfantasy', userId: 'owner', name: 'Chop Shop' }),
      update: tx.league.update,
    },
    guillotineSeason: { findFirst: async () => state.gSeason },
    guillotineRosterState: { findMany: async () => [{ rosterId: 'a', choppedInPeriod: 2 }, { rosterId: 'b', choppedInPeriod: 4 }] },
    roster: {
      findMany: async (a: { where: { id?: { in: string[] } } }) => (a.where.id?.in ? [{ id: 'a', platformUserId: 'u-a' }, { id: 'b', platformUserId: 'u-b' }] : []),
    },
    guillotinePeriodScore: { findMany: async () => [{ rosterId: 'a', weekOrPeriod: 2, periodPoints: 100 }, { rosterId: 'b', weekOrPeriod: 4, periodPoints: 70 }] },
    redraftRosterPlayer: { findMany: async () => [] },
    waiverClaim: { findMany: async () => [] },
    redraftWaiverClaim: { findMany: async () => [] },
    guillotineWaiverRelease: { findMany: async () => [] },
    dispersalDraft: { findUnique: async () => null },
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  },
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  getGuillotineConfig: async (...a: unknown[]) => {
    configReads(...a)
    return state.config
  },
}))
vi.mock('@/lib/guillotine/importedLeagueGuard', () => ({ isImportedLeague: async () => false }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: async () => new Map([['a', 'Axes']]) }))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ resolveRedraftRosterIds: async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `rr-${id}`])) }))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async () => undefined }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({
  getResolvedDraftPoolForLeague: async () => ({ entries: ['p1', 'p2'].map((id) => ({ playerId: id, name: id, position: 'SP', team: 'BOS' })) }),
}))
vi.mock('@/lib/waiver-wire', () => ({ getEffectiveLeagueWaiverSettings: async () => ({ normalizedWaiverType: 'faab' }) }))
vi.mock('@/lib/waiver-wire/dropped-player-waivers', () => ({
  loadDroppedPlayerHoldPolicy: async () => ({ hours: 24, byPosition: {} }),
  loadDroppedPlayerHolds: async () => new Map(),
}))
vi.mock('@/lib/guillotine/chopAuctionHold', () => ({ loadChopAuctionHeldPlayerIds: async () => [] }))
vi.mock('@/lib/dispersal-draft/DispersalDraftEngine', () => ({
  DispersalDraftEngine: {
    createDraft: (...a: unknown[]) => createDraft(...a),
    startDraft: async () => undefined,
    getActiveDraftForLeague: async () => null,
  },
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: async () => undefined }))
vi.mock('@/lib/notifications/resolveAppUserIds', () => ({ resolveRecipients: async () => ({ userIds: [] }) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: async () => undefined }))
vi.mock('@/lib/guillotine/nextChopPickStore', () => ({ loadPickemSeasonPoints: async () => new Map<string, number>() }))

import { runReentryDraftForSeason } from '@/lib/guillotine/reentryDraftRun'
import { readReentryRun } from '@/lib/guillotine/reentryDraft'

const redemption = (week: number) => ({ enabled: true, week, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 300 })
// This season began on 2027-03-20; the tick runs in June.
const SEASON_START = new Date('2027-03-20T00:00:00.000Z')
const NOW = new Date('2027-06-01T12:00:00.000Z')
const season = (over: Partial<NonNullable<typeof state.gSeason>> = {}) => ({ id: 'G2', status: 'active', currentScoringPeriod: 4, createdAt: SEASON_START, redraftSeasonId: 'S2', ...over })
const tick = () => runReentryDraftForSeason({ seasonId: 'S2', now: NOW })

beforeEach(() => {
  for (const k of Object.keys(calls)) delete calls[k]
  createDraft.mockReset()
  createDraft.mockResolvedValue({ id: 'D2', status: 'configuring', scenario: 'reentry' })
  configReads.mockReset()
  state.redraftSeason = { id: 'S2', leagueId: 'L1', status: 'active' }
  state.config = { eliminationStartWeek: 1 }
  state.gSeason = season()
  state.settings = { guillotineRedemption: redemption(6), guillotine_period_weeks: 2 }
})

describe('multi-week periods', () => {
  it('🛑 two-week periods ending on 2, 4, 6 with Redemption in week 6: the draft opens once week 4 is recorded', async () => {
    state.gSeason = season({ currentScoringPeriod: 4 })
    expect(await tick()).toEqual({ outcome: 'opened', week: 6, draftId: 'D2', rosterIds: ['a'] })
    expect(calls.revive).toHaveLength(1)
    expect(readReentryRun(state.settings)).toMatchObject({ week: 6, status: 'opened', draftId: 'D2', rosterIds: ['a'] })
  })

  it('it waits while only week 2 is recorded, and writes nothing', async () => {
    state.gSeason = season({ currentScoringPeriod: 2 })
    expect(await tick()).toEqual({ outcome: 'wait' })
    expect(calls.settingsWritten).toBeUndefined()
    expect(createDraft).not.toHaveBeenCalled()
  })

  it('missed only when week 6 itself has been recorded without the draft having opened', async () => {
    state.gSeason = season({ currentScoringPeriod: 6 })
    expect(await tick()).toEqual({ outcome: 'missed', week: 6 })
    expect(readReentryRun(state.settings)).toMatchObject({ week: 6, status: 'missed' })
    expect(calls.revive).toBeUndefined()
  })

  it('the periods are counted from the league’s first chop week', async () => {
    // First chop week 2: periods end on 3, 5, 7. Week 6 is in the period ending 7, so it opens after week 5.
    state.config = { eliminationStartWeek: 2 }
    state.gSeason = season({ currentScoringPeriod: 3 })
    expect(await tick()).toEqual({ outcome: 'wait' })
    state.gSeason = season({ currentScoringPeriod: 5 })
    expect(await tick()).toMatchObject({ outcome: 'opened', week: 6 })
  })

  it('a multi-week league with no first chop week on file fails loudly instead of guessing, and records nothing', async () => {
    state.config = null
    const out = await tick()
    expect(out).toMatchObject({ outcome: 'failed', week: 6 })
    expect(calls.settingsWritten).toBeUndefined()
  })

  it('a one-week league opens at week − 1 exactly as before, and reads no first chop week to do it', async () => {
    state.settings = { guillotineRedemption: redemption(6) }
    state.gSeason = season({ currentScoringPeriod: 4 })
    expect(await tick()).toEqual({ outcome: 'wait' })
    state.gSeason = season({ currentScoringPeriod: 5 })
    expect(await tick()).toMatchObject({ outcome: 'opened', week: 6 })
    expect(configReads).not.toHaveBeenCalled()
  })
})

describe('the run record belongs to a season', () => {
  const lastSeasonRun = { week: 6, status: 'opened', draftId: 'D1', rosterIds: ['z'], at: '2026-06-02T00:00:00.000Z' }

  it('a record written now carries its Guilly season', async () => {
    await tick()
    expect(readReentryRun(state.settings)).toMatchObject({ week: 6, seasonId: 'G2', at: NOW.toISOString() })
  })

  it('🛑 last season’s record for the same week does not stop this season’s comeback (an old record with no season on it)', async () => {
    state.settings = { ...state.settings, guillotineReentryRun: lastSeasonRun }
    expect(await tick()).toEqual({ outcome: 'opened', week: 6, draftId: 'D2', rosterIds: ['a'] })
    // This season's record replaces it, with this season's draft.
    expect(readReentryRun(state.settings)).toMatchObject({ week: 6, seasonId: 'G2', draftId: 'D2', rosterIds: ['a'] })
  })

  it('🛑 the same for a record that names last season', async () => {
    state.settings = { ...state.settings, guillotineReentryRun: { ...lastSeasonRun, seasonId: 'G1' } }
    expect(await tick()).toMatchObject({ outcome: 'opened', week: 6, draftId: 'D2' })
    expect(readReentryRun(state.settings)).toMatchObject({ seasonId: 'G2', draftId: 'D2' })
  })

  it('this season’s record still means done: the comeback runs once (a record that names this season)', async () => {
    state.settings = { ...state.settings, guillotineReentryRun: { ...lastSeasonRun, seasonId: 'G2', at: '2027-05-01T00:00:00.000Z' } }
    expect(await tick()).toEqual({ outcome: 'done' })
    expect(calls.revive).toBeUndefined()
    expect(createDraft).not.toHaveBeenCalled()
  })

  it('this season’s record still means done when it was written before records carried a season', async () => {
    // Dated after this season began: it is this season's.
    state.settings = { ...state.settings, guillotineReentryRun: { ...lastSeasonRun, at: '2027-05-01T00:00:00.000Z' } }
    expect(await tick()).toEqual({ outcome: 'done' })
    expect(calls.revive).toBeUndefined()
    // And a record whose date cannot be read keeps its old meaning, so nothing ever runs twice on a damaged record.
    state.settings = { ...state.settings, guillotineReentryRun: { ...lastSeasonRun, at: 'not a date' } }
    expect(await tick()).toEqual({ outcome: 'done' })
    expect(calls.revive).toBeUndefined()
  })

  it('a draft that failed to open is retried on THIS season’s record only', async () => {
    createDraft.mockRejectedValueOnce(new Error('pool build failed'))
    expect(await tick()).toMatchObject({ outcome: 'failed' })
    expect(readReentryRun(state.settings)).toMatchObject({ status: 'opened', draftId: null, seasonId: 'G2' })
    for (const k of Object.keys(calls)) delete calls[k]
    expect(await tick()).toEqual({ outcome: 'opened', week: 6, draftId: 'D2', rosterIds: ['a'] })
    expect(calls.revive).toBeUndefined()
    expect(readReentryRun(state.settings)).toMatchObject({ draftId: 'D2', seasonId: 'G2' })
  })

  it('🛑 a renewed league that has not drafted is not judged on last season’s final week', async () => {
    // The newest Guilly season is still last year's (never marked complete), sitting at its final week.
    state.gSeason = season({ id: 'G1', redraftSeasonId: 'S1', currentScoringPeriod: 14, createdAt: new Date('2026-03-20T00:00:00.000Z') })
    expect(await tick()).toEqual({ outcome: 'wait' })
    // Before: recorded as missed, which then read as "done" for the whole new season.
    expect(calls.settingsWritten).toBeUndefined()
    expect(readReentryRun(state.settings)).toBeNull()
  })
})
