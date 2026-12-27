/**
 * One taxi eligibility rule (dynasty walkthrough, 2026-12-01).
 *
 * 🛑 TWO STORES HELD IT AND ONLY ONE WAS ENFORCED — the same split `taxiSlotsSync.ts` fixed for the squad size.
 * The dynasty settings page, the creation wizard and the sport presets save "Rookies only / Rookies + 2nd year /
 * + 3rd year" as `DynastyLeagueConfig.taxiEligibilityYears`. Every check that decides who may go on the taxi squad
 * (lineup saves, the draft's taxi rounds, the season rollover — `validateTaxiSectionAgainstLeague`) reads the
 * league's own columns instead: `taxiAllowNonRookies` (default false) and `taxiYearsLimit` (most years of
 * experience allowed). So a league that chose "Rookies + 2nd year" — every NBA, NHL and MLB taxi preset does —
 * refused every second-year player as "not a rookie". Three of the four dynasty leagues created here were in
 * that state (measured 2026-12-01).
 *
 * The two say the same thing in different units:
 *   eligibility 1 (rookies only)        ↔ non-rookies off
 *   eligibility 2 (rookies + 2nd year)  ↔ non-rookies on, at most 1 year of experience
 *   eligibility 3 (+ 3rd year)          ↔ non-rookies on, at most 2 years of experience
 * Each save now writes both. A league-column rule the dynasty page cannot show (no cap, or a cap of 3+) leaves the
 * config alone. Devy and C2C leagues follow the same rule: their own settings hold only a size (2026-12-27).
 */
import { prisma } from '@/lib/prisma'

export type LeagueTaxiRules = { taxiAllowNonRookies: boolean; taxiYearsLimit?: number }

/** The league columns for a dynasty eligibility choice (1–3), or null when it is not one. Pure. */
export function leagueTaxiRulesForEligibilityYears(eligibilityYears: unknown): LeagueTaxiRules | null {
  const n = Math.floor(Number(eligibilityYears))
  if (n === 1) return { taxiAllowNonRookies: false }
  if (n === 2 || n === 3) return { taxiAllowNonRookies: true, taxiYearsLimit: n - 1 }
  return null
}

/** The dynasty eligibility choice the league columns amount to, or null when the page has no matching choice. Pure. */
export function eligibilityYearsFromLeagueTaxiRules(rules: {
  taxiAllowNonRookies: boolean | null | undefined
  taxiYearsLimit: number | null | undefined
}): 1 | 2 | 3 | null {
  if (rules.taxiAllowNonRookies !== true) return 1
  const limit = Number(rules.taxiYearsLimit ?? 0)
  if (limit === 1) return 2
  if (limit === 2) return 3
  return null
}

/** After `DynastyLeagueConfig.taxiEligibilityYears` was saved: the league columns. Never throws. */
export async function syncTaxiEligibilityToLeague(leagueId: string, eligibilityYears: unknown): Promise<void> {
  const data = leagueTaxiRulesForEligibilityYears(eligibilityYears)
  if (!data) return
  try {
    await prisma.league.update({ where: { id: leagueId }, data })
  } catch (e) {
    console.warn('[taxi-eligibility] league column sync failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
  }
}

/** After `League.taxiAllowNonRookies` / `taxiYearsLimit` were saved: the dynasty config, where it can say the same. Never throws. */
export async function syncTaxiEligibilityToDynastyConfig(leagueId: string): Promise<void> {
  try {
    const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { taxiAllowNonRookies: true, taxiYearsLimit: true } })
    const years = league ? eligibilityYearsFromLeagueTaxiRules(league) : null
    if (years == null) return
    await prisma.dynastyLeagueConfig.updateMany({ where: { leagueId }, data: { taxiEligibilityYears: years } })
  } catch (e) {
    console.warn('[taxi-eligibility] dynasty config sync failed', { leagueId, error: e instanceof Error ? e.message : String(e) })
  }
}
