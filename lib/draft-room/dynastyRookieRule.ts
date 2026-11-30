/**
 * Who may be picked in a ROOKIES-ONLY draft (a dynasty league's rookie draft, or any draft whose
 * player pool is `rookies_only`). Pure and client-safe.
 *
 * 🛑 OWNER'S DECISION 2026-11-30: "ROOKIE DRAFTS SHOW ROOKIES ONLY, NO VETERANS". Until then a rookies-only
 * board kept every player our data could not classify (`partial_rookie_data` / `fallback_no_rookie_data`,
 * rookieFilterState.ts) and the pick check accepted them. Measured on production that day: only NFL
 * (1,062 rookies) and NBA (202) store years of experience; MLB, NHL and soccer store only an age; college
 * football and basketball store neither. So in five sports a rookie draft offered and accepted veterans.
 *
 * The rule, in order:
 *  1. Proof wins. A player our data proves is a rookie (`isRookie`, a `rookie` verdict, `yearsExp === 0`)
 *     is eligible; one it proves is not (a `not_rookie` verdict, `yearsExp > 0`) never is.
 *  2. Otherwise the age rule, where a sport has no experience data: MLB 24 and under, NHL 22 and under,
 *     soccer 21 and under; college football and basketball: first-year players (freshmen).
 *  3. Anyone still unknown is NOT eligible. Blocked, not allowed.
 */
import { normalizeCollegeClass } from '@/lib/draft-room/collegeClass'

/** Oldest age, in years, at which a player with no experience data still counts as a rookie. */
export const ROOKIE_MAX_AGE_BY_SPORT: Readonly<Record<string, number>> = { MLB: 24, NHL: 22, SOCCER: 21 }

const COLLEGE_SPORTS = new Set(['NCAAF', 'NCAAB'])

export type RookieRuleEntry = {
  sport?: string | null
  isRookie?: boolean | null
  rookieVerdict?: 'rookie' | 'not_rookie' | 'unknown' | null
  yearsExp?: number | null
  age?: number | string | null
  classYear?: number | string | null
  classYearLabel?: string | null
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function isFirstYearCollegePlayer(entry: RookieRuleEntry): boolean {
  const numeric = finite(entry.classYear)
  if (numeric != null) return numeric === 1
  return normalizeCollegeClass(entry.classYear ?? entry.classYearLabel) === 'freshman'
}

/** True when the player may be picked in a rookies-only draft in this sport. */
export function isRookieDraftEligible(entry: RookieRuleEntry, leagueSport?: string | null): boolean {
  if (entry.rookieVerdict === 'not_rookie') return false
  const yearsExp = finite(entry.yearsExp)
  if (yearsExp != null && yearsExp > 0) return false
  if (entry.isRookie === true || entry.rookieVerdict === 'rookie' || yearsExp === 0) return true

  const sport = String(entry.sport || leagueSport || '').trim().toUpperCase()
  if (COLLEGE_SPORTS.has(sport)) return isFirstYearCollegePlayer(entry)
  const maxAge = ROOKIE_MAX_AGE_BY_SPORT[sport]
  const age = finite(entry.age)
  if (maxAge != null && age != null && age > 0) return age <= maxAge
  return false
}
