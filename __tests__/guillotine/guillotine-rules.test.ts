import { beforeEach, describe, expect, it, vi } from 'vitest'

const leagueFindUnique = vi.fn()
const guillotineSeasonFindFirst = vi.fn(async (..._a: unknown[]): Promise<unknown> => null)
const leagueUpdate = vi.fn()
const configFindUnique = vi.fn()
const queryRaw = vi.fn()
const getGuillotineConfig = vi.fn()
const upsertGuillotineConfig = vi.fn()
const hasFirstChopHappened = vi.fn()
const evaluateUserFeatureAccess = vi.fn()
// Teams in the league, for the calendar check (lib/guillotine/calendarFit.ts). 0 skips the check.
const rosterCount = vi.fn(async () => 0)
const waiverUpdateMany = vi.fn(async () => ({ count: 1 }))

vi.mock('server-only', () => ({}))
const recapPlan = vi.fn(async (_userId: string) => false)
vi.mock('@/lib/guillotine/weeklyRecap', () => ({ hasGuillotineAiRecapPlan: (u: string) => recapPlan(u) }))
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    league: { findUnique: (...a: unknown[]) => leagueFindUnique(...a), update: (...a: unknown[]) => leagueUpdate(...a) },
  }
  return {
    prisma: {
      ...tx,
      guillotineLeagueConfig: { findUnique: (...a: unknown[]) => configFindUnique(...a) },
      roster: { count: (...a: unknown[]) => rosterCount(...(a as [])) },
      leagueWaiverSettings: { updateMany: (...a: unknown[]) => waiverUpdateMany(...(a as [])) },
      guillotineSeason: { findFirst: (...a: unknown[]) => guillotineSeasonFindFirst(...a) },
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  }
})
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  DEFAULT_END_WEEK_BY_SPORT: { NBA: 24, NFL: 18 },
  getGuillotineConfig: (...a: unknown[]) => getGuillotineConfig(...a),
  upsertGuillotineConfig: (...a: unknown[]) => upsertGuillotineConfig(...a),
}))
vi.mock('@/lib/guillotine/guillotineFirstChopWeek', () => ({ hasFirstChopHappened: (...a: unknown[]) => hasFirstChopHappened(...a) }))
// The league OWNER's plan decides (lib/guillotine/guillotinePaidAccess.ts, tested on its own); here the same gate answers.
vi.mock('@/lib/guillotine/guillotinePaidAccess', () => ({ leagueHasPaidGuillotineRules: async () => Boolean((await evaluateUserFeatureAccess('owner', 'commissioner_automation'))?.allowed) }))
vi.mock('@/lib/subscription/FeatureGateService', () => ({
  FeatureGateService: class {
    evaluateUserFeatureAccess = (...a: unknown[]) => evaluateUserFeatureAccess(...a)
  },
}))

import { normalizeGuillotineRulesPatch, paidFieldsChanged, GUILLOTINE_PAID_RULE_FIELDS, type GuillotineRules } from '@/lib/guillotine/guillotineRules'
import { readGuillotineRules, saveGuillotineRules } from '@/lib/guillotine/guillotineRulesSave'

