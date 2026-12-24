/**
 * King of the Hill: what a new league may be made with.
 *
 * One list each for the sports, the sizes, the scoring presets and the draft types. The create-options
 * catalog (lib/league-creation/options-catalog-seed-data.ts), the request validation and the wizard all
 * read these, so the form cannot offer something the server then refuses.
 *
 * Pure.
 */
import {
  KOTH_CROWN_BONUS_MAX,
  KOTH_CROWN_BONUS_MIN,
  KOTH_DEFAULT_CROWN_BONUS,
  KOTH_DROP_COUNT_MAX,
  KOTH_DROP_COUNT_MIN,
  KOTH_RULES_KEY,
  KOTH_VARIANT,
  isKothBaseFormat,
  isKothCrownBonus,
  isKothCrownMode,
  isKothDropCount,
} from '@/lib/king-of-the-hill/rules'

/** The concept id a create request sends, and the catalog lists. */
export const KOTH_CREATE_CONCEPT = KOTH_VARIANT

export const KOTH_CREATE_SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const
export type KothCreateSport = (typeof KOTH_CREATE_SPORTS)[number]

/**
 * 4 to 20 teams. Four, because a King needs more than one challenger for "highest scorer of the week"
 * to mean anything. Twenty, the largest size both bases offer: Keeper stops there.
 * The base still narrows this: a college or soccer Keeper league runs even sizes up to 16.
 */
export const KOTH_MIN_TEAMS = 4
export const KOTH_MAX_TEAMS = 20
export const KOTH_DEFAULT_TEAMS = 12
export const KOTH_TEAM_COUNTS: readonly number[] = Array.from({ length: KOTH_MAX_TEAMS - KOTH_MIN_TEAMS + 1 }, (_, i) => KOTH_MIN_TEAMS + i)

/**
 * The King's weekly bonus a new league starts with, sized to its sport (asked for by the owner, 2026-12-24). The
 * commissioner may change it.
 *
 * One number cannot serve every sport: a week is about 1,100 to 1,350 points in the NBA and about 50 in soccer.
 * At +10 everywhere the NBA crown was decoration and the soccer King was close to unbeatable. So each sport gets the
 * bonus that tips an even matchup about as far as +10 does in football, where the King goes from 50% to about 64%.
 *
 *              a team's week   +10 gives the King   starts at   which gives
 *   NFL             100               64%              10          64%
 *   NCAAF           110               62%              10          62%
 *   NBA     1,100-1,350               52%              60          62-65%
 *   NCAAB           500               54%              35          63%
 *   MLB             300               57%              20          64%
 *   NHL             200               60%              15          64%
 *   SOCCER           50               72%               6          64%
 *
 * An estimate, not league history: 40,000 simulated weeks a sport, on the default points scoring and lineup, with
 * typical stat lines for a starter in a 12-team league.
 *
 * ⚠ ONLY A NEW LEAGUE READS THIS. The number is stored with the league, so a change here never moves a league that
 * already exists.
 */
export const KOTH_STARTING_BONUS: Record<KothCreateSport, number> = {
  NFL: 10,
  NCAAF: 10,
  NBA: 60,
  NCAAB: 35,
  MLB: 20,
  NHL: 15,
  SOCCER: 6,
}

export function kothStartingBonus(sport: unknown): number {
  return isKothCreateSport(sport) ? KOTH_STARTING_BONUS[sport] : KOTH_DEFAULT_CROWN_BONUS
}

/** Under the bonus field on the create form and in League Settings: the sport's number, and what it is worth. */
export function kothBonusHint(sport: unknown, language?: string): string {
  const football = sport === 'NFL' || sport === 'NCAAF'
  const suggested = kothStartingBonus(sport)
  if (language === 'es') {
    return football
      ? `Sugerido para el fútbol americano: +${suggested}.`
      : `Sugerido para este deporte: +${suggested}. Ayuda al Rey más o menos lo mismo que +${KOTH_STARTING_BONUS.NFL} en el fútbol americano.`
  }
  return football
    ? `Suggested for football: +${suggested}.`
    : `Suggested for this sport: +${suggested}. It helps the King about as much as +${KOTH_STARTING_BONUS.NFL} does in football.`
}

/** The bonus on a page about every sport at once, in place of the one-league line `kingOfTheHillRuleLines` gives. */
export const KOTH_PUBLIC_BONUS_LINE =
  `The King scores bonus points every week they hold the crown. Each sport starts on its own number, from +${KOTH_STARTING_BONUS.SOCCER} in soccer and +${KOTH_STARTING_BONUS.NFL} in football to +${KOTH_STARTING_BONUS.NBA} in the NBA, and the commissioner can change it.`

