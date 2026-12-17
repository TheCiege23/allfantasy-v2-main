/**
 * The Guilly rules save, 2026-12-15:
 *
 *   - MULTI-WEEK PERIODS. A redemption week inside the first chop period has nobody to bring back, so its re-entry
 *     draft could never open. The save refuses it, whether the week or the period length is what changed.
 *   - PER SEASON. "The re-entry draft has already run" and "that week has already been chopped" were read from the
 *     league, so last season's run and last season's final week refused changes in the next season.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const { m, world } = vi.hoisted(() => ({
  m: {
    leagueFindUnique: vi.fn(),
    leagueUpdate: vi.fn(),
    configFindUnique: vi.fn(),
    getGuillotineConfig: vi.fn(),
    upsertGuillotineConfig: vi.fn(),
    hasFirstChopHappened: vi.fn(),
  },
  // The league's season rows. Empty: the season cannot be told, which is every league before 2026-12-15.
  world: { guilly: [] as Array<Record<string, unknown>>, redraft: [] as Array<Record<string, unknown>> },
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/guillotine/weeklyRecap', () => ({ hasGuillotineAiRecapPlan: async () => false }))
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: async () => [],
    league: { findUnique: (...a: unknown[]) => m.leagueFindUnique(...a), update: (...a: unknown[]) => m.leagueUpdate(...a) },
  }
  const time = (v: unknown) => (v as Date).getTime()
  return {
    prisma: {
      ...tx,
      guillotineLeagueConfig: { findUnique: (...a: unknown[]) => m.configFindUnique(...a) },
      roster: { count: async () => 0 },
      leagueWaiverSettings: { updateMany: async () => ({ count: 1 }) },
      guillotineSeason: {
        findFirst: async ({ where }: { where: { id?: { not: string }; createdAt?: { lt: Date } } }) =>
          world.guilly
            .filter((r) => (!where.id || r.id !== where.id.not) && (!where.createdAt || time(r.createdAt) < time(where.createdAt.lt)))
            .sort((a, b) => time(b.createdAt) - time(a.createdAt))[0] ?? null,
      },
      redraftSeason: {
        findFirst: async () => [...world.redraft].sort((a, b) => (b.season as number) - (a.season as number))[0] ?? null,
      },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  }
})
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  DEFAULT_END_WEEK_BY_SPORT: { NBA: 24, NFL: 18, MLB: 26 },
  getGuillotineConfig: (...a: unknown[]) => m.getGuillotineConfig(...a),
  upsertGuillotineConfig: (...a: unknown[]) => m.upsertGuillotineConfig(...a),
}))
vi.mock('@/lib/guillotine/guillotineFirstChopWeek', () => ({ hasFirstChopHappened: (...a: unknown[]) => m.hasFirstChopHappened(...a) }))
vi.mock('@/lib/guillotine/guillotinePaidAccess', () => ({ leagueHasPaidGuillotineRules: async () => false }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({
  FeatureGateService: class {
    evaluateUserFeatureAccess = async () => ({ allowed: false })
  },
}))

import { readGuillotineRules, saveGuillotineRules } from '@/lib/guillotine/guillotineRulesSave'

const CONFIG = {
  leagueId: 'L1', sport: 'MLB', eliminationStartWeek: 1, eliminationEndWeek: 26, teamsPerChop: 1,
  correctionWindow: 'after_stat_corrections', customCutoffDayOfWeek: null, customCutoffTimeUtc: null, statCorrectionHours: 24,
  tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', commissionerOverride: true,
}
const league = (settings: Row = {}) => m.leagueFindUnique.mockResolvedValue({ sport: 'MLB', settings, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null })
const red = (week: number) => ({ enabled: true, week, lookbackWeeks: 2 })
const save = (patch: Row) => saveGuillotineRules('L1', 'u1', patch)
const written = () => m.leagueUpdate.mock.calls.at(-1)?.[0].data.settings as Row | undefined

const at = (iso: string) => new Date(`${iso}T12:00:00.000Z`)
const S1 = { id: 'S1', season: 2026, createdAt: at('2026-02-01') }
const S2 = { id: 'S2', season: 2027, createdAt: at('2027-02-01') }
const G1 = { id: 'G1', season: 2026, redraftSeasonId: 'S1', createdAt: at('2026-03-20'), currentScoringPeriod: 14 }
const G2 = { id: 'G2', season: 2027, redraftSeasonId: 'S2', createdAt: at('2027-03-20'), currentScoringPeriod: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  world.guilly = []
  world.redraft = []
  m.getGuillotineConfig.mockResolvedValue(CONFIG)
  m.configFindUnique.mockResolvedValue({ id: 'cfg1' })
  m.hasFirstChopHappened.mockResolvedValue(false)
  league()
})

describe('a redemption week needs a chop before it, whatever the period length', () => {
  it('🛑 two-week periods from week 1: week 2 is in the first chop period, so it is refused; week 3 is saved', async () => {
    league({ guillotine_period_weeks: 2 })
    const refused = await save({ redemption: red(2) })
    expect(refused).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect(refused.ok === false && refused.error).toBe('The redemption week must be between week 3 and week 26, so at least one chop comes before it. The first chop is at the end of week 2.')
    expect(m.leagueUpdate).not.toHaveBeenCalled()
    expect((await save({ redemption: red(3) })).ok).toBe(true)
    expect(written()?.guillotineRedemption).toMatchObject({ enabled: true, week: 3 })
  })

  it('🛑 the period length sent in the same save is the one the week is checked against', async () => {
    expect(await save({ periodWeeks: 2, redemption: red(2) })).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect(m.leagueUpdate).not.toHaveBeenCalled()
    expect((await save({ periodWeeks: 2, redemption: red(3) })).ok).toBe(true)
    expect(written()).toMatchObject({ guillotine_period_weeks: 2, guillotineRedemption: { week: 3 } })
    // Back to one week with a week that only works then.
    league({ guillotine_period_weeks: 2 })
    expect((await save({ periodWeeks: 1, redemption: red(2) })).ok).toBe(true)
  })

  it('🛑 a longer period is refused while the saved redemption week would fall inside the first chop period', async () => {
    league({ guillotineRedemption: red(2) })
    const refused = await save({ periodWeeks: 2 })
    expect(refused).toMatchObject({ ok: false, status: 400, field: 'periodWeeks' })
    expect(refused.ok === false && refused.error).toBe(
      'Redemption is set for week 2, before the first chop of a 2-week period (the end of week 2). Move Redemption to week 3 or later, or turn it off.',
    )
    expect(m.leagueUpdate).not.toHaveBeenCalled()
    // Week 3 works for two-week periods and not for three.
    league({ guillotineRedemption: red(3) })
    expect((await save({ periodWeeks: 2 })).ok).toBe(true)
    expect(await save({ periodWeeks: 3 })).toMatchObject({ ok: false, status: 400, field: 'periodWeeks' })
  })

  it('a longer period is saved when Redemption is off, or when its week still works', async () => {
    expect((await save({ periodWeeks: 2 })).ok).toBe(true)
    league({ guillotineRedemption: { enabled: false, week: null, lookbackWeeks: 3 } })
    expect((await save({ periodWeeks: 4 })).ok).toBe(true)
    league({ guillotineRedemption: red(5) })
    expect((await save({ periodWeeks: 4 })).ok).toBe(true)
  })

  it('a one-week league saves the same weeks as before: the week after the first chop week is the first one', async () => {
    m.getGuillotineConfig.mockResolvedValue({ ...CONFIG, eliminationStartWeek: 2 })
    const refused = await save({ redemption: red(2) })
    expect(refused).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect(refused.ok === false && refused.error).toBe('The redemption week must be between week 3 and week 26, so at least one chop comes before it.')
    expect((await save({ redemption: red(3) })).ok).toBe(true)
    expect(written()?.guillotineRedemption).toMatchObject({ enabled: true, week: 3 })
  })
})

describe('Redemption is fixed by THIS season’s re-entry draft only', () => {
  const lastSeasonRun = { week: 10, status: 'opened', draftId: 'd1', rosterIds: ['a'], at: '2026-06-02T00:00:00.000Z' }
  const stored = (run: Row) => league({ guillotineRedemption: red(10), guillotineReentryRun: run })

  it('🛑 season two: last season’s run does not fix the rule (an old record with no season on it)', async () => {
    world.guilly = [G1, G2]
    world.redraft = [S1, S2]
    stored(lastSeasonRun)
    expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(false)
    expect((await save({ redemption: { enabled: false } })).ok).toBe(true)
    expect(written()).not.toHaveProperty('guillotineRedemption')
    expect((await save({ redemption: red(12) })).ok).toBe(true)
  })

  it('🛑 the same for a record that names last season', async () => {
    world.guilly = [G1, G2]
    world.redraft = [S1, S2]
    stored({ ...lastSeasonRun, seasonId: 'G1' })
    expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(false)
    expect((await save({ redemption: red(12) })).ok).toBe(true)
  })

  it('this season’s run still fixes it, named or dated', async () => {
    world.guilly = [G1, G2]
    world.redraft = [S1, S2]
    for (const run of [{ ...lastSeasonRun, seasonId: 'G2' }, { ...lastSeasonRun, at: '2027-06-02T00:00:00.000Z' }]) {
      stored(run)
      expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(true)
      expect(await save({ redemption: { enabled: false } })).toMatchObject({ ok: false, status: 409, field: 'redemption' })
    }
    expect(m.leagueUpdate).not.toHaveBeenCalled()
  })

  it('a league in its first season is unchanged: its run fixes the rule', async () => {
    world.guilly = [G1]
    world.redraft = [S1]
    stored(lastSeasonRun)
    expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(true)
    expect(await save({ redemption: { enabled: false } })).toMatchObject({ ok: false, status: 409, field: 'redemption' })
  })

  it('and so is a league whose season cannot be told: the stored run fixes the rule', async () => {
    stored({ ...lastSeasonRun, at: 'x' })
    expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(true)
    expect(await save({ redemption: { enabled: false } })).toMatchObject({ ok: false, status: 409, field: 'redemption' })
  })

  it('🛑 renewed and not drafted: neither last season’s run nor its final week stands in the way', async () => {
    // The newest Guilly season is still last year's, sitting at week 14.
    world.guilly = [G1]
    world.redraft = [S1, S2]
    stored(lastSeasonRun)
    expect((await readGuillotineRules('L1', 'u1'))?.redemptionLocked).toBe(false)
    // Before: "Week 8 has already been chopped."
    expect((await save({ redemption: red(8) })).ok).toBe(true)
    expect(written()?.guillotineRedemption).toMatchObject({ enabled: true, week: 8 })
  })
})

describe('a week this season has already chopped is still refused', () => {
  it('one-week periods: recorded through week 9, so week 9 is refused and week 10 is saved', async () => {
    world.guilly = [G1, { ...G2, currentScoringPeriod: 9 }]
    world.redraft = [S1, S2]
    const refused = await save({ redemption: red(9) })
    expect(refused).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect(refused.ok === false && refused.error).toBe('Week 9 has already been chopped. Choose a later week for Redemption.')
    expect((await save({ redemption: red(10) })).ok).toBe(true)
  })

  it('two-week periods: recorded through week 4, so week 4 is refused and week 5 is saved', async () => {
    world.guilly = [{ ...G1, currentScoringPeriod: 4 }]
    world.redraft = [S1]
    league({ guillotine_period_weeks: 2 })
    expect(await save({ redemption: red(4) })).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect((await save({ redemption: red(5) })).ok).toBe(true)
  })
})
