/**
 * The Guilly bye day (lib/guillotine/byeDay.ts, owner 2026-12-02): in a sport with games most days, the first day of
 * the week after a chop counts for no one, so the chop lands that morning and the chopped players are claimed before
 * the next counting game.
 */
import { describe, expect, it } from 'vitest'
import {
  BYE_DAY_KEY,
  byeDayAwardAt,
  byeDayEnabled,
  byeDayAwardShownAt,
  byeDaySettingFor,
  kickoffsWithoutDay,
  subtractDayLine,
  supportsByeDay,
  weekHasByeDay,
} from '@/lib/guillotine/byeDay'
import { byeDayClaimsCutoff } from '@/lib/guillotine/blindWaiverCutoff'
import { withByeDayAwardRun } from '@/lib/guillotine/byeDayLoad'
import { normalizeGuillotineRulesPatch } from '@/lib/guillotine/guillotineRules'

const on = { [BYE_DAY_KEY]: { enabled: true, fromWeek: 1 } }

describe('which leagues and weeks have a bye day', () => {
  it('sports with games most days; never NFL, college football or soccer', () => {
    for (const s of ['NBA', 'NHL', 'MLB', 'NCAAB']) expect(supportsByeDay(s)).toBe(true)
    for (const s of ['NFL', 'NCAAF', 'SOCCER']) expect(supportsByeDay(s)).toBe(false)
    expect(byeDayEnabled(on, 'NFL')).toBe(false)
  })

  it('[control] a league that never set it has none: every league created before it is unchanged', () => {
    expect(byeDayEnabled({}, 'NBA')).toBe(false)
    expect(byeDayEnabled({ [BYE_DAY_KEY]: { enabled: false, fromWeek: 1 } }, 'NBA')).toBe(false)
  })

  it('🛑 only the week AFTER a chop week; a one-week league from the first chop on', () => {
    const w = (week: number, over: Partial<Parameters<typeof weekHasByeDay>[0]> = {}) =>
      weekHasByeDay({ settings: on, sport: 'NBA', week, startWeek: 3, periodWeeks: 1, endWeek: 20, ...over })
    expect([1, 2, 3].map((x) => w(x))).toEqual([false, false, false]) // no chop before week 3 ends
    expect([4, 5, 21].map((x) => w(x))).toEqual([true, true, true]) // week 20's chop is followed by one too
    expect(w(22)).toBe(false) // past the last chop week
  })

  it('🛑 not after a week set to "no chop": nobody left, so there is nothing to bid on and no reason to lose a day', () => {
    const settings = { ...on, guillotine_advanced: { steps: [], overrides: { 5: 0, 7: 2 }, immunity: 'off' } }
    const w = (week: number, s: Record<string, unknown> = settings) => weekHasByeDay({ settings: s, sport: 'NBA', week, startWeek: 3, periodWeeks: 1, endWeek: 20 })
    expect([5, 6, 7, 8].map((x) => w(x))).toEqual([true, false, true, true])
    // [control] the same weeks with no special weeks.
    expect([5, 6, 7, 8].map((x) => w(x, on))).toEqual([true, true, true, true])
  })

  it('a two-week league: only after the second week of each period', () => {
    const w = (week: number) => weekHasByeDay({ settings: on, sport: 'MLB', week, startWeek: 1, periodWeeks: 2 })
    expect([2, 3, 4, 5].map(w)).toEqual([false, true, false, true])
  })
})

describe('scoring without the bye day', () => {
  it('takes the bye day line out of the weekly line, never below zero', () => {
    expect(subtractDayLine({ pts: 60, reb: 20, ast: 9 }, { pts: 25, reb: 8, ast: 0 })).toEqual({ pts: 35, reb: 12, ast: 9 })
    expect(subtractDayLine({ pts: 10 }, { pts: 12 })).toEqual({ pts: 0 })
    expect(subtractDayLine({ pts: 10 }, null)).toEqual({ pts: 10 })
  })

  it("🛑 a player's lock is his first COUNTING game, so a player claimed after the bye day counts for his new team", () => {
    const t = (iso: string) => new Date(iso)
    const kickoffs = {
      byTeam: new Map([['BOS', t('2026-12-08T00:00:00Z')], ['LAL', t('2026-12-09T03:00:00Z')]]),
      firstKickoff: t('2026-12-08T00:00:00Z'),
      byTeamDay: new Map([
        ['BOS', new Map([['2026-12-07', t('2026-12-08T00:00:00Z')], ['2026-12-09', t('2026-12-10T00:30:00Z')]])],
        ['LAL', new Map([['2026-12-08', t('2026-12-09T03:00:00Z')]])],
      ]),
      warnings: [],
    }
    const k = kickoffsWithoutDay(kickoffs, '2026-12-07')
    expect(k.byTeam.get('BOS')).toEqual(t('2026-12-10T00:30:00Z'))
    expect(k.byTeam.get('LAL')).toEqual(t('2026-12-09T03:00:00Z'))
    expect(k.firstKickoff).toEqual(t('2026-12-09T03:00:00Z'))
  })
})