/**
 * Points scoring only. The crown is decided on a team's weekly total, and the King's bonus is points
 * added to it. A categories or roto league has no single weekly total to compare or add to.
 */
export const KOTH_SCORING_PRESETS: Record<KothCreateSport, readonly string[]> = {
  NFL: ['fb_half_ppr', 'fb_ppr', 'fb_standard', 'fb_espn_ppr', 'fb_sleeper_ppr'],
  NBA: ['nba_points', 'nba_big_premium'],
  MLB: ['mlb_points', 'mlb_c_premium'],
  NHL: ['nhl_points', 'nhl_d_premium'],
  NCAAF: ['ncaaf_half_ppr', 'ncaaf_ppr', 'ncaaf_standard'],
  NCAAB: ['ncaab_points', 'ncaab_big_premium'],
  SOCCER: ['soc_points', 'soc_def_premium'],
}

/** Every draft type either base offers. The base's own rules narrow it (Redraft has no slow draft type). */
export const KOTH_DRAFT_TYPES: readonly string[] = ['snake', 'linear', 'auction', 'slow_draft', 'offline', 'auto', 'team']

export function isKothCreateConcept(concept: unknown): boolean {
  return typeof concept === 'string' && concept.trim().toLowerCase() === KOTH_CREATE_CONCEPT
}

export function isKothCreateSport(sport: unknown): sport is KothCreateSport {
  return (KOTH_CREATE_SPORTS as readonly unknown[]).includes(sport)
}

export const KOTH_POINTS_ONLY_MESSAGE =
  'King of the Hill uses points scoring: the crown is decided on each team’s weekly total. Choose a points preset.'

export function isKothScoringPreset(sport: unknown, presetId: unknown): boolean {
  return isKothCreateSport(sport) && typeof presetId === 'string' && KOTH_SCORING_PRESETS[sport].includes(presetId)
}

export type KothCreateIssue = { path: string; message: string }

/**
 * A create request's King of the Hill block. A rule that is left out takes its default; a rule that is
 * sent and cannot be saved is refused by name, so a commissioner is never given a league that quietly
 * plays by something other than what the form showed.
 */
export function checkKothCreateSetup(conceptSetup: unknown): KothCreateIssue | null {
  const setup = conceptSetup && typeof conceptSetup === 'object' && !Array.isArray(conceptSetup)
    ? (conceptSetup as Record<string, unknown>)[KOTH_RULES_KEY]
    : undefined
  if (setup === undefined || setup === null) return null
  const at = (field: string) => `conceptSetup.${KOTH_RULES_KEY}${field ? `.${field}` : ''}`
  if (typeof setup !== 'object' || Array.isArray(setup)) {
    return { path: at(''), message: 'King of the Hill rules were not sent in a readable form.' }
  }
  const r = setup as Record<string, unknown>
  if (r.baseFormat !== undefined && !isKothBaseFormat(r.baseFormat)) {
    return { path: at('baseFormat'), message: 'Choose Redraft or Keeper for a King of the Hill league.' }
  }
  if (r.crownMode !== undefined && !isKothCrownMode(r.crownMode)) {
    return { path: at('crownMode'), message: 'Choose how the King keeps the crown: win the weekly matchup, or outscore the whole league.' }
  }
  if (r.crownBonus !== undefined && !isKothCrownBonus(r.crownBonus)) {
    return { path: at('crownBonus'), message: `The King’s weekly bonus must be from ${KOTH_CROWN_BONUS_MIN} to ${KOTH_CROWN_BONUS_MAX} points, to two decimals.` }
  }
  if (r.dropCount !== undefined && !isKothDropCount(r.dropCount)) {
    return { path: at('dropCount'), message: `A King who loses the crown can lose ${KOTH_DROP_COUNT_MIN} to ${KOTH_DROP_COUNT_MAX} players.` }
  }
  if (r.bestBall !== undefined && typeof r.bestBall !== 'boolean') {
    return { path: at('bestBall'), message: 'Choose yes or no for best ball lineups.' }
  }
  for (const flag of ['playoffBonus', 'playoffDrops'] as const) {
    if (r[flag] !== undefined && typeof r[flag] !== 'boolean') {
      return { path: at(flag), message: 'Choose yes or no for this King of the Hill playoff rule.' }
    }
  }
  return null
}
