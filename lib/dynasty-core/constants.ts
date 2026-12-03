/**
 * [NEW] lib/dynasty-core/constants.ts
 * Dynasty roster, scoring, playoff constants. Shared base for standard Dynasty, Devy, C2C.
 */
import { DAILY_SPORT_SEASON_SHAPE, regularSeasonWeeksFor, type DailySeasonSport } from '@/lib/sportConfig/dailySportSeasonShape'
import { resolveDefaultPlayoffConfig } from '@/lib/sport-defaults/DefaultPlayoffConfigResolver'
import type { SportType } from '@/lib/sport-defaults/types'

/** Supported league team sizes for dynasty. */
export const DYNASTY_SUPPORTED_TEAM_SIZES = [4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 32] as const

/** Default bench for 12-team dynasty (recommended preset). */
export const DYNASTY_DEFAULT_12_BENCH = 14
/** Default IR slots for dynasty. */
export const DYNASTY_DEFAULT_IR = 3
/** Default taxi slots for core dynasty (no devy). */
export const DYNASTY_DEFAULT_TAXI = 4

/**
 * The roster, scoring and playoff-week presets below are football formats (QB/RB/WR/TE, PPR, pass
 * TDs, a week-15 playoff start). They must not be offered to — or saved onto — an MLB, NBA or NHL
 * league, which the settings API and panel used to do for every sport.
 */
export function isDynastyFootballSport(sport: string | null | undefined): boolean {
  const s = String(sport ?? 'NFL').trim().toUpperCase()
  return s === 'NFL' || s === 'NCAAF'
}

/** Roster template format types for dynasty (NFL). */
export const DYNASTY_ROSTER_PRESETS = [
  { id: 'dynasty_1qb', label: '1QB Dynasty', formatType: 'dynasty_1qb' },
  { id: 'dynasty_superflex', label: 'Superflex Dynasty', formatType: 'dynasty_superflex' },
  { id: 'dynasty_2qb', label: '2QB Dynasty', formatType: 'dynasty_2qb' },
  { id: 'dynasty_tep', label: 'TEP Dynasty', formatType: 'dynasty_tep' },
  { id: 'dynasty_idp', label: 'IDP Dynasty', formatType: 'IDP' },
] as const

/** Scoring preset format types for dynasty (NFL). */
export const DYNASTY_SCORING_PRESETS = [
  { id: 'dynasty_standard', label: 'Dynasty Standard', formatType: 'dynasty_standard' },
  { id: 'dynasty_half_ppr', label: 'Dynasty Half PPR', formatType: 'dynasty_half_ppr' },
  { id: 'dynasty_full_ppr', label: 'Dynasty Full PPR', formatType: 'dynasty_full_ppr' },
  { id: 'dynasty_full_ppr_tep', label: 'Dynasty Full PPR + TEP', formatType: 'dynasty_full_ppr_tep' },
  { id: 'dynasty_superflex_default', label: 'Dynasty Superflex Default', formatType: 'dynasty_superflex_default' },
  { id: 'dynasty_6pt_pass_td', label: 'Dynasty 6pt Pass TD', formatType: 'dynasty_6pt_pass_td' },
] as const

/** Playoff team count presets. */
export const DYNASTY_PLAYOFF_PRESETS = [
  { playoffTeamCount: 4, label: '4-team playoffs' },
  { playoffTeamCount: 6, label: '6-team playoffs' },
  { playoffTeamCount: 8, label: '8-team playoffs' },
  { playoffTeamCount: 10, label: '10-team playoffs' },
] as const

const DYNASTY_DEFAULT_REGULAR_SEASON_WEEKS = 14

/**
 * The regular-season length a dynasty league gets when nobody chose one.
 *
 * 🛑 A FLAT 14 BROKE EVERY NBA/NHL/MLB DYNASTY LEAGUE THAT REACHED IT. `resolveCreatedSeasonWeeks`
 * sizes the season from this value (14 + 3 playoff rounds = 17 weeks — mid-February for the NBA)
 * while `League.playoffStartWeek` came from the sport default (NBA 23), so the playoff start lay
 * past the season's end. The daily sports read `dailySportSeasonShape.ts`, the one table their
 * season length lives in.
 *
 * 🛑 AND 14 WAS WRONG FOR SOCCER AND NCAAB TOO (audit, 2026-12-02). A dynasty league created without a
 * season length stores the sport's default playoff start (soccer 36, NCAAB 16) on `League.playoffStartWeek`,
 * so 14 regular weeks gave soccer a 17-week season whose playoffs "start" in week 36, and NCAAB a
 * bracket two weeks after its regular season ended. Those sports now take the weeks before that same
 * default playoff start (soccer 35, NCAAB 15), so the stored length and the stored start always agree
 * and the default bracket ends in the sport's last week. Football keeps 14 (NCAAF's bracket window is
 * placed by creation itself, lib/league-defaults/ncaafPlayoffWindow.ts).
 */
export function dynastyDefaultRegularSeasonWeeksFor(sport: string | null | undefined): number {
  const key = String(sport ?? '').trim().toUpperCase()
  if (key in DAILY_SPORT_SEASON_SHAPE) return regularSeasonWeeksFor(key as DailySeasonSport)
  if (key === 'SOCCER' || key === 'NCAAB') {
    const start = Number(resolveDefaultPlayoffConfig(key as SportType).playoff_start_week)
    if (Number.isInteger(start) && start >= 2) return start - 1
  }
  return DYNASTY_DEFAULT_REGULAR_SEASON_WEEKS
}

/** Rookie draft order methods. */
export const ROOKIE_PICK_ORDER_METHODS = [
  { value: 'max_pf', label: 'Reverse Max PF (anti-tank)' },
  { value: 'reverse_standings', label: 'Reverse standings' },
  { value: 'commissioner', label: 'Commissioner override' },
] as const

export const DYNASTY_DEFAULT_ROOKIE_DRAFT_ROUNDS = 4
export const DYNASTY_DEFAULT_ROOKIE_DRAFT_TYPE = 'linear'

/** Veto recommendation copy (display only). */
export const VETO_RECOMMENDATION_COPY =
  'Veto only for collusion or extreme competitive imbalance. Allow fair trades.'