const CONFIG = {
  leagueId: 'L1',
  sport: 'NBA',
  eliminationStartWeek: 2,
  eliminationEndWeek: 24,
  teamsPerChop: 1,
  correctionWindow: 'after_stat_corrections',
  customCutoffDayOfWeek: null,
  customCutoffTimeUtc: null,
  statCorrectionHours: 24,
  tiebreakerOrder: ['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  dangerMarginPoints: 10,
  rosterReleaseTiming: 'next_waiver_run',
  commissionerOverride: true,
}

const CURRENT: GuillotineRules = {
  teamsPerChop: 1,
  eliminationEndWeek: 24,
  endgame: 'last_team_standing',
  tiebreakerOrder: CONFIG.tiebreakerOrder as GuillotineRules['tiebreakerOrder'],
  statCorrectionHours: 24,
  dangerMarginPoints: 10,
  rosterReleaseTiming: 'next_waiver_run',
  aiRecapAuto: true,
  faabOnChop: 'keep',
  bestBall: false,
}

describe('normalizeGuillotineRulesPatch', () => {
  const bounds = { startWeek: 2, seasonWeeks: 24 }
  it('accepts a valid partial patch', () => {
    expect(normalizeGuillotineRulesPatch({ endgame: 'final_four', teamsPerChop: '2' }, bounds)).toEqual({
      ok: true,
      value: { endgame: 'final_four', teamsPerChop: 2 },
    })
  })
  it('rejects out-of-range and unknown values with a plain-English message', () => {
    const cases: Array<[unknown, string]> = [
      [{ teamsPerChop: 0 }, 'teamsPerChop'],
      [{ eliminationEndWeek: 1 }, 'eliminationEndWeek'],
      [{ eliminationEndWeek: 25 }, 'eliminationEndWeek'],
      [{ endgame: 'sudden_death' }, 'endgame'],
      [{ tiebreakerOrder: ['bench_points', 'bench_points'] }, 'tiebreakerOrder'],
      [{ tiebreakerOrder: ['coin_flip'] }, 'tiebreakerOrder'],
      [{ statCorrectionHours: 73 }, 'statCorrectionHours'],
      [{ dangerMarginPoints: -1 }, 'dangerMarginPoints'],
      [{ rosterReleaseTiming: 'custom_time' }, 'rosterReleaseTiming'],
    ]
    for (const [raw, field] of cases) {
      const r = normalizeGuillotineRulesPatch(raw, bounds)
      expect(r.ok, JSON.stringify(raw)).toBe(false)
      if (!r.ok) expect(r.error.field).toBe(field)
    }
    expect(normalizeGuillotineRulesPatch({}, bounds).ok).toBe(false)
  })
})

describe('paidFieldsChanged', () => {
  it('ignores free fields, untouched paid fields, and a paid field put back to its default', () => {
    expect(paidFieldsChanged({ endgame: 'final_two', rosterReleaseTiming: 'immediate' }, CURRENT)).toEqual([])
    expect(paidFieldsChanged({ teamsPerChop: 1, dangerMarginPoints: 10 }, CURRENT)).toEqual([])
    expect(paidFieldsChanged({ statCorrectionHours: 48 }, CURRENT)).toEqual([]) // 48 is the default
    expect(paidFieldsChanged({ teamsPerChop: 2, statCorrectionHours: 12 }, CURRENT)).toEqual(['teamsPerChop', 'statCorrectionHours'])
  })
  it('keeps endgame and release timing free', () => {
    expect(GUILLOTINE_PAID_RULE_FIELDS.has('endgame')).toBe(false)
    expect(GUILLOTINE_PAID_RULE_FIELDS.has('rosterReleaseTiming')).toBe(false)
  })
})

describe('best ball lineups (lib/guillotine/guillotineBestBall.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue(CONFIG)
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (over: Record<string, unknown> = {}) => ({ sport: 'NBA', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })

  it('is a yes/no; anything else is refused', () => {
    expect(normalizeGuillotineRulesPatch({ bestBall: true }, { startWeek: 2, seasonWeeks: 24 })).toEqual({ ok: true, value: { bestBall: true } })
    expect(normalizeGuillotineRulesPatch({ bestBall: 'yes' }, { startWeek: 2, seasonWeeks: 24 })).toMatchObject({ ok: false, error: { field: 'bestBall' } })
  })

  it('a free commissioner turns it on before the draft, and it lands in settings.best_ball', async () => {
    leagueFindUnique.mockResolvedValue(league())
    const r = await saveGuillotineRules('L1', 'u1', { bestBall: true })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.best_ball).toBe(true)
    // Not a Best Ball league: the format column is never touched.
    expect(leagueUpdate.mock.calls[0]![0].data).not.toHaveProperty('bestBallMode')
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('reads back as on, and unlocked before the draft', async () => {
    leagueFindUnique.mockResolvedValue(league({ settings: { best_ball: true } }))
    const r = await saveGuillotineRules('L1', 'u1', { rosterReleaseTiming: 'immediate' })
    expect(r).toMatchObject({ ok: true, view: { rules: { bestBall: true }, bestBallLocked: false } })
  })

  it.each(['drafting', 'in_season', 'post_draft'])('once the league is %s it is fixed (409) and nothing is written', async (status) => {
    leagueFindUnique.mockResolvedValue(league({ status }))
    const r = await saveGuillotineRules('L1', 'u1', { bestBall: true })
    expect(r).toMatchObject({ ok: false, status: 409, field: 'bestBall' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  /*
   * Audit 2026-11-06, "League size vs pool": best ball fills every team's seats from what it drafted, so a
   * 35-team NFL league cannot switch it on with a K seat — the NFL has 32 kickers (lib/bestball/poolCapacity.ts).
   */
  const NFL_GUILLY_ROSTER = { roster: { config: { sections: [{ slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 4 } }] } } }
  it('switching it on is refused when the league is too big for the player pool, and nothing is written', async () => {
    leagueFindUnique.mockResolvedValue(league({ sport: 'NFL', leagueSize: 35, settings: NFL_GUILLY_ROSTER }))
    const r = await saveGuillotineRules('L1', 'u1', { bestBall: true })
    expect(r).toMatchObject({ ok: false, status: 400, field: 'bestBall' })
    if (!r.ok) expect(r.error).toContain('only about 32 K players')
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  it('the same switch at 32 teams goes through (tight, not impossible)', async () => {
    leagueFindUnique.mockResolvedValue(league({ sport: 'NFL', leagueSize: 32, settings: NFL_GUILLY_ROSTER }))
    const r = await saveGuillotineRules('L1', 'u1', { bestBall: true })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.best_ball).toBe(true)
  })

  it('a locked league can still save its other rules, sending best ball unchanged', async () => {
    leagueFindUnique.mockResolvedValue(league({ status: 'in_season', settings: { best_ball: true } }))
    const r = await saveGuillotineRules('L1', 'u1', { bestBall: true, rosterReleaseTiming: 'immediate' })
    expect(r).toMatchObject({ ok: true, view: { bestBallLocked: true } })
  })
})

describe('saveGuillotineRules', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue(CONFIG)
    leagueFindUnique.mockResolvedValue({ sport: 'NBA', settings: { conceptSetup: { guillotine: { endgame: 'last_team_standing' } } }, guillotineEndgame: 'last_team_standing' })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })

  it('refuses a paid change without AF Commissioner (402) and writes nothing', async () => {
    const r = await saveGuillotineRules('L1', 'u1', { teamsPerChop: 2 })
    expect(r).toMatchObject({ ok: false, status: 402, fields: ['teamsPerChop'] })
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('lets a free commissioner change the free rules', async () => {
    const r = await saveGuillotineRules('L1', 'u1', { rosterReleaseTiming: 'immediate' })
    expect(r.ok).toBe(true)
    expect(upsertGuillotineConfig).toHaveBeenCalledWith('L1', { rosterReleaseTiming: 'immediate' })
  })

  it('saves paid rules for an AF Commissioner', async () => {
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    const r = await saveGuillotineRules('L1', 'u1', { teamsPerChop: 2, statCorrectionHours: 12 })
    expect(r.ok).toBe(true)
    expect(upsertGuillotineConfig).toHaveBeenCalledWith('L1', { teamsPerChop: 2, statCorrectionHours: 12 })
  })

  it('refuses a calendar that cannot reach a champion, naming why, and saves nothing', async () => {
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    rosterCount.mockResolvedValueOnce(24)
    const r = await saveGuillotineRules('L1', 'u1', { eliminationEndWeek: 14 })
    expect(r).toMatchObject({ ok: false, status: 400, field: 'eliminationEndWeek' })
    expect((r as { error: string }).error).toMatch(/still has [0-9]+ alive after week 14/)
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  const nbaLeague = (over: Record<string, unknown> = {}) => ({ sport: 'NBA', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })
  it('🛑 refuses a Redemption that leaves more teams alive than the season has chops for', async () => {
    // 24 NBA weeks chop 24 of 25 teams. Two coming back are two too many.
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    leagueFindUnique.mockResolvedValue(nbaLeague())
    rosterCount.mockResolvedValue(25 as never)
    const r = await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 8, lookbackWeeks: 3, returningTeams: 2 } })
    expect(r).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect((r as { error: string }).error).toMatch(/2 coming back in week 8/)
    expect(leagueUpdate).not.toHaveBeenCalled()
    // [control] with room for both, the same Redemption saves.
    rosterCount.mockResolvedValue(12 as never)
    expect(await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 8, lookbackWeeks: 3, returningTeams: 2 } })).toMatchObject({ ok: true })
    rosterCount.mockResolvedValue(0 as never)
  })

  it('🛑 "Chimmy recaps are included" asks about the league OWNER, whose plan writes them, not whoever opened the page', async () => {
    recapPlan.mockImplementation(async (id: string) => id === 'owner-1')
    leagueFindUnique.mockResolvedValue(nbaLeague({ userId: 'owner-1' }))
    expect((await readGuillotineRules('L1', 'co-commish'))?.aiRecapAvailable).toBe(true)
    leagueFindUnique.mockResolvedValue(nbaLeague({ userId: 'free-owner' }))
    expect((await readGuillotineRules('L1', 'owner-1'))?.aiRecapAvailable).toBe(false)
    recapPlan.mockImplementation(async () => false)
  })

  it('writes the endgame where resolveGuillotineEndgame reads it first (settings.guillotineEndgame) and keeps the column in step', async () => {
    const r = await saveGuillotineRules('L1', 'u1', { endgame: 'final_three' })
    expect(r.ok).toBe(true)
    const data = leagueUpdate.mock.calls[0]![0].data
    expect(data.settings.guillotineEndgame).toBe('final_three')
    expect(data.settings.conceptSetup).toBeDefined()
    expect(data.guillotineEndgame).toBe('final_three')
    expect(data.guillotineEndgameThreshold).toBe(3)
  })

  it('saves the Chimmy recap switch to League.settings, free to change, and leaves the endgame column alone', async () => {
    const r = await saveGuillotineRules('L1', 'u1', { aiRecapAuto: false })
    expect(r.ok).toBe(true)
    const data = leagueUpdate.mock.calls[0]![0].data
    expect(data.settings.guillotineAiRecapAuto).toBe(false)
    expect(data).not.toHaveProperty('guillotineEndgame')
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('sharing a chopped team\'s FAAB is AF Commissioner: refused (402) for a free commissioner', async () => {
    const r = await saveGuillotineRules('L1', 'u1', { faabOnChop: 'split' })
    expect(r).toMatchObject({ ok: false, status: 402, fields: ['faabOnChop'] })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  it('a free commissioner can still put a league left on "split" back to "keep"', async () => {
    leagueFindUnique.mockResolvedValue({ sport: 'NBA', settings: { guillotineFaabOnChop: 'split' }, guillotineEndgame: 'last_team_standing' })
    const r = await saveGuillotineRules('L1', 'u1', { faabOnChop: 'keep' })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotineFaabOnChop).toBe('keep')
  })

  it('refuses "split" while FAAB after a chop tops up or resets survivors (owner, 2026-11-22), and writes nothing', async () => {
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    leagueFindUnique.mockResolvedValue({
      sport: 'NBA',
      settings: { guillotine_advanced: { steps: [], overrides: {}, immunity: 'off', faab: { mode: 'set', amount: 100 } } },
      guillotineEndgame: 'last_team_standing',
    })
    const r = await saveGuillotineRules('L1', 'u1', { faabOnChop: 'split' })
    expect(r).toMatchObject({ ok: false, status: 409, field: 'faabOnChop' })
    expect('error' in r && r.error).toMatch(/can't both be on/)
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  it('saves the chopped-team FAAB choice to League.settings for an AF Commissioner', async () => {
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    const r = await saveGuillotineRules('L1', 'u1', { faabOnChop: 'split' })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotineFaabOnChop).toBe('split')
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
    expect(normalizeGuillotineRulesPatch({ faabOnChop: 'give_to_commish' }, { startWeek: 2, seasonWeeks: 24 })).toMatchObject({
      ok: false,
      error: { field: 'faabOnChop' },
    })
  })

  it('locks the endgame once the first chop has happened (409)', async () => {
    hasFirstChopHappened.mockResolvedValue(true)
    const r = await saveGuillotineRules('L1', 'u1', { endgame: 'final_two' })
    expect(r).toMatchObject({ ok: false, status: 409, field: 'endgame' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  it('creates the config row from the DERIVED config, not schema defaults, when none exists', async () => {
    configFindUnique.mockResolvedValue(null)
    await saveGuillotineRules('L1', 'u1', { rosterReleaseTiming: 'immediate' })
    expect(upsertGuillotineConfig).toHaveBeenCalledWith('L1', expect.objectContaining({
      eliminationStartWeek: 2,
      statCorrectionHours: 24,
      rosterReleaseTiming: 'immediate',
    }))
  })
})

describe('two-week elimination periods (lib/guillotine/eliminationPeriods.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, sport: 'MLB', eliminationStartWeek: 1, eliminationEndWeek: 26 })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (over: Record<string, unknown> = {}) => ({ sport: 'MLB', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })

  it('an MLB commissioner can switch to two weeks (free), stored in League.settings', async () => {
    leagueFindUnique.mockResolvedValue(league())
    const r = await saveGuillotineRules('L1', 'u1', { periodWeeks: 2 })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_period_weeks).toBe(2)
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('back to one week removes the key, so the league reads exactly as before', async () => {
    leagueFindUnique.mockResolvedValue(league({ settings: { guillotine_period_weeks: 2 } }))
    const r = await saveGuillotineRules('L1', 'u1', { periodWeeks: 1 })
    expect(r.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings).not.toHaveProperty('guillotine_period_weeks')
  })

  it('every sport may switch to two weeks now (owner, 2026-11-25): an NBA league saves it', async () => {
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 24 })
    leagueFindUnique.mockResolvedValue(league({ sport: 'NBA' }))
    expect(await saveGuillotineRules('L1', 'u1', { periodWeeks: 2 })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_period_weeks).toBe(2)
  })

  it('refused after the first chop (409); nothing written', async () => {
    leagueFindUnique.mockResolvedValue(league())
    hasFirstChopHappened.mockResolvedValue(true)
    expect(await saveGuillotineRules('L1', 'u1', { periodWeeks: 2 })).toMatchObject({ ok: false, status: 409, field: 'periodWeeks' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })

  it('refused when the calendar cannot finish on two-week periods (15 teams, 13 periods)', async () => {
    leagueFindUnique.mockResolvedValue(league())
    rosterCount.mockResolvedValueOnce(15)
    const r = await saveGuillotineRules('L1', 'u1', { periodWeeks: 2 })
    expect(r).toMatchObject({ ok: false, status: 400, field: 'periodWeeks' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })
})

describe('roto chops on the rules page (lib/guillotine/rotoChop.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 24 })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (over: Record<string, unknown> = {}) => ({ sport: 'NBA', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })

  it('an NBA commissioner turns roto on (free); back to points removes the key', async () => {
    leagueFindUnique.mockResolvedValue(league())
    expect(await saveGuillotineRules('L1', 'u1', { chopScoring: 'roto' })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_chop_scoring).toBe('roto')
    leagueUpdate.mockClear()
    leagueFindUnique.mockResolvedValue(league({ settings: { guillotine_chop_scoring: 'roto' } }))
    expect(await saveGuillotineRules('L1', 'u1', { chopScoring: 'points' })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings).not.toHaveProperty('guillotine_chop_scoring')
  })

  it('refused for a football league (400) and after the first chop (409); nothing written', async () => {
    leagueFindUnique.mockResolvedValue(league({ sport: 'NFL' }))
    expect(await saveGuillotineRules('L1', 'u1', { chopScoring: 'roto' })).toMatchObject({ ok: false, status: 400, field: 'chopScoring' })
    leagueFindUnique.mockResolvedValue(league())
    hasFirstChopHappened.mockResolvedValue(true)
    expect(await saveGuillotineRules('L1', 'u1', { chopScoring: 'roto' })).toMatchObject({ ok: false, status: 409, field: 'chopScoring' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })
})

describe('the bye day on the rules page (lib/guillotine/byeDay.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 24 })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (over: Record<string, unknown> = {}) => ({ sport: 'NBA', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })

  it('an NBA commissioner turns it on (free) and off; off is stored, not removed', async () => {
    leagueFindUnique.mockResolvedValue(league())
    expect(await saveGuillotineRules('L1', 'u1', { byeDay: true })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_bye_day).toEqual({ enabled: true, fromWeek: 1 })
    leagueUpdate.mockClear()
    leagueFindUnique.mockResolvedValue(league({ settings: { guillotine_bye_day: { enabled: true, fromWeek: 1 } } }))
    expect(await saveGuillotineRules('L1', 'u1', { byeDay: false })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_bye_day).toEqual({ enabled: false, fromWeek: 1 })
  })

  it('refused for a football league (400) and after the first chop (409); nothing written', async () => {
    leagueFindUnique.mockResolvedValue(league({ sport: 'NFL' }))
    expect(await saveGuillotineRules('L1', 'u1', { byeDay: true })).toMatchObject({ ok: false, status: 400, field: 'byeDay' })
    leagueFindUnique.mockResolvedValue(league())
    hasFirstChopHappened.mockResolvedValue(true)
    expect(await saveGuillotineRules('L1', 'u1', { byeDay: true })).toMatchObject({ ok: false, status: 409, field: 'byeDay' })
    expect(leagueUpdate).not.toHaveBeenCalled()
  })
})

describe('redemption on the rules page (lib/guillotine/redemption.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, eliminationStartWeek: 2, eliminationEndWeek: 20 })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (settings: Record<string, unknown> = {}) => ({ sport: 'NBA', settings, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null })

  it('🛑 off by default; a free commissioner turns it on and it lands in League.settings', async () => {
    leagueFindUnique.mockResolvedValue(league())
    const on = await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 10, lookbackWeeks: 2 } })
    expect(on.ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotineRedemption).toEqual({ enabled: true, week: 10, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 })
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('🛑 refused once its re-entry draft has run, and for a week the chop engine has already scored', async () => {
    leagueFindUnique.mockResolvedValue(league({ guillotineRedemption: { enabled: true, week: 10, lookbackWeeks: 2 }, guillotineReentryRun: { week: 10, status: 'opened', draftId: 'd1', rosterIds: ['a'], at: 'x' } }))
    expect(await saveGuillotineRules('L1', 'u1', { redemption: { enabled: false } })).toMatchObject({ ok: false, status: 409, field: 'redemption' })
    leagueFindUnique.mockResolvedValue(league())
    guillotineSeasonFindFirst.mockResolvedValueOnce({ currentScoringPeriod: 9 })
    expect(await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 9, lookbackWeeks: 2 } })).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    guillotineSeasonFindFirst.mockResolvedValueOnce({ currentScoringPeriod: 9 })
    expect((await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 10, lookbackWeeks: 2 } })).ok).toBe(true)
  })

  it('reads back as off for a league that never chose', async () => {
    leagueFindUnique.mockResolvedValue(league())
    const r = await saveGuillotineRules('L1', 'u1', { rosterReleaseTiming: 'immediate' })
    expect(r.ok && r.view.rules.redemption).toEqual({ enabled: false, week: null, lookbackWeeks: 3, returningTeams: 1, pickSeconds: 120 })
  })

  it('off removes the key', async () => {
    leagueFindUnique.mockResolvedValue(league({ guillotineRedemption: { enabled: true, week: 10, lookbackWeeks: 2 } }))
    expect((await saveGuillotineRules('L1', 'u1', { redemption: { enabled: false } })).ok).toBe(true)
    expect(leagueUpdate.mock.calls[0]![0].data.settings).not.toHaveProperty('guillotineRedemption')
  })

  it('refuses a week after the last chop week — including moving the last chop week before a saved comeback', async () => {
    leagueFindUnique.mockResolvedValue(league())
    expect(await saveGuillotineRules('L1', 'u1', { redemption: { enabled: true, week: 22, lookbackWeeks: 2 } })).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    leagueFindUnique.mockResolvedValue(league({ guillotineRedemption: { enabled: true, week: 15, lookbackWeeks: 2 } }))
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: true })
    expect(await saveGuillotineRules('L1', 'u1', { eliminationEndWeek: 12 })).toMatchObject({ ok: false, status: 400, field: 'redemption' })
    expect(leagueUpdate).not.toHaveBeenCalled()
    expect(upsertGuillotineConfig).not.toHaveBeenCalled()
  })

  it('the patch is checked: no week at or before the first chop, lookback from the list', () => {
    const bounds = { startWeek: 2, seasonWeeks: 24 }
    expect(normalizeGuillotineRulesPatch({ redemption: { enabled: true, week: 2, lookbackWeeks: 2 } }, bounds)).toMatchObject({ ok: false, error: { field: 'redemption' } })
    expect(normalizeGuillotineRulesPatch({ redemption: { enabled: true, week: 8, lookbackWeeks: 9 } }, bounds)).toMatchObject({ ok: false, error: { field: 'redemption' } })
    expect(normalizeGuillotineRulesPatch({ redemption: { enabled: true, week: '8', lookbackWeeks: 3 } }, bounds)).toEqual({ ok: true, value: { redemption: { enabled: true, week: 8, lookbackWeeks: 3, returningTeams: 1, pickSeconds: 120 } } })
    expect(normalizeGuillotineRulesPatch({ redemption: 'yes' }, bounds)).toMatchObject({ ok: false, error: { field: 'redemption' } })
    expect(GUILLOTINE_PAID_RULE_FIELDS.has('redemption')).toBe(false)
  })
})

describe('Wipeout on the rules page (lib/guillotine/wipeout.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getGuillotineConfig.mockResolvedValue({ ...CONFIG, sport: 'NBA', eliminationStartWeek: 1, eliminationEndWeek: 24 })
    configFindUnique.mockResolvedValue({ id: 'cfg1' })
    hasFirstChopHappened.mockResolvedValue(false)
    evaluateUserFeatureAccess.mockResolvedValue({ allowed: false })
  })
  const league = (over: Record<string, unknown> = {}) => ({ sport: 'NBA', settings: {}, guillotineEndgame: 'last_team_standing', status: 'pre_draft', lifecycleState: null, ...over })

  it('a commissioner switches it on (free): stored in settings, and waivers move to every day', async () => {
    leagueFindUnique.mockResolvedValue(league())
    expect(await saveGuillotineRules('L1', 'u1', { mode: 'wipeout' })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings.guillotine_mode).toBe('wipeout')
    expect(waiverUpdateMany).toHaveBeenCalledWith({ where: { leagueId: 'L1' }, data: { processingDays: [0, 1, 2, 3, 4, 5, 6] } })
  })

  it('back to the ordinary chop removes the key and leaves the waiver days alone', async () => {
    leagueFindUnique.mockResolvedValue(league({ settings: { guillotine_mode: 'wipeout' } }))
    expect(await saveGuillotineRules('L1', 'u1', { mode: 'chop' })).toMatchObject({ ok: true })
    expect(leagueUpdate.mock.calls[0]![0].data.settings).not.toHaveProperty('guillotine_mode')
    expect(waiverUpdateMany).not.toHaveBeenCalled()
  })

  it('a Wipeout league skips the calendar check: nobody is eliminated, so there is no field to shrink', async () => {
    // 30 teams cannot be chopped down in 24 weekly periods; a wipe never removes a team.
    rosterCount.mockResolvedValue(30 as never)
    leagueFindUnique.mockResolvedValue(league())
    expect(await saveGuillotineRules('L1', 'u1', { mode: 'wipeout' })).toMatchObject({ ok: true })
    rosterCount.mockResolvedValue(0 as never)
  })

  it('fixed once the first period has run (409); nothing written', async () => {
    leagueFindUnique.mockResolvedValue(league())
    hasFirstChopHappened.mockResolvedValue(true)
    expect(await saveGuillotineRules('L1', 'u1', { mode: 'wipeout' })).toMatchObject({ ok: false, status: 409, field: 'mode' })
    expect(leagueUpdate).not.toHaveBeenCalled()
    expect(waiverUpdateMany).not.toHaveBeenCalled()
  })
})
