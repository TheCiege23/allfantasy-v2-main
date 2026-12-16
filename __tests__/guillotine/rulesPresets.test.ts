/**
 * Commissioner presets (lib/guillotine/rulesPresets.ts) and the sport suggestions they lean on
 * (lib/guillotine/doubleChopSuggestions.ts). A preset only fills existing fields, and respects the paid split
 * and the season lock exactly as the save does.
 */
import { describe, expect, it } from 'vitest'
import { applyRulesPreset, type PresetContext } from '@/lib/guillotine/rulesPresets'
import { applyChaosWeek, isCollegeSport, suggestDoubleChopWeeks } from '@/lib/guillotine/doubleChopSuggestions'
import { DEFAULT_ADVANCED, type GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'
import { guillotineSeasonPreview, type CalendarFitInput } from '@/lib/guillotine/calendarFit'
import type { GuillotineRules } from '@/lib/guillotine/guillotineRules'

const RULES: GuillotineRules = {
  teamsPerChop: 1,
  eliminationEndWeek: 18,
  endgame: 'last_team_standing',
  tiebreakerOrder: ['season_points', 'bench_points', 'previous_period', 'draft_slot', 'commissioner', 'random'],
  statCorrectionHours: 48,
  dangerMarginPoints: 10,
  rosterReleaseTiming: 'next_waiver_run',
  aiRecapAuto: true,
  faabOnChop: 'keep',
  faabOnChopPercent: 100,
  bestBall: false,
  periodWeeks: 1,
  chopScoring: 'points',
  byeDay: false,
  chopListOrder: 'chop_top',
  freeAgencyFromWeek: null,
  tradesAllowed: false,
  tradesCloseAtTeamsLeft: null,
}

const calendar = (over: Partial<CalendarFitInput> = {}): CalendarFitInput => ({
  teamCount: 18,
  startWeek: 1,
  endWeek: 18,
  baseChops: 1,
  advanced: DEFAULT_ADVANCED,
  threshold: 1,
  finalPeriods: 0,
  periodWeeks: 1,
  ...over,
})

const ctx = (over: Partial<PresetContext> = {}): PresetContext => ({
  canEditPaid: true,
  savedRules: RULES,
  savedAdvanced: DEFAULT_ADVANCED,
  seasonLocked: false,
  sport: 'NFL',
  calendar: calendar(),
  ...over,
})

describe('NFL: double-chop suggestions in the bye-heavy middle', () => {
  it('suggests spaced weeks inside weeks 6–12, each of which really doubles in the season walk', () => {
    const s = suggestDoubleChopWeeks('NFL', calendar())
    expect(s.reason).toBe('nfl_byes')
    expect(s.weeks).toEqual([7, 9, 11])
    expect(s.text).toMatch(/bye/)
    const adv: GuillotineAdvanced = { ...DEFAULT_ADVANCED, overrides: Object.fromEntries(s.weeks.map((w) => [w, 2])) }
    const preview = guillotineSeasonPreview({ ...calendar(), advanced: adv })
    for (const w of s.weeks) expect(preview.weeks.find((x) => x.week === w)?.chops).toBe(2)
  })

  it('drops a week that would not double: a small league has too few teams left', () => {
    // 10 teams, one a week from week 1: after week 8 two are left, so week 9 can only chop one.
    const s = suggestDoubleChopWeeks('NFL', calendar({ teamCount: 10 }))
    expect(s.weeks).not.toContain(9)
    expect(s.weeks).not.toContain(11)
    expect(s.weeks.every((w) => w >= 6 && w <= 12)).toBe(true)
  })

  it('never suggests a week the commissioner already set', () => {
    const s = suggestDoubleChopWeeks('NFL', calendar({ advanced: { ...DEFAULT_ADVANCED, overrides: { 7: 0 } } }))
    expect(s.weeks).not.toContain(7)
  })

  it('[control] another sport gets the middle of its own season, not the NFL bye weeks', () => {
    const s = suggestDoubleChopWeeks('NBA', calendar({ teamCount: 20, endWeek: 24 }))
    expect(s.reason).toBe('mid_season')
    expect(s.weeks.every((w) => w >= 9 && w <= 16)).toBe(true)
  })

  it('a two-week period league is only offered period-end weeks', () => {
    const s = suggestDoubleChopWeeks('NFL', calendar({ periodWeeks: 2 }))
    expect(s.weeks.length).toBeGreaterThan(0)
    expect(s.weeks.every((w) => w % 2 === 0)).toBe(true)
  })
})

describe('college chaos week', () => {
  it('is offered for NCAAF and NCAAB only', () => {
    expect(isCollegeSport('NCAAF')).toBe(true)
    expect(isCollegeSport('NCAAB')).toBe(true)
    expect(isCollegeSport('NFL')).toBe(false)
  })
  it('pauses or doubles the chosen week as an exact-week override, keeping other special weeks', () => {
    const base = { ...DEFAULT_ADVANCED, overrides: { 3: 2 } }
    expect(applyChaosWeek(base, 12, 'pause').overrides).toEqual({ 3: 2, 12: 0 })
    expect(applyChaosWeek(base, 12, 'double').overrides).toEqual({ 3: 2, 12: 2 })
  })
})

describe('presets', () => {
  it('Classic: one chop a week, last team standing, no special weeks', () => {
    const r = applyRulesPreset(
      'classic',
      { ...RULES, teamsPerChop: 2, endgame: 'final_four' },
      { ...DEFAULT_ADVANCED, overrides: { 5: 2 }, steps: [{ fromWeek: 10, chops: 2 }], immunity: 'top_scorer' },
      ctx(),
    )
    expect(r.rules.teamsPerChop).toBe(1)
    expect(r.rules.endgame).toBe('last_team_standing')
    expect(r.advanced.overrides).toEqual({})
    expect(r.advanced.steps).toEqual([])
    // Not part of the preset: immunity stays.
    expect(r.advanced.immunity).toBe('top_scorer')
    expect(r.edits.map((e) => e.status)).toEqual(['apply', 'apply', 'apply'])
  })

  it('🛑 Classic on a large league is its standard schedule, which finishes and is free', () => {
    const own: GuillotineAdvanced = { ...DEFAULT_ADVANCED, overrides: { 5: 3 }, steps: [{ fromWeek: 1, chops: 3 }] }
    const big = calendar({ teamCount: 22, advanced: own })
    const r = applyRulesPreset('classic', RULES, own, ctx({ canEditPaid: false, savedAdvanced: own, calendar: big }))
    expect(r.advanced.steps).toEqual([{ fromWeek: 1, chops: 2 }, { fromWeek: 4, chops: 1 }])
    expect(guillotineSeasonPreview({ ...big, advanced: r.advanced }).fit.fits).toBe(true)
    expect(r.edits).toEqual([{ label: 'Schedule: the standard one for a league this size', status: 'apply' }])
    // Already on it: nothing to change. And one chop a week from there cannot crown anyone.
    expect(applyRulesPreset('classic', RULES, r.advanced, ctx({ calendar: { ...big, advanced: r.advanced } })).edits).toEqual([])
    expect(guillotineSeasonPreview({ ...big, advanced: DEFAULT_ADVANCED }).fit.fits).toBe(false)
  })

  it('lists only what it changes: a league already on Classic gets no edits', () => {
    expect(applyRulesPreset('classic', RULES, DEFAULT_ADVANCED, ctx()).edits).toEqual([])
  })

  it('Small league: FAAB split and a Final 3, and turns off the conflicting survivors-FAAB rule', () => {
    const r = applyRulesPreset('small_league', RULES, { ...DEFAULT_ADVANCED, faab: { mode: 'add', amount: 50 } }, ctx())
    expect(r.rules.faabOnChop).toBe('split')
    expect(r.rules.endgame).toBe('final_three')
    expect(r.advanced.faab).toEqual({ mode: 'unchanged', amount: 0 })
  })

  it('Small league for a FREE commissioner: the Final 3 applies, the paid FAAB split is shown locked and not applied', () => {
    const r = applyRulesPreset('small_league', RULES, DEFAULT_ADVANCED, ctx({ canEditPaid: false }))
    expect(r.rules.endgame).toBe('final_three')
    expect(r.rules.faabOnChop).toBe('keep')
    expect(r.edits).toEqual([
      expect.objectContaining({ label: expect.stringMatching(/FAAB/), status: 'paid' }),
      expect.objectContaining({ label: 'Endgame: Final three', status: 'apply' }),
    ])
  })

  it('an endgame fixed for the season is listed as fixed and left alone', () => {
    const r = applyRulesPreset('small_league', RULES, DEFAULT_ADVANCED, ctx({ seasonLocked: true }))
    expect(r.rules.endgame).toBe('last_team_standing')
    expect(r.edits.find((e) => e.label.startsWith('Endgame'))?.status).toBe('fixed')
  })

  it('Fast & furious: double chops on the suggested (NFL bye) weeks', () => {
    const r = applyRulesPreset('fast_furious', RULES, DEFAULT_ADVANCED, ctx())
    expect(r.advanced.overrides).toEqual({ 7: 2, 9: 2, 11: 2 })
  })

  it('Fast & furious for a FREE commissioner: the schedule is AF Commissioner, so nothing is applied', () => {
    const r = applyRulesPreset('fast_furious', RULES, DEFAULT_ADVANCED, ctx({ canEditPaid: false }))
    expect(r.advanced).toEqual(DEFAULT_ADVANCED)
    expect(r.edits).toEqual([expect.objectContaining({ status: 'paid' })])
  })

  it('Bench tiebreak: bench points first, the rest in their order', () => {
    const r = applyRulesPreset('bench_tiebreak', RULES, DEFAULT_ADVANCED, ctx())
    expect(r.rules.tiebreakerOrder).toEqual(['bench_points', 'season_points', 'previous_period', 'draft_slot', 'commissioner', 'random'])
  })

  it('Bench tiebreak is free when it lands on the default order (anyone may go back to a default)', () => {
    const r = applyRulesPreset('bench_tiebreak', RULES, DEFAULT_ADVANCED, ctx({ canEditPaid: false }))
    expect(r.edits[0]!.status).toBe('apply')
    // [control] a custom order it would not restore is paid.
    const custom = { ...RULES, tiebreakerOrder: ['random', 'bench_points'] as GuillotineRules['tiebreakerOrder'] }
    const locked = applyRulesPreset('bench_tiebreak', custom, DEFAULT_ADVANCED, ctx({ canEditPaid: false, savedRules: custom }))
    expect(locked.edits[0]!.status).toBe('paid')
    expect(locked.rules.tiebreakerOrder).toEqual(['random', 'bench_points'])
  })
})
