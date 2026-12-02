/**
 * The taxi eligibility a dynasty league chose is the one enforced (dynasty walkthrough, 2026-12-01).
 *
 * "Rookies + 2nd year" was saved on `DynastyLeagueConfig.taxiEligibilityYears`; every taxi check reads
 * `League.taxiAllowNonRookies` / `taxiYearsLimit`, which stayed "rookies only". Measured: 3 of the 4 dynasty
 * leagues created here chose 2 years and refused every second-year player. lib/taxi/taxiEligibilitySync.ts.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: null as null | Record<string, unknown>,
  leagueUpdate: vi.fn(async (_a: unknown) => ({})),
  configUpdateMany: vi.fn(async (_a: unknown) => ({ count: 1 })),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: vi.fn(async () => m.league), update: m.leagueUpdate },
    dynastyLeagueConfig: { updateMany: m.configUpdateMany, findUnique: vi.fn(async () => null) },
  },
}))

import {
  eligibilityYearsFromLeagueTaxiRules,
  leagueTaxiRulesForEligibilityYears,
  syncTaxiEligibilityToDynastyConfig,
  syncTaxiEligibilityToLeague,
} from '@/lib/taxi/taxiEligibilitySync'
import { validateTaxiSectionAgainstLeague } from '@/lib/roster-lineup-engine/rosterValidationService'
import { getEffectiveDynastySettings } from '@/lib/dynasty-core/DynastySettingsService'

beforeEach(() => vi.clearAllMocks())

const taxiIssues = (rules: Record<string, unknown>, yearsExp: number) =>
  validateTaxiSectionAgainstLeague({ taxiSlots: 4, taxiAllowNonRookies: false, taxiYearsLimit: 2, ...rules } as never, {
    lineup_sections: { taxi: [{ id: 'p', name: 'P', years_exp: yearsExp }] },
  }).map((i) => i.code)

describe('one rule, in both units', () => {
  it('rookies only / + 2nd year / + 3rd year ↔ the league columns', () => {
    expect(leagueTaxiRulesForEligibilityYears(1)).toEqual({ taxiAllowNonRookies: false })
    expect(leagueTaxiRulesForEligibilityYears(2)).toEqual({ taxiAllowNonRookies: true, taxiYearsLimit: 1 })
    expect(leagueTaxiRulesForEligibilityYears(3)).toEqual({ taxiAllowNonRookies: true, taxiYearsLimit: 2 })
    expect(leagueTaxiRulesForEligibilityYears(0)).toBeNull()
    for (const n of [1, 2, 3]) expect(eligibilityYearsFromLeagueTaxiRules({ taxiYearsLimit: 2, ...leagueTaxiRulesForEligibilityYears(n)! })).toBe(n)
    // No cap, or a cap the page has no choice for: the page keeps what it had.
    expect(eligibilityYearsFromLeagueTaxiRules({ taxiAllowNonRookies: true, taxiYearsLimit: 0 })).toBeNull()
  })

  it('"Rookies + 2nd year", as the checks read it: a second-year player goes on, a third-year one does not', () => {
    const rules = leagueTaxiRulesForEligibilityYears(2)!
    expect(taxiIssues(rules, 0)).toEqual([])
    expect(taxiIssues(rules, 1)).toEqual([])
    expect(taxiIssues(rules, 2)).toEqual(['taxi_too_experienced'])
    // What those leagues had: a second-year player refused.
    expect(taxiIssues({}, 1)).toEqual(['taxi_non_rookie_disallowed'])
  })
})

describe('each save writes both', () => {
  it('the dynasty page\'s choice → the league columns', async () => {
    await syncTaxiEligibilityToLeague('L', 2)
    expect(m.leagueUpdate).toHaveBeenCalledWith({ where: { id: 'L' }, data: { taxiAllowNonRookies: true, taxiYearsLimit: 1 } })
    await syncTaxiEligibilityToLeague('L', 'junk')
    expect(m.leagueUpdate).toHaveBeenCalledTimes(1)
  })

  it('the league settings\' columns → the dynasty page, where it has a choice for them', async () => {
    m.league = { taxiAllowNonRookies: true, taxiYearsLimit: 2 }
    await syncTaxiEligibilityToDynastyConfig('L')
    expect(m.configUpdateMany).toHaveBeenCalledWith({ where: { leagueId: 'L' }, data: { taxiEligibilityYears: 3 } })
    m.league = { taxiAllowNonRookies: true, taxiYearsLimit: 0 }
    await syncTaxiEligibilityToDynastyConfig('L')
    expect(m.configUpdateMany).toHaveBeenCalledTimes(1)
  })

  it('wired into creation, the dynasty settings save and the league settings save', () => {
    const checks: Array<[string, RegExp]> = [
      ['lib/league-creation/canonical/createCanonicalLeagueInTransaction.ts', /^\s*const taxiRules = leagueTaxiRulesForEligibilityYears\(num\(ds\.taxiEligibilityYears, 1\)\)/m],
      ['lib/league-creation/canonical/createCanonicalLeagueInTransaction.ts', /data: \{ taxiSlots: taxiSlotsForCreate, \.\.\.\(taxiRules \?\? \{\}\) \}/],
      ['app/api/leagues/[leagueId]/dynasty-settings/handler.ts', /^\s*await syncTaxiEligibilityToLeague\(leagueId, dynastyPayload\.taxiEligibilityYears\)/m],
      ['lib/league/execute-league-settings-patch.ts', /^\s*if \(leagueKeys\.includes\('taxiAllowNonRookies'\) \|\| leagueKeys\.includes\('taxiYearsLimit'\)\) await syncTaxiEligibilityToDynastyConfig\(leagueId\)/m],
    ]
    for (const [file, re] of checks) expect(readFileSync(file, 'utf8'), file).toMatch(re)
  })
})

describe('the dynasty settings page shows what is enforced', () => {
  const base = { id: 'L', leagueSize: 4, sport: 'NHL', settings: {}, userId: 'u', tradeDeadlineWeek: null, dynastyConfig: { taxiEligibilityYears: 2 } }

  it('a league still on the old columns reads "Rookies only", which is what it enforces', async () => {
    m.league = { ...base, leagueType: 'dynasty', taxiAllowNonRookies: false, taxiYearsLimit: 2 }
    expect((await getEffectiveDynastySettings('L'))?.taxiEligibilityYears).toBe(1)
  })

  it('a devy league keeps its own config', async () => {
    m.league = { ...base, leagueType: 'devy', taxiAllowNonRookies: false, taxiYearsLimit: 2 }
    expect((await getEffectiveDynastySettings('L'))?.taxiEligibilityYears).toBe(2)
  })
})