describe('claims on the chopped team are settled before the next counting game', () => {
  const bye = '2026-12-08' // a Tuesday: NBA weeks run Tuesday to Monday
  it('🛑 held from the chop until the announced award, the morning after the bye day, and not one hour less', () => {
    const choppedAt = new Date('2026-12-08T15:30:00Z')
    expect(byeDayAwardAt(bye).toISOString()).toBe('2026-12-09T12:00:00.000Z')
    expect(byeDayClaimsCutoff({ choppedAt, byeDayKey: bye, now: new Date('2026-12-08T22:00:00Z') })).toEqual(choppedAt)
    // The evening of the bye day in the US: the hold used to lift here, twelve hours before the time the page shows.
    expect(byeDayClaimsCutoff({ choppedAt, byeDayKey: bye, now: new Date('2026-12-09T00:00:00Z') })).toEqual(choppedAt)
    expect(byeDayClaimsCutoff({ choppedAt, byeDayKey: bye, now: new Date('2026-12-09T11:59:59Z') })).toEqual(choppedAt)
    expect(byeDayClaimsCutoff({ choppedAt, byeDayKey: bye, now: byeDayAwardAt(bye) })).toBeNull()
  })

  it("the time shown is the award, or the league's own run when that is later", () => {
    expect(byeDayAwardShownAt(bye, null).toISOString()).toBe('2026-12-09T12:00:00.000Z')
    // The run planned before the chop has passed, or is earlier that morning: the bids still settle at the award.
    expect(byeDayAwardShownAt(bye, new Date('2026-12-08T12:00:00Z')).toISOString()).toBe('2026-12-09T12:00:00.000Z')
    expect(byeDayAwardShownAt(bye, new Date('2026-12-09T10:00:00Z')).toISOString()).toBe('2026-12-09T12:00:00.000Z')
    expect(byeDayAwardShownAt(bye, new Date('2026-12-09T20:00:00Z')).toISOString()).toBe('2026-12-09T20:00:00.000Z')
  })

  it('[control] no bye day: the rule does not apply and the sport window decides, as before', () => {
    expect(byeDayClaimsCutoff({ choppedAt: new Date(), byeDayKey: null, now: new Date() })).toBeUndefined()
  })

  it('adds the award morning to the waiver run days only for a bye-day Guilly league', () => {
    const league = { sport: 'MLB', season: 2027, settings: on, guillotineMode: true }
    const days = withByeDayAwardRun(league, [1, 3, 5], null) as number[]
    // MLB 2027 opens on a Wednesday: weeks run Wed–Tue, the bye day is a Wednesday, the award run Thursday.
    expect(days).toEqual([1, 3, 4, 5])
    expect(withByeDayAwardRun({ ...league, settings: {} }, [1, 3, 5], null)).toEqual([1, 3, 5])
    expect(withByeDayAwardRun({ ...league, guillotineMode: false }, [1, 3, 5], null)).toEqual([1, 3, 5])
  })
})

describe('the commissioner toggle', () => {
  it('saves on or off, nothing else', () => {
    const bounds = { startWeek: 1, seasonWeeks: 24 }
    expect(normalizeGuillotineRulesPatch({ byeDay: true }, bounds)).toEqual({ ok: true, value: { byeDay: true } })
    expect(normalizeGuillotineRulesPatch({ byeDay: 'yes' }, bounds)).toMatchObject({ ok: false, error: { field: 'byeDay' } })
    expect(byeDaySettingFor(false, 0)).toEqual({ enabled: false, fromWeek: 1 })
  })
})
