/** Roto chops (lib/guillotine/rotoChop.ts): which leagues may use them and how a period is ranked. */
import { describe, expect, it } from 'vitest'

import { readChopScoring, readRotoChopPreset, rotoChopCategories, rotoPeriodTotals, supportsRotoChops } from '@/lib/guillotine/rotoChop'
import { normalizeGuillotineRulesPatch } from '@/lib/guillotine/guillotineRules'

describe('roto chops', () => {
  it('only the category sports offer them', () => {
    for (const s of ['NBA', 'MLB', 'NHL']) expect(supportsRotoChops(s)).toBe(true)
    for (const s of ['NFL', 'NCAAF', 'SOCCER']) expect(supportsRotoChops(s)).toBe(false)
  })

  it('points unless explicitly roto; a roto league in a points-only sport falls back to points', () => {
    expect(readChopScoring({})).toBe('points')
    expect(readChopScoring({ guillotine_chop_scoring: 'roto' })).toBe('roto')
    expect(rotoChopCategories({}, 'NBA')).toBeNull()
    expect(rotoChopCategories({ guillotine_chop_scoring: 'roto' }, 'NFL')).toBeNull()
    expect(rotoChopCategories({ guillotine_chop_scoring: 'roto' }, 'NBA')?.map((c) => c.id)).toContain('nba_fg_pct')
  })

  it('NBA ranks the 9-cat set; an unknown stored preset falls back to the sport default', () => {
    expect(readRotoChopPreset({}, 'NBA')).toBe('nba_9cat')
    expect(readRotoChopPreset({ guillotine_roto_preset: 'mlb_6x6' }, 'NBA')).toBe('nba_9cat')
    expect(readRotoChopPreset({ guillotine_roto_preset: 'mlb_6x6' }, 'MLB')).toBe('mlb_6x6')
  })

  it('ranks the teams passed in; ties share the points', () => {
    const cats = rotoChopCategories({ guillotine_chop_scoring: 'roto' }, 'NHL')!
    const same = Object.fromEntries(cats.map((c) => [c.id, 1]))
    const totals = rotoPeriodTotals(new Map([['a', same], ['b', same]]), cats)
    expect(totals.get('a')!.total).toBe(totals.get('b')!.total)
  })

  it('the rules page saves points or roto, nothing else', () => {
    const bounds = { startWeek: 1, seasonWeeks: 24 }
    expect(normalizeGuillotineRulesPatch({ chopScoring: 'roto' }, bounds)).toEqual({ ok: true, value: { chopScoring: 'roto' } })
    expect(normalizeGuillotineRulesPatch({ chopScoring: 'cats' }, bounds)).toMatchObject({ ok: false, error: { field: 'chopScoring' } })
  })
})
