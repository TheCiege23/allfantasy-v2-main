/**
 * What a Guilly league that moves here from another platform is given, so AllFantasy can run its season:
 * lib/guillotine/nativeGuillySetup.ts, lib/league/hostSeasonPhase.ts, and the NFL lineup limits a switch is checked
 * against (lib/nfl-roster/NflRosterTemplates.ts). The switch itself runs against Postgres in convert-in-place-db.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'
// The registry loads each sport with a CommonJS require vitest cannot resolve; this is the same registry over ESM imports.
vi.mock('@/lib/roster-engine/RosterEngineRegistry', async () => (await import('../dynasty-sim/rosterRegistryEsm')).buildEsmRosterRegistryModule())
import { ensureGuillyConfigRow, guillotineConfigDefaults, planNativeGuillySetup } from '@/lib/guillotine/nativeGuillySetup'
import { isBestBallGuillotine } from '@/lib/guillotine/guillotineBestBall'
import { guillotineCalendarFit } from '@/lib/guillotine/calendarFit'
import { readAdvanced } from '@/lib/guillotine/chopSchedule'
import { hostSeasonPhase, seasonPlayedOnHost } from '@/lib/league/hostSeasonPhase'
import { planImportedRosterLayout } from '@/lib/league/nativeScaffolding'

/** A Sleeper best ball Guilly league as an import stores one. */
const sleeper = { sport: 'NFL', leagueType: 'guillotine', leagueVariant: null, guillotineMode: false, bestBallMode: true, guillotineEndgame: null, settings: { best_ball: true, playoff_teams: 0 } }

describe('planNativeGuillySetup', () => {
  it('gives a Sleeper best ball Guilly league the columns and settings a league created here has', () => {
    const plan = planNativeGuillySetup(sleeper, 12)!
    expect(plan.columns).toMatchObject({ guillotineMode: true, bestBallMode: false, playoffTeams: 0, playoffStartWeek: null })
    expect(isBestBallGuillotine({ ...sleeper, ...plan.columns, settings: plan.settings })).toBe(true)
    expect(plan.config).toEqual(guillotineConfigDefaults('NFL'))
    expect(plan.config).toMatchObject({ eliminationStartWeek: 1, teamsPerChop: 1 })
  })

  it('keeps best ball when the host said it in one place only', () => {
    for (const league of [{ ...sleeper, bestBallMode: false }, { ...sleeper, settings: {} }]) {
      const plan = planNativeGuillySetup(league, 12)!
      expect(isBestBallGuillotine({ ...league, ...plan.columns, settings: plan.settings })).toBe(true)
    }
    const setLineups = planNativeGuillySetup({ ...sleeper, bestBallMode: false, settings: {} }, 12)!
    expect(isBestBallGuillotine({ ...sleeper, ...setLineups.columns, settings: setLineups.settings })).toBe(false)
  })

  it.each([12, 18, 24, 32])('a %s-team league gets a chop schedule that ends with one team', (teamCount) => {
    const plan = planNativeGuillySetup(sleeper, teamCount)!
    const { config, columns } = plan
    expect(guillotineCalendarFit({
      teamCount, startWeek: config.eliminationStartWeek, endWeek: config.eliminationEndWeek!, baseChops: config.teamsPerChop,
      threshold: columns.guillotineEndgameThreshold, finalPeriods: 0, periodWeeks: 1, advanced: readAdvanced(plan.settings),
    }).fits).toBe(true)
  })

  it('leaves the league type the commissioner confirmed, and rules they already saved, as they were', () => {
    const saved = { ...sleeper, settings: { ...sleeper.settings, conceptRules: { concept: 'guillotine', note: 'x' }, guillotine_advanced: { steps: [], overrides: { 3: 2 } } } }
    const plan = planNativeGuillySetup(saved, 24)!
    expect(plan.settings.conceptRules).toEqual({ concept: 'guillotine', note: 'x' })
    expect(plan.settings.guillotine_advanced).toEqual({ steps: [], overrides: { 3: 2 } })
  })

  it('has nothing to say about any other league type', () => {
    expect(planNativeGuillySetup({ ...sleeper, leagueType: 'redraft' }, 12)).toBeNull()
    expect(planNativeGuillySetup({ ...sleeper, leagueType: 'best_ball' }, 12)).toBeNull()
  })

  it('writes the chop settings row once', async () => {
    const tx = { guillotineLeagueConfig: { findUnique: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'c' }), create: vi.fn() } }
    expect(await ensureGuillyConfigRow(tx as never, 'L', guillotineConfigDefaults('NFL'))).toBe(true)
    expect(await ensureGuillyConfigRow(tx as never, 'L', guillotineConfigDefaults('NFL'))).toBe(false)
    expect(tx.guillotineLeagueConfig.create).toHaveBeenCalledTimes(1)
  })
})

