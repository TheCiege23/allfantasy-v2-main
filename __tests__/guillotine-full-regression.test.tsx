import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'

import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import { getGuillotineSportConfig } from '@/lib/guillotine/sportConfig'
import { getDraftTypeOptions, getTeamCountOptions } from '@/lib/create-league-v2/rules-engine'
import { DRAFT_TYPES_BY_LEAGUE_FORMAT } from '@/lib/draft-types/draftTypeRegistry'
import { buildWeeklySummary } from '@/lib/guillotine/GuillotineWeeklySummaryService'
import { buildPromptForType } from '@/lib/guillotine/ai/GuillotineAIPrompts'
import { runElimination } from '@/lib/guillotine/GuillotineEliminationEngine'
import { GuillotineHome } from '@/components/guillotine/GuillotineHome'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'

const prismaMock = vi.hoisted(() => ({
  // The week's chops are written in one transaction (an array of upserts); a plain function so clearAllMocks keeps it.
  $transaction: async (ops: unknown) => Promise.all(ops as Array<Promise<unknown>>),
  league: { findUnique: vi.fn() },
  guillotineSeason: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  guillotineElimination: { findFirst: vi.fn(), findMany: vi.fn() },
  guillotinePeriodScore: { findMany: vi.fn() },
  guillotineRosterState: {
    findMany: vi.fn(),
    upsert: vi.fn(),
  },
  roster: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
  leagueTeam: {
    updateMany: vi.fn(),
    // Read by resolveRosterDisplayNames for the chop announcement's names.
    findMany: vi.fn(),
  },
  appUser: {
    findMany: vi.fn(),
  },
  /*
   * The engine reads this delegate for the chop audit. It was absent, so the audit lift crashed
   * here with `Cannot read properties of undefined (reading 'findMany')` -- a synchronous TypeError
   * that the engine's `.catch` could not convert, because the property access happens before any
   * promise exists.
   */
  redraftRosterPlayer: { updateMany: vi.fn() },
  redraftRoster: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
}))
const resolveRedraftRosterIdMock = vi.hoisted(() => vi.fn())
const resolveRedraftRosterIdsMock = vi.hoisted(() => vi.fn())

const getGuillotineConfigMock = vi.hoisted(() => vi.fn())
const resolveTiebreakMock = vi.hoisted(() => vi.fn())
const evaluateWeekMock = vi.hoisted(() => vi.fn())
const getDraftSlotByRosterMock = vi.hoisted(() => vi.fn())
const releaseChoppedRostersMock = vi.hoisted(() => vi.fn())
const appendEventMock = vi.hoisted(() => vi.fn())
const postChopToLeagueChatMock = vi.hoisted(() => vi.fn())
const postAutomaticGuillotineRecapMock = vi.hoisted(() => vi.fn())
const standingsMock = vi.hoisted(() => vi.fn())
const dangerMock = vi.hoisted(() => vi.fn())
const eventsMock = vi.hoisted(() => vi.fn())

