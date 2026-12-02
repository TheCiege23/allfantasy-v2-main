import { resolveLeagueConceptIntroKey } from '@/lib/league-media/leagueTypeMedia'

/**
 * League formats that have NO playoffs: the season itself is the elimination, and the last team
 * standing wins. Guillotine (Chopped), Survivor and Big Brother.
 *
 * 🛑 WHY THIS EXISTS (2026-12-02). The settings hub already hid the Playoffs section for these
 * (`NO_PLAYOFF_KINDS` in components/league-settings/hub/LeagueSettingsHubView.tsx) and the playoff
 * runtime already refused them (lib/season-week/standardSeasonScope.ts), but two writers did not know:
 *   - league creation's playoff bootstrap filled "6 playoff teams, starting week 15" into every new
 *     league — all 7 native guillotine leagues in production carried it, two of them 4-team leagues;
 *   - the settings save accepted a playoff start week, and the season sync then CUT the guillotine
 *     season's length to that week, ending the chop season with teams still alive.
 * One rule, read by both, so they cannot disagree with the hub again.
 */
export const NO_PLAYOFF_FORMAT_KEYS: ReadonlySet<string> = new Set(['guillotine', 'survivor', 'big_brother'])

export type NoPlayoffLeagueShape = {
  leagueType?: string | null
  leagueVariant?: string | null
  settings?: unknown
  isDynasty?: boolean | null
  guillotineMode?: boolean | null
  bestBallMode?: boolean | null
}

export function leagueHasNoPlayoffs(league: NoPlayoffLeagueShape): boolean {
  // The SAME resolver as the settings hub's `resolveHubKind`, on purpose: the hub hides the Playoffs section by it,
  // and a stricter rule here would refuse a save the hub still offers.
  return NO_PLAYOFF_FORMAT_KEYS.has(resolveLeagueConceptIntroKey(league))
}

/** The playoff fields a settings save can carry, as `League` column names. */
export const PLAYOFF_PATCH_FIELDS = [
  'playoffTeams',
  'playoffStartWeek',
  'playoffWeeksPerRound',
  'playoffSeedingRule',
  'playoffLowerBracket',
] as const

/**
 * The refusal for a settings save that would CHANGE a playoff field on a league with no playoffs,
 * or null. Only a change is refused: a screen that re-saves every field with its stored value must
 * keep working, exactly as the regular-season cap check behaves.
 */
export function noPlayoffsPatchRefusal(
  league: NoPlayoffLeagueShape & Partial<Record<(typeof PLAYOFF_PATCH_FIELDS)[number], unknown>>,
  body: Record<string, unknown>,
): string | null {
  if (!leagueHasNoPlayoffs(league)) return null
  for (const field of PLAYOFF_PATCH_FIELDS) {
    const next = body[field]
    if (next === undefined || next === null) continue
    if (String(next) !== String(league[field] ?? '')) {
      return 'This league has no playoffs: the last team standing wins, so there is nothing to set here.'
    }
  }
  return null
}