describe('hostSeasonPhase', () => {
  it.each([
    // Every imported league holds the lifecycle default `in_season`, so the host's own status decides.
    [{ status: 'pre_draft', lifecycleState: 'in_season' }, 'not_started'],
    [{ status: 'complete', lifecycleState: 'in_season' }, 'over'],
    [{ status: 'in_season', lifecycleState: 'in_season' }, 'playing'],
    [{ status: 'post_season', lifecycleState: 'in_season' }, 'playing'],
    [{ status: 'drafting', lifecycleState: 'in_season' }, 'playing'],
    [{ status: null, lifecycleState: 'in_season' }, 'playing'],
    [{ status: null, lifecycleState: 'offseason' }, 'unknown'],
  ] as const)('%j is %s', (league, phase) => expect(hostSeasonPhase(league)).toBe(phase))

  it('knows which seasons were played on the old platform', () => {
    const settings = { nativeConversion: { playedOnHostThrough: 2026 } }
    expect([2025, 2026, 2027].map((year) => seasonPlayedOnHost(settings, year))).toEqual([true, true, false])
    expect(seasonPlayedOnHost({}, 2026)).toBe(false)
    expect(seasonPlayedOnHost(null, 2026)).toBe(false)
  })
})

describe('the lineups Sleeper Guilly leagues play', () => {
  const spots = (counts: Record<string, number>) => Object.entries(counts).flatMap(([slot, n]) => Array<string>(n).fill(slot))
  const plan = (counts: Record<string, number>) => planImportedRosterLayout({ sport: 'NFL', platform: 'sleeper', leagueType: 'guillotine', settings: { roster_positions: spots(counts), reserve_slots: 0 }, taxiSlots: 0, irSlots: 0 })
  // Read from production 2026-12-24. The first is the most common one; the next three are best ball leagues.
  it.each<Record<string, number>>([
    { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 5, SUPER_FLEX: 1, BN: 4 },
    { QB: 1, RB: 3, WR: 3, TE: 2, FLEX: 5, SUPER_FLEX: 2, BN: 5 },
    { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 6, SUPER_FLEX: 1, BN: 12 },
    { FLEX: 4, SUPER_FLEX: 1, BN: 5 },
    { FLEX: 12, SUPER_FLEX: 4, BN: 9 },
    { QB: 1, RB: 3, WR: 5, TE: 2, FLEX: 7, SUPER_FLEX: 3, BN: 6 },
  ])('%j can move here', (counts) => {
    expect(plan(counts)).toMatchObject({ kind: 'mapped', slots: { FLEX: counts.FLEX, SUPERFLEX: counts.SUPER_FLEX, BN: counts.BN } })
  })
  it('a lineup past the limits is still refused, with the reason', () => {
    expect(plan({ FLEX: 17, SUPER_FLEX: 3, BN: 1 })).toMatchObject({ kind: 'unreadable', reason: expect.stringContaining('exceeds maximum (12)') })
  })
})