const applyFaabAfterChopMock = vi.hoisted(() => vi.fn())
const acquireEliminationLockMock = vi.hoisted(() => vi.fn())
const releaseEliminationLockMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/automation/locks', () => ({ acquireAutomationLock: acquireEliminationLockMock, releaseAutomationLock: releaseEliminationLockMock }))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/guillotine/faabAfterChop', () => ({ applyFaabAfterChop: applyFaabAfterChopMock }))
// The top scorer's bonus runs beside it (lib/guillotine/faabBonus.ts); off in these leagues.
vi.mock('@/lib/guillotine/faabBonus', () => ({ applyTopScorerBonus: vi.fn(async () => ({ applied: false, reason: 'off' })) }))
/*
 * The engine resolves across the two roster id spaces through this module. Mocking it keeps this
 * suite testing ELIMINATION rather than re-modelling the reconciler's query sequence -- the
 * reconciler has its own suite. Both exports are stubbed because the engine imports both:
 * `resolveRedraftRosterId` for the elimination write, `resolveRedraftRosterIds` for the audit.
 */
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({
  resolveRedraftRosterId: resolveRedraftRosterIdMock,
  resolveRedraftRosterIds: resolveRedraftRosterIdsMock,
  reconcileRosterRedraftLinks: vi.fn(),
}))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  getGuillotineConfig: getGuillotineConfigMock,
}))
vi.mock('@/lib/guillotine/GuillotineTiebreakResolver', () => ({
  resolveTiebreak: resolveTiebreakMock,
}))
vi.mock('@/lib/guillotine/GuillotineWeekEvaluator', () => ({
  evaluateWeek: evaluateWeekMock,
  getDraftSlotByRoster: getDraftSlotByRosterMock,
  savePeriodScores: vi.fn(),
}))
vi.mock('@/lib/guillotine/GuillotineRosterReleaseEngine', async () => {
  const actual = await vi.importActual<typeof import('@/lib/guillotine/GuillotineRosterReleaseEngine')>('@/lib/guillotine/GuillotineRosterReleaseEngine')
  return {
    ...actual,
    releaseChoppedRosters: releaseChoppedRostersMock,
  }
})
vi.mock('@/lib/guillotine/GuillotineEventLog', () => ({
  appendEvent: appendEventMock,
  getRecentEvents: eventsMock,
}))
vi.mock('@/lib/guillotine/weeklyRecap', () => ({ postAutomaticGuillotineRecap: postAutomaticGuillotineRecapMock }))
const redistributeChoppedFaabMock = vi.hoisted(() => vi.fn())
const markFaabPayoutPendingMock = vi.hoisted(() => vi.fn())
const retryPendingFaabPayoutsMock = vi.hoisted(() => vi.fn(async () => 0))
const createLeagueChatMessageMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/guillotine/faabOnChopApply', () => ({
  redistributeChoppedFaab: redistributeChoppedFaabMock,
  markFaabPayoutPending: markFaabPayoutPendingMock,
  retryPendingFaabPayouts: retryPendingFaabPayoutsMock,
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: createLeagueChatMessageMock }))
vi.mock('@/lib/guillotine/guillotineChat', () => ({
  postChopToLeagueChat: postChopToLeagueChatMock,
}))
const sendChopResultAlertsMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/guillotine/chopAlerts', () => ({ sendChopResultAlerts: sendChopResultAlertsMock }))
vi.mock('@/lib/guillotine/GuillotineStandingsProjectionService', () => ({
  getSurvivalStandings: standingsMock,
}))
vi.mock('@/lib/guillotine/GuillotineDangerEngine', () => ({
  getDangerTiers: dangerMock,
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock('@/components/guillotine/GuillotineChopAnimation', () => ({
  GuillotineChopAnimation: () => <div data-testid="guillotine-chop-animation" />,
}))
vi.mock('@/components/guillotine/GuillotineAIPanel', () => ({
  GuillotineAIPanel: () => <div data-testid="guillotine-ai-panel" />,
}))

describe('Guilly full regression matrix', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.guillotinePeriodScore.findMany.mockResolvedValue([])
    prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing' })
    acquireEliminationLockMock.mockResolvedValue({ ok: true, backend: 'postgres' })
    releaseEliminationLockMock.mockResolvedValue(undefined)
    applyFaabAfterChopMock.mockResolvedValue({ applied: false, reason: 'rule_unchanged' })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue(null)
    prismaMock.guillotineSeason.findUnique.mockResolvedValue({ createdAt: new Date('2026-01-01') })
    prismaMock.guillotineElimination.findFirst.mockResolvedValue(null)
    prismaMock.guillotineElimination.findMany.mockResolvedValue([])
    prismaMock.redraftRosterPlayer.updateMany.mockResolvedValue({ count: 0 })
    prismaMock.guillotineRosterState.findMany.mockResolvedValue([])
    prismaMock.roster.update.mockResolvedValue({ id: 'ok' })
    prismaMock.leagueTeam.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.leagueTeam.findMany.mockResolvedValue([])
    // Default to UNRESOLVED, which is the state of a league whose links have not been reconciled.
    resolveRedraftRosterIdMock.mockResolvedValue(null)
    resolveRedraftRosterIdsMock.mockResolvedValue(new Map<string, string>())
    prismaMock.redraftRoster.findMany.mockResolvedValue([])
    prismaMock.redraftRoster.update.mockResolvedValue({ id: 'ok' })
  })

  it('supports all 7 sports with valid Guilly config and waivers after chop', () => {
    expect(SUPPORTED_SPORTS).toEqual(['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER'])

    for (const sport of SUPPORTED_SPORTS) {
      const profile = getGuillotineSportConfig(sport)
      expect(profile).toBeDefined()
      expect(profile!.regularSeasonWeeks).toBeGreaterThan(0)
      expect(profile!.chopDay).toBeGreaterThanOrEqual(0)
      expect(profile!.chopDay).toBeLessThanOrEqual(6)
      expect(profile!.waiverDay).toBeGreaterThanOrEqual(0)
      expect(profile!.waiverDay).toBeLessThanOrEqual(6)
      // The run follows the chop by 11 to 36 hours (the NFL's are both Thursday in UTC; the rest are a day apart).
      const gap = ((profile!.waiverDay - profile!.chopDay + 7) % 7) * 24 + profile!.waiverHourUtc - profile!.chopHourUtc
      expect(gap, sport).toBeGreaterThanOrEqual(11)
      expect(gap, sport).toBeLessThanOrEqual(36)
    }
  })

  it('supports Guilly draft types for all sports (snake/auction; no linear, owner 2026-12-02)', () => {
    expect(DRAFT_TYPES_BY_LEAGUE_FORMAT.guillotine).toEqual(['snake', 'auction'])

    for (const sport of SUPPORTED_SPORTS) {
      const options = getDraftTypeOptions('guillotine', sport)
      const ids = new Set(options.map((o) => o.id))
      expect(ids.has('snake')).toBe(true)
      expect(ids.has('auction')).toBe(true)
    }
  })

  it('guillotine team count options stay within sport schedule bounds', () => {
    for (const sport of SUPPORTED_SPORTS) {
      const profile = getGuillotineSportConfig(sport)!
      const options = getTeamCountOptions(sport, 'guillotine')
      expect(options[0]).toBe(profile.minTeams)
      expect(options[options.length - 1]).toBe(profile.maxTeams)
      expect(options.length).toBeGreaterThan(0)
    }
  })

  it('does not evaluate or write when another elimination owns the lock', async () => {
    acquireEliminationLockMock.mockResolvedValue({ ok: false, reason: 'Lock held (postgres)' })
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3 })
    expect(result?.choppedRosterIds).toEqual([])
    expect(evaluateWeekMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
    expect(releaseEliminationLockMock).not.toHaveBeenCalled()
  })

  it('does not chop another survivor when an audited period is retried', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18 })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'season-2026' })
    prismaMock.guillotineElimination.findFirst.mockResolvedValue({ id: 'completed-chop' })
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026 })
    expect(result?.choppedRosterIds).toEqual([])
    expect(evaluateWeekMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
    expect(releaseChoppedRostersMock).not.toHaveBeenCalled()
  })

  it('resumes an audited chop release without selecting another survivor', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, rosterReleaseTiming: 'next_waiver_run' })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'gs1' })
    prismaMock.guillotineElimination.findFirst.mockResolvedValue({ id: 'completed-audit' })
    prismaMock.guillotineElimination.findMany.mockResolvedValue([{ eliminatedRosterId: 'rr-low' }])
    prismaMock.roster.findMany.mockResolvedValue([{ id: 'r-low', playerData: { players: ['p-low'] } }])
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026 })
    expect(result?.reason).toBe('period already processed')
    // 🛑 The league's own timing, not a hardcoded 'immediate'.
    expect(releaseChoppedRostersMock).toHaveBeenCalledWith({ leagueId: 'league-1', rosterIds: ['r-low'], releaseTiming: 'next_waiver_run' })
    expect(prismaMock.redraftRosterPlayer.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { rosterId: { in: ['rr-low'] }, droppedAt: null } }))
    expect(evaluateWeekMock).not.toHaveBeenCalled()
    expect(resolveTiebreakMock).not.toHaveBeenCalled()
    // A chop whose FAAB step failed finishes it on the retry (the step itself is once-per-week).
    expect(applyFaabAfterChopMock).toHaveBeenCalledWith({ leagueId: 'league-1', seasonKey: 'gs1', weekOrPeriod: 3 })
  })

  it('a failing FAAB step never fails a recorded chop', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18 })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'gs1' })
    prismaMock.guillotineElimination.findFirst.mockResolvedValue({ id: 'completed-audit' })
    prismaMock.roster.findMany.mockResolvedValue([])
    applyFaabAfterChopMock.mockRejectedValueOnce(new Error('db down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026 })).resolves.toMatchObject({ reason: 'period already processed' })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('does not chop another survivor after state was written but audit failed', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18 })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'season-2026' })
    prismaMock.guillotineRosterState.findMany.mockResolvedValue([{ rosterId: 'already-chopped' }])
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026 })
    expect(result?.reason).toContain('audit recovery required')
    expect(evaluateWeekMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
    expect(releaseEliminationLockMock).toHaveBeenCalled()
  })

  it('🛑 a recovered chop keeps the original chop time and reason', async () => {
    const choppedAt = new Date('2026-10-05T12:00:00Z')
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, tiebreakerOrder: ['season_points'], rosterReleaseTiming: 'immediate' })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'gs1' })
    // The chop was written, the audit was not: the recovery branch.
    prismaMock.guillotineRosterState.findMany.mockResolvedValue([{ rosterId: 'a', choppedAt, choppedReason: 'lowest score' }])
    const saved = ['a', 'b', 'c', 'd'].map((rosterId, index) => ({ rosterId, periodPoints: 10 + index, seasonPointsCumul: 10 + index }))
    prismaMock.guillotinePeriodScore.findMany.mockResolvedValue(saved)
    evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: ['b', 'c', 'd'], scores: saved.slice(1) })
    getDraftSlotByRosterMock.mockResolvedValue(new Map())
    prismaMock.roster.findMany.mockResolvedValue([])
    await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026, skipChat: true }).catch(() => null)
    expect(resolveTiebreakMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).toHaveBeenCalledTimes(1)
    const call = prismaMock.guillotineRosterState.upsert.mock.calls[0]![0]
    expect(call.update).toMatchObject({ choppedAt, choppedInPeriod: 3, choppedReason: 'lowest score' })
  })

  it('protects a completed legacy period without a season shell', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18 })
    prismaMock.guillotineRosterState.findMany.mockResolvedValue([{ rosterId: 'already-chopped' }])
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3 })
    expect(result?.choppedRosterIds).toEqual([])
    expect(evaluateWeekMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
  })

  it('refuses automatic recovery without a season audit shell', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, tiebreakerOrder: ['season_points'], rosterReleaseTiming: 'immediate' })
    prismaMock.guillotineSeason.findFirst.mockResolvedValue(null)
    // Recovery without a season audit shell must remain refused.
    prismaMock.guillotineRosterState.findMany.mockResolvedValue([{ rosterId: 'a' }])
    prismaMock.guillotinePeriodScore.findMany.mockResolvedValue(['a','b','c','d'].map((rosterId,index) => ({ rosterId, periodPoints: 10 + index, seasonPointsCumul: 10 + index })))
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 1 })
    expect(result?.reason).toContain('audit recovery required')
    expect(resolveTiebreakMock).not.toHaveBeenCalled()
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
  })

  it('refuses a chop when an active roster has no score', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1 })
    evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: ['a','b'], scores: [{ rosterId: 'a', periodPoints: 10 }] })
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 1 })
    expect(result?.reason).toBe('period scoring is incomplete')
    expect(resolveTiebreakMock).not.toHaveBeenCalled()
  })

  it('never chops the last surviving team', async () => {
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18 })
    evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: ['champion'], scores: [{ rosterId: 'champion', periodPoints: 100 }] })
    const result = await runElimination({ leagueId: 'league-1', weekOrPeriod: 4 })
    expect(result?.choppedRosterIds).toEqual([])
    expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
  })

  it.each([4, 2])('passes the whole field to the resolver and preserves a survivor with %i active teams', async (teamCount) => {
    const scores = Array.from({ length: teamCount }, (_, i) => ({ rosterId: `r-${i}`, periodPoints: 10 * (i + 1), seasonPointsCumul: 100 }))
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 2, tiebreakerOrder: ['season_points'] })
    evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: scores.map(row => row.rosterId), scores })
    getDraftSlotByRosterMock.mockResolvedValue(new Map())
    resolveTiebreakMock.mockReturnValue({ choppedRosterIds: [], stepUsed: null, reason: 'resolver boundary' })
    await runElimination({ leagueId: 'league-1', weekOrPeriod: 2, skipChat: true })
    expect(resolveTiebreakMock).toHaveBeenCalledWith(expect.objectContaining({ candidates: scores, teamsPerChop: Math.min(2, teamCount - 1) }))
  })
  it('caps a double chop at four survivors for a Final Four endgame', async () => {
    prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'final_four' })
    getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 2, tiebreakerOrder: ['season_points'] })
    const scores = ['a','b','c','d','e'].map((rosterId,index) => ({ rosterId, periodPoints: index + 10, seasonPointsCumul: index + 10 }))
    evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: scores.map(row => row.rosterId), scores })
    getDraftSlotByRosterMock.mockResolvedValue(new Map())
    resolveTiebreakMock.mockReturnValue({ choppedRosterIds: [], stepUsed: null, reason: 'resolver boundary' })
    await runElimination({ leagueId: 'league-1', weekOrPeriod: 2 })
    expect(resolveTiebreakMock).toHaveBeenCalledWith(expect.objectContaining({ teamsPerChop: 1 }))
  })

  describe('chop rules (lib/guillotine/chopSchedule.ts, AF Commissioner)', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((rosterId, index) => ({ rosterId, periodPoints: index + 10, seasonPointsCumul: index + 10 }))
    const withRules = (advanced: Record<string, unknown>) =>
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotine_advanced: advanced } })
    beforeEach(() => {
      getGuillotineConfigMock.mockResolvedValue({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, tiebreakerOrder: ['season_points'] })
      evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: five.map((r) => r.rosterId), scores: five })
      getDraftSlotByRosterMock.mockResolvedValue(new Map())
      resolveTiebreakMock.mockReturnValue({ choppedRosterIds: [], stepUsed: null, reason: 'resolver boundary' })
    })

    it('a schedule step changes how many go from that week on', async () => {
      withRules({ steps: [{ fromWeek: 10, chops: 2 }], overrides: {}, immunity: 'off' })
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 9, skipChat: true })
      expect(resolveTiebreakMock).toHaveBeenLastCalledWith(expect.objectContaining({ teamsPerChop: 1 }))
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 10, skipChat: true })
      expect(resolveTiebreakMock).toHaveBeenLastCalledWith(expect.objectContaining({ teamsPerChop: 2 }))
    })

    it('a no-chop week chops nobody and says so', async () => {
      withRules({ steps: [], overrides: { 6: 0 }, immunity: 'off' })
      const out = await runElimination({ leagueId: 'league-1', weekOrPeriod: 6, skipChat: true })
      expect(out).toMatchObject({ choppedRosterIds: [], reason: 'no chop scheduled' })
      expect(resolveTiebreakMock).not.toHaveBeenCalled()
      expect(prismaMock.guillotineRosterState.upsert).not.toHaveBeenCalled()
      // "After each chop": a week with no chop changes nobody's FAAB.
      expect(applyFaabAfterChopMock).not.toHaveBeenCalled()
    })

    it('a no-chop week moves the season past it, so the weekly driver goes on to the next week', async () => {
      withRules({ steps: [], overrides: { 6: 0 }, immunity: 'off' })
      prismaMock.guillotineSeason.findFirst.mockResolvedValue({ id: 'gs1' })
      prismaMock.guillotineSeason.findUnique.mockResolvedValue({ createdAt: new Date('2026-01-01'), currentScoringPeriod: 5 })
      prismaMock.guillotineSeason.update.mockResolvedValue({})
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 6, season: 2026, skipChat: true })
      expect(prismaMock.guillotineSeason.update).toHaveBeenCalledWith({ where: { id: 'gs1' }, data: { currentScoringPeriod: 6 } })
    })

    it('immunity takes last week’s top scorer out of the chop', async () => {
      withRules({ steps: [], overrides: {}, immunity: 'top_scorer' })
      // 'a' is lowest this week but topped last week.
      prismaMock.guillotinePeriodScore.findMany.mockResolvedValue([{ rosterId: 'a', periodPoints: 150 }, { rosterId: 'b', periodPoints: 90 }])
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, skipChat: true })
      const candidates = resolveTiebreakMock.mock.calls.at(-1)![0].candidates as Array<{ rosterId: string }>
      expect(candidates.map((c) => c.rosterId)).toEqual(['b', 'c', 'd', 'e'])
      expect(prismaMock.guillotinePeriodScore.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ weekOrPeriod: 2 }) }))
    })

    it('immunity is skipped when it would leave too few teams to chop', async () => {
      withRules({ steps: [], overrides: { 3: 2 }, immunity: 'top_scorer' })
      const two = five.slice(0, 2)
      evaluateWeekMock.mockResolvedValue({ pastCutoff: true, activeRosterIds: ['a', 'b', 'x'], scores: [...two, { rosterId: 'x', periodPoints: 99, seasonPointsCumul: 99 }] })
      // 'a' and 'b' tied for last week's top score: protecting both would leave one team for two chops.
      prismaMock.guillotinePeriodScore.findMany.mockResolvedValue([{ rosterId: 'a', periodPoints: 150 }, { rosterId: 'b', periodPoints: 150 }])
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, skipChat: true })
      const call = resolveTiebreakMock.mock.calls.at(-1)![0]
      expect(call.teamsPerChop).toBe(2)
      expect((call.candidates as Array<{ rosterId: string }>).map((c) => c.rosterId)).toEqual(['a', 'b', 'x'])
    })
  })

  it('eliminates lowest score, marks roster eliminated, releases players to waivers, and emits events', async () => {
    getGuillotineConfigMock.mockResolvedValue({
      eliminationStartWeek: 1,
      eliminationEndWeek: 18,
      teamsPerChop: 1,
      tiebreakerOrder: ['bench_points'],
      rosterReleaseTiming: 'next_waiver_run',
    })
    evaluateWeekMock.mockResolvedValue({
      pastCutoff: true,
      activeRosterIds: ['r-low', 'r-mid'],
      scores: [
        { rosterId: 'r-low', periodPoints: 77 },
        { rosterId: 'r-mid', periodPoints: 100 },
      ],
    })
    getDraftSlotByRosterMock.mockResolvedValue(new Map([['r-low', 2], ['r-mid', 1]]))
    resolveTiebreakMock.mockReturnValue({
      choppedRosterIds: ['r-low'],
      stepUsed: 'bench_points',
      reason: 'lowest score',
    })
    prismaMock.roster.findMany.mockResolvedValue([{ id: 'r-low', platformUserId: 'u1' }])
    prismaMock.appUser.findMany.mockResolvedValue([{ id: 'u1', displayName: 'Lowest Team', email: 'u1@test.com' }])
    resolveRedraftRosterIdMock.mockResolvedValue('rr-low')
    resolveRedraftRosterIdsMock.mockResolvedValue(new Map([['r-low', 'rr-low']]))
    prismaMock.redraftRoster.findMany.mockResolvedValue([
      { id: 'rr-low', teamName: 'Lowest Team', ownerName: 'u1', ownerId: 'u1' },
    ])

    const out = await runElimination({
      leagueId: 'league-1',
      weekOrPeriod: 3,
      systemUserId: 'system',
    })

    expect(out?.choppedRosterIds).toEqual(['r-low'])
    expect(prismaMock.guillotineRosterState.upsert).toHaveBeenCalledTimes(1)
    /*
     * THIS ASSERTION USED TO NAME `prisma.roster.update`, AND HAD BEEN FAILING SINCE b05de0bf0.
     * `Roster` HAS NO `isEliminated` COLUMN -- the old call only compiled behind a cast, and was
     * removed. The flag lives on `RedraftRoster`, so the write crosses the two roster id spaces
     * and the RESOLVED id is the thing worth pinning: asserting `r-low` would pass against a
     * version that never translated at all, which is the bug the link column exists to prevent.
     */
    expect(prismaMock.redraftRoster.update).toHaveBeenCalledWith({
      where: { id: 'rr-low' },
      data: { isEliminated: true },
    })
    // A chopped manager loses the team, not the league: the team is marked eliminated and the
    // claim that `assertLeagueMember` admits them by is left alone.
    expect(prismaMock.leagueTeam.updateMany).toHaveBeenCalledWith({
      where: { leagueId: 'league-1', externalId: 'r-low', eliminatedAt: null },
      data: { eliminatedAt: expect.any(Date), lifecycleState: 'CURRENT' },
    })
    const teamWrite = prismaMock.leagueTeam.updateMany.mock.calls[0][0].data
    expect(teamWrite).not.toHaveProperty('claimedByUserId')
    expect(teamWrite).not.toHaveProperty('isOrphan')
    expect(releaseChoppedRostersMock).toHaveBeenCalledWith({
      leagueId: 'league-1',
      rosterIds: ['r-low'],
      releaseTiming: 'next_waiver_run',
    })
    expect(appendEventMock).toHaveBeenCalledWith('league-1', 'chop', expect.any(Object))
    expect(appendEventMock).toHaveBeenCalledWith('league-1', 'chop_animation_trigger', expect.any(Object))
    // FAAB after a chop runs once the chop and release are recorded, keyed on this week.
    expect(applyFaabAfterChopMock).toHaveBeenCalledWith({ leagueId: 'league-1', seasonKey: 'season:unknown', weekOrPeriod: 3 })
    expect(applyFaabAfterChopMock.mock.invocationCallOrder[0]).toBeGreaterThan(releaseChoppedRostersMock.mock.invocationCallOrder[0])
    expect(postChopToLeagueChatMock).toHaveBeenCalledTimes(1)
    // The announcement is read by the whole league: a name, never the fixture's email.
    expect(postChopToLeagueChatMock.mock.calls[0][0].displayNames).toEqual({ 'r-low': 'Lowest Team' })
    expect(JSON.stringify(postChopToLeagueChatMock.mock.calls[0][0])).not.toContain('@test.com')
    // Chop alerts (lib/guillotine/chopAlerts.ts): everyone scored this week, and the same names.
    expect(sendChopResultAlertsMock).toHaveBeenCalledWith(expect.objectContaining({
      leagueId: 'league-1',
      week: 3,
      choppedRosterIds: ['r-low'],
      aliveRosterIds: ['r-low', 'r-mid'],
      displayNames: { 'r-low': 'Lowest Team' },
      rosterReleaseTiming: 'next_waiver_run',
    }))
    /*
     * Chop night (2026-12-02): the post and every alert name how close it was — 77 against r-mid's 100 — and the
     * post carries the season so a second post for the same chop is a no-op. r-mid has no name on file, so it is
     * never announced as "Unknown manager".
     */
    const line = { margin: 23, survivorName: 'the lowest team left' }
    expect(postChopToLeagueChatMock.mock.calls[0][0]).toMatchObject({ line })
    expect(sendChopResultAlertsMock).toHaveBeenCalledWith(expect.objectContaining({ line }))
  })

  describe("a chopped team's unspent FAAB (lib/guillotine/faabOnChop.ts)", () => {
    function chopLowOfTwo() {
      getGuillotineConfigMock.mockResolvedValue({
        eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, tiebreakerOrder: ['bench_points'], rosterReleaseTiming: 'next_waiver_run',
      })
      evaluateWeekMock.mockResolvedValue({
        pastCutoff: true,
        activeRosterIds: ['r-low', 'r-mid', 'r-top'],
        scores: [
          { rosterId: 'r-low', periodPoints: 77 },
          { rosterId: 'r-mid', periodPoints: 100 },
          { rosterId: 'r-top', periodPoints: 120 },
        ],
      })
      getDraftSlotByRosterMock.mockResolvedValue(new Map())
      resolveTiebreakMock.mockReturnValue({ choppedRosterIds: ['r-low'], stepUsed: null, reason: 'lowest score' })
      prismaMock.roster.findMany.mockResolvedValue([])
      prismaMock.appUser.findMany.mockResolvedValue([])
    }

    it('with "split", hands it to the teams still alive and says so in chat', async () => {
      chopLowOfTwo()
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotineFaabOnChop: 'split' } })
      redistributeChoppedFaabMock.mockResolvedValue({ pool: 60, perTeam: 30, survivors: 2, shares: new Map([['r-mid', 30], ['r-top', 30]]), taken: new Map([['r-low', 60]]) })
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026, systemUserId: 'system' })
      // The rule, the share, the chop's own scores (for the scorer rules) and the chop it belongs to (paid once).
      expect(redistributeChoppedFaabMock).toHaveBeenCalledWith({
        choppedRosterIds: ['r-low'],
        survivorRosterIds: ['r-mid', 'r-top'],
        policy: 'split',
        percent: 100,
        weekPoints: new Map([['r-low', 77], ['r-mid', 100], ['r-top', 120]]),
        record: { leagueId: 'league-1', key: 'season:2026:3', weekOrPeriod: 3 },
      })
      // `taken` is what an undone chop gives back (lib/guillotine/chopUndo.ts).
      expect(appendEventMock).toHaveBeenCalledWith('league-1', 'faab_split', expect.objectContaining({ pool: 60, taken: { 'r-low': 60 } }))
      expect(createLeagueChatMessageMock).toHaveBeenCalledWith('league-1', 'system', expect.stringContaining('$60'), expect.objectContaining({
        idempotencyKey: 'guillotine-faab-split:league-1:2026:w3',
      }))
    })

    it('🛑 the highest-scorer rule passes the rule and the share on, and the chat names who was paid', async () => {
      chopLowOfTwo()
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotineFaabOnChop: 'top_scorer', guillotineFaabOnChopPercent: 50 } })
      // The payout recorded itself (its marker is what makes a share pay once), so the engine writes no second event.
      redistributeChoppedFaabMock.mockResolvedValue({ pool: 30, perTeam: 15, survivors: 2, shares: new Map([['r-top', 30]]), taken: new Map([['r-low', 30]]), applied: 'top_scorer', recorded: true })
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026, systemUserId: 'system' })
      expect(redistributeChoppedFaabMock).toHaveBeenCalledWith(expect.objectContaining({ policy: 'top_scorer', percent: 50 }))
      expect(appendEventMock).not.toHaveBeenCalledWith('league-1', 'faab_split', expect.anything())
      const faabPost = createLeagueChatMessageMock.mock.calls.find((c) => String(c[2]).includes('unspent FAAB'))
      expect(String(faabPost?.[2])).toMatch(/^💰 The chopped team's \$30 of unspent FAAB went to .+, for the week's highest score\.$/)
    })

    it('by default (keep), moves nothing', async () => {
      chopLowOfTwo()
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, systemUserId: 'system' })
      expect(redistributeChoppedFaabMock).not.toHaveBeenCalled()
    })

    it('🛑 a "free agents from week N" chop releases with immediate timing, as its alert says', async () => {
      chopLowOfTwo()
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotineFreeAgencyFromWeek: 3 } })
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, skipChat: true })
      expect(releaseChoppedRostersMock).toHaveBeenCalledWith({ leagueId: 'league-1', rosterIds: ['r-low'], releaseTiming: 'immediate' })
    })

    it('a failed split does not fail the chop', async () => {
      chopLowOfTwo()
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotineFaabOnChop: 'split' } })
      redistributeChoppedFaabMock.mockRejectedValue(new Error('db down'))
      const out = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, skipChat: true })
      expect(out?.choppedRosterIds).toEqual(['r-low'])
      expect(releaseChoppedRostersMock).toHaveBeenCalled()
    })

    it('🛑 a failed split is queued, and the queue is retried in the same settle step', async () => {
      chopLowOfTwo()
      prismaMock.league.findUnique.mockResolvedValue({ guillotineEndgame: 'last_team_standing', settings: { guillotineFaabOnChop: 'split' } })
      redistributeChoppedFaabMock.mockRejectedValue(new Error('db down'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, season: 2026, skipChat: true })
      expect(markFaabPayoutPendingMock).toHaveBeenCalledWith('league-1', {
        key: 'season:2026:3',
        weekOrPeriod: 3,
        choppedRosterIds: ['r-low'],
        survivorRosterIds: ['r-mid', 'r-top'],
        policy: 'split',
        percent: 100,
        weekPoints: { 'r-low': 77, 'r-mid': 100, 'r-top': 120 },
      })
      expect(retryPendingFaabPayoutsMock).toHaveBeenCalledWith('league-1')
    })
  })

  it('🛑 a chat post that fails does not fail the chop (the week is already chopped)', async () => {
    getGuillotineConfigMock.mockResolvedValue({
      eliminationStartWeek: 1,
      eliminationEndWeek: 18,
      teamsPerChop: 1,
      tiebreakerOrder: ['bench_points'],
      rosterReleaseTiming: 'next_waiver_run',
    })
    evaluateWeekMock.mockResolvedValue({
      pastCutoff: true,
      activeRosterIds: ['r-low', 'r-mid'],
      scores: [
        { rosterId: 'r-low', periodPoints: 77 },
        { rosterId: 'r-mid', periodPoints: 100 },
      ],
    })
    getDraftSlotByRosterMock.mockResolvedValue(new Map([['r-low', 2], ['r-mid', 1]]))
    resolveTiebreakMock.mockReturnValue({ choppedRosterIds: ['r-low'], stepUsed: 'bench_points', reason: 'lowest score' })
    prismaMock.roster.findMany.mockResolvedValue([{ id: 'r-low', platformUserId: 'u1' }])
    prismaMock.appUser.findMany.mockResolvedValue([{ id: 'u1', displayName: 'Lowest Team', email: 'u1@test.com' }])
    resolveRedraftRosterIdMock.mockResolvedValue('rr-low')
    resolveRedraftRosterIdsMock.mockResolvedValue(new Map([['r-low', 'rr-low']]))
    prismaMock.redraftRoster.findMany.mockResolvedValue([{ id: 'rr-low', teamName: 'Lowest Team', ownerName: 'u1', ownerId: 'u1' }])
    postChopToLeagueChatMock.mockRejectedValueOnce(new Error('chat down'))
    postAutomaticGuillotineRecapMock.mockRejectedValueOnce(new Error('recap down'))
    sendChopResultAlertsMock.mockRejectedValueOnce(new Error('alerts down'))

    const out = await runElimination({ leagueId: 'league-1', weekOrPeriod: 3, systemUserId: 'owner' })

    expect(out?.choppedRosterIds).toEqual(['r-low'])
    // Alerts are sent even though chat failed, and their own failure does not undo the chop either.
    expect(sendChopResultAlertsMock).toHaveBeenCalledTimes(1)
    expect(postChopToLeagueChatMock).toHaveBeenCalledTimes(1)
    // The weekly recap follows the announcement, from this week's scores, and a failure in either
    // never undoes the chop (lib/guillotine/weeklyRecap.ts).
    expect(postAutomaticGuillotineRecapMock).toHaveBeenCalledWith({
      leagueId: 'league-1',
      week: 3,
      season: undefined,
      scores: [
        { rosterId: 'r-low', periodPoints: 77 },
        { rosterId: 'r-mid', periodPoints: 100 },
      ],
      choppedRosterIds: ['r-low'],
      authorUserId: 'owner',
    })
    expect(appendEventMock).toHaveBeenCalledWith('league-1', 'chop_animation_trigger', expect.any(Object))
  })

  it('chops a league whose roster links are unreconciled, and issues no empty query', async () => {
    /*
     * The degraded path, which is every league until the backfill runs. Nothing resolves, so
     * nothing can be marked -- but the chop itself must still complete, and the audit must not
     * issue `id: { in: [] }`, a round-trip that cannot return a row.
     *
     * THE EMPTY QUERY WAS NOT MERELY WASTEFUL, IT CRASHED. `prisma.redraftRoster.findMany` reads
     * a property off `prisma.redraftRoster` BEFORE any promise exists, so an absent delegate
     * throws synchronously and the engine's `.catch` never sees it -- a `.catch` converts a
     * rejected promise, not a TypeError. That is what took this suite red on main after the
     * audit lift.
     */
    getGuillotineConfigMock.mockResolvedValue({
      leagueId: 'league-1',
      isActive: true,
      currentWeek: 3,
    })
    evaluateWeekMock.mockResolvedValue({
      pastCutoff: true,
      activeRosterIds: ['r-low', 'r-mid'],
      scores: [
        { rosterId: 'r-low', periodPoints: 77 },
        { rosterId: 'r-mid', periodPoints: 100 },
      ],
    })
    getDraftSlotByRosterMock.mockResolvedValue(new Map([['r-low', 2], ['r-mid', 1]]))
    resolveTiebreakMock.mockReturnValue({
      choppedRosterIds: ['r-low'],
      stepUsed: 'bench_points',
      reason: 'lowest score',
    })
    prismaMock.roster.findMany.mockResolvedValue([{ id: 'r-low', platformUserId: 'u1' }])
    prismaMock.appUser.findMany.mockResolvedValue([{ id: 'u1', displayName: 'Lowest Team', email: 'u1@test.com' }])
    // beforeEach already leaves both resolvers unresolved; restated here because it IS the fixture.
    resolveRedraftRosterIdMock.mockResolvedValue(null)
    resolveRedraftRosterIdsMock.mockResolvedValue(new Map())

    const out = await runElimination({
      leagueId: 'league-1',
      weekOrPeriod: 3,
      systemUserId: 'system',
    })

    expect(out?.choppedRosterIds).toEqual(['r-low'])
    expect(prismaMock.redraftRoster.findMany).not.toHaveBeenCalled()
    expect(prismaMock.redraftRoster.update).not.toHaveBeenCalled()
  })

  it('release engine clears players from chopped rosters for waiver pool', async () => {
    const { releaseChoppedRosters: releaseChoppedRostersActual } =
      await vi.importActual<typeof import('@/lib/guillotine/GuillotineRosterReleaseEngine')>(
        '@/lib/guillotine/GuillotineRosterReleaseEngine'
      )

    prismaMock.roster.findMany.mockResolvedValue([
      { id: 'r1', playerData: { starters: ['p1'], players: ['p1', 'p2'], bench: ['p2'], ir: ['p3'], taxi: ['p4'], devy: ['p5'], lineup_sections: { starters: ['p1'], bench: ['p2'], ir: ['p3'], taxi: ['p4'], devy: ['p5'] }, teamName: 'Survivor' } },
    ])

    await releaseChoppedRostersActual({
      leagueId: 'league-1',
      rosterIds: ['r1'],
      releaseTiming: 'next_waiver_run',
    })

    expect(prismaMock.roster.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { playerData: { starters: [], players: [], bench: [], ir: [], taxi: [], devy: [], lineup_sections: { starters: [], bench: [], ir: [], taxi: [], devy: [] }, teamName: 'Survivor' } },
    })
    expect(appendEventMock).toHaveBeenCalledWith('league-1', 'roster_released', expect.objectContaining({ rosterIds: ['r1'] }))
  })

  it('summary includes bubble/danger and chopped history payload', async () => {
    standingsMock.mockResolvedValue([
      { rosterId: 'r1', displayName: 'Team 1', rank: 1, seasonPointsCumul: 400 },
      { rosterId: 'r2', displayName: 'Team 2', rank: 2, seasonPointsCumul: 350 },
    ])
    dangerMock.mockResolvedValue([
      { rosterId: 'r2', displayName: 'Team 2', tier: 'chop_zone', pointsFromChopZone: 0 },
      { rosterId: 'r3', displayName: 'Team 3', tier: 'danger', pointsFromChopZone: 4 },
    ])
    eventsMock.mockResolvedValue([
      { metadata: { weekOrPeriod: 4, choppedRosterIds: ['r4'] } },
    ])

    const summary = await buildWeeklySummary({ leagueId: 'league-1', weekOrPeriod: 4, includeDanger: true })

    expect(summary).not.toBeNull()
    expect(summary!.recentChopEvents).toHaveLength(1)
    expect(summary!.dangerTiers?.some((d) => d.tier === 'chop_zone')).toBe(true)
    expect(summary!.dangerTiers?.some((d) => d.tier === 'danger')).toBe(true)
  })

  it('the Chop page renders the one list with its zones, the settings link, and the storyline panel', async () => {
    const summary = {
      leagueId: 'league-1',
      weekOrPeriod: 4,
      choppedThisWeek: [{ rosterId: 'r4', displayName: 'Team 4' }],
      survivalStandings: [
        { rosterId: 'r1', displayName: 'Team 1', rank: 1, seasonPointsCumul: 400 },
        { rosterId: 'r2', displayName: 'Team 2', rank: 2, seasonPointsCumul: 350 },
      ],
      dangerTiers: [
        { rosterId: 'r2', displayName: 'Team 2', tier: 'chop_zone', pointsFromChopZone: 0 },
        { rosterId: 'r3', displayName: 'Team 3', tier: 'danger', pointsFromChopZone: 3.2 },
        { rosterId: 'r5', displayName: 'Team 5', tier: 'safe', pointsFromChopZone: 11.1 },
      ],
      recentChopEvents: [{ weekOrPeriod: 4, choppedRosterIds: ['r4'] }],
      assets: { leagueImage: '/guillotine/Guillotine.png', introVideo: '/guillotine/Guillotine.mp4' },
      // The score the engine ranked each team on, as the summary route serves it beside the tiers.
      home: { scores: { r2: 80, r3: 83.2, r5: 91.1 }, chopped: [], lastChop: null, history: { weeks: [], teams: [] } },
      config: {
        eliminationStartWeek: 1,
        eliminationEndWeek: 18,
        teamsPerChop: 1,
        tiebreakerOrder: ['bench_points'],
        dangerMarginPoints: 10,
        rosterReleaseTiming: 'next_waiver_run',
      },
    }

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => summary,
    }))

    render(<GuillotineHome leagueId="league-1" sport="NFL" leagueName="Blade League" />)

    // The survival board is the page's one list (2026-11-25): it carries the engine's tiers, with the
    // chop-zone marker drawn above the chop-zone team and each other zone named once.
    await waitFor(() => {
      expect(screen.getByTestId('guilly-survival-board')).toBeTruthy()
    })
    expect(screen.getByTestId('gsb-chop-line').parentElement?.textContent).toContain('Team 2')
    expect(screen.getByTestId('gsb-zone-danger').parentElement?.textContent).toContain('Team 3')
    expect(screen.getByTestId('gsb-zone-safe').parentElement?.textContent).toContain('Team 5')
    // The hub's second chop line is gone, not kept beside the list.
    expect(screen.queryByTestId('guillotine-chop-line')).toBeNull()

    // No waivers card and no quick-link row: Waivers is the Team tab's screen, and the sidebar has the rest.
    expect(screen.queryByText('Waiver & FAAB')).toBeNull()
    expect(screen.queryByTestId('guillotine-quick-waivers')).toBeNull()
    expect(screen.getByTestId('guillotine-ai-panel')).toBeTruthy()
    expect(screen.getByTestId('guillotine-league-settings')).toBeTruthy()
  })

  it('storyline recap prompt is wired to deterministic guillotine data', () => {
    const ctx = {
      leagueId: 'league-1',
      sport: 'NFL',
      weekOrPeriod: 4,
      survivalStandings: [{ rosterId: 'r1', displayName: 'Team 1', rank: 1, seasonPointsCumul: 400 }],
      dangerTiers: [{ rosterId: 'r2', displayName: 'Team 2', tier: 'danger', pointsFromChopZone: 2.5 }],
      recentChopEvents: [{ weekOrPeriod: 4, choppedRosterIds: ['r4'] }],
      choppedThisWeek: [{ rosterId: 'r4', displayName: 'Team 4' }],
      config: {
        eliminationStartWeek: 1,
        eliminationEndWeek: 18,
        teamsPerChop: 1,
        dangerMarginPoints: 10,
        tiebreakerOrder: ['bench_points'],
      },
    }

    const prompt = buildPromptForType('recap', ctx as any)
    expect(prompt.system).toContain('storyteller')
    expect(prompt.user).toContain('Chopped this week: Team 4')
    expect(prompt.user).toContain('Danger tier: Team 2')
  })

  it('guillotine canonical creation disables playoffs and keeps trade settings configurable', async () => {
    /*
     * ⚠ THIS MOCK IS THE FUNCTION'S READ LIST, AND IT ROTS WHEN THE FUNCTION GROWS. Written 2026-04-20;
     * `createCanonicalLeagueInTransaction` then gained `userProfile`/`appUser` reads (3e3d24013,
     * 0e1849555: commissioner team naming and the finder rank band), `leagueInvite` and
     * `findLeagueListing` (ae4753132) and `scoringSettingsSnapshot` (2c8d81d2c). The missing delegates
     * threw a TypeError before any assertion ran, so this test stood red on main while guarding nothing.
     */
    const tx: any = {
      userProfile: {
        findUnique: vi.fn().mockResolvedValue({ displayName: 'Blade Commissioner', xpLevel: 5, legacyCareerLevel: null }),
      },
      appUser: { findUnique: vi.fn().mockResolvedValue({ username: null, email: 'blade@example.com' }) },
      league: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'league-1' }),
      },
      scoringSettingsSnapshot: { create: vi.fn().mockResolvedValue({}) },
      leagueInvite: { create: vi.fn().mockResolvedValue({ token: 'invite-token' }) },
      findLeagueListing: { upsert: vi.fn().mockResolvedValue({}) },
      guillotineLeagueConfig: { upsert: vi.fn().mockResolvedValue({}) },
      leagueSettings: { create: vi.fn().mockResolvedValue({}) },
      leagueWaiverSettings: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueExtendedSettings: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueDraftProfile: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueHomepageState: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueSportIntegration: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueChatRoom: { create: vi.fn().mockResolvedValue({}) },
      roster: { create: vi.fn().mockResolvedValue({ id: 'roster-1' }) },
      leagueTeam: { create: vi.fn().mockResolvedValue({}) },
      redraftLeagueMember: { create: vi.fn().mockResolvedValue({}) },
      leagueEntrySlot: { createMany: vi.fn().mockResolvedValue({ count: 12 }) },
      draftSession: { create: vi.fn().mockResolvedValue({}) },
    }

    await createCanonicalLeagueInTransaction(
      tx,
      'user-1',
      {
        sport: 'NFL',
        leagueName: 'Blade League',
        draftType: 'auction',
        teamCount: 12,
        scoringPreset: 'ppr',
        tradeReviewMode: 'league_vote',
        timezone: 'America/New_York',
        language: 'en',
        conceptSetup: null,
      } as any,
      {
        leagueFormatId: 'guillotine',
        presetKey: 'test-preset',
        settingsSnapshot: {},
        formatResolution: {
          modifiers: [],
          draftDefaults: { rounds_default: 15, timer_seconds_default: 90 },
          waiverDefaults: { waiver_type: 'faab' },
        },
      } as any,
    )

    const leagueCreateArg = tx.league.create.mock.calls[0][0]
    expect(leagueCreateArg.data.playoffStartWeek).toBeNull()
    expect(leagueCreateArg.data.playoffTeams).toBeNull()
    expect(leagueCreateArg.data.playoffWeeksPerRound).toBeNull()
    expect(leagueCreateArg.data.guillotineMode).toBe(true)

    const extArg = tx.redraftLeagueExtendedSettings.create.mock.calls[0][0]
    expect(extArg.data.commissionerTradeReviewType).toBe('league_vote')

    // The profile reads are consumed, not merely tolerated: with no username, the commissioner's team
    // takes the profile display name (3e3d24013), never the league name.
    expect(tx.userProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-1' } }))
    const teamArg = tx.leagueTeam.create.mock.calls[0][0]
    expect(teamArg.data.ownerName).toBe('Blade Commissioner')
    expect(teamArg.data.teamName).toBe("Blade Commissioner's Team")
  })
})
