import { parseStandingsDivisions } from '@/lib/league-import/standingsDivisions'
import { footballSlotSpec } from '@/lib/league/importedLineupTemplate'
import { allowedPositionsForSlot, normalizeToken } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import type { NflRedraftPlayoffRulesInput } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const integer = (v: unknown): number | null => {
  const parsed = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof parsed === 'number' && Number.isInteger(parsed) ? parsed : null
}
const flag = (v: unknown) => v === true || v === 1 || v === '1' || v === 'true' ? true
  : v === false || v === 0 || v === '0' || v === 'false' ? false : null
const word = (v: unknown) => typeof v === 'string' ? v.trim().toLowerCase().replace(/[ -]+/g, '_') : ''
const positive = (...values: unknown[]) => values.map(integer).find((value) => value != null && value > 0) ?? null

export const providerTradeNames: Record<string, string> = {
  sleeper: 'Sleeper', espn: 'ESPN', yahoo: 'Yahoo', fantrax: 'Fantrax', mfl: 'MyFantasyLeague', fleaflicker: 'Fleaflicker',
}

export type ConfirmedEspnPlayoffRules = { reseed: boolean; tiebreaker: 'higher_seed' }

export type ImportedRules = {
  firstWeek: number
  rules: NflRedraftPlayoffRulesInput
  divisions: Record<string, string>
  median: boolean | null
  roundLengths: number[] | null
  bracketGap: string | null
  usesConfirmedEspnRules: boolean
  observedRoundLengths: number[] | null
  reseed: boolean | null
  titleTie: 'higher_seed' | 'regular_season_head_to_head' | null
  scoring: 'points' | 'categories' | null
}

export function yahooImportSettings(settings: unknown) {
  const raw = record(settings).yahoo_settings
  return Array.isArray(raw) ? Object.assign({}, ...raw.map(record)) as Record<string, unknown> : record(raw)
}

export function readImportedPlayoffRules(league: { platform: string; sport: string; settings: unknown }, teamIds: string[], locked?: {
  firstWeek: number; fieldSize: number; roundLengths: number[]; reseed: boolean; titleTie: ImportedRules['titleTie'];
} | null, confirmedEspn?: ConfirmedEspnPlayoffRules | null):
  { value: ImportedRules; gaps?: never } | { value?: never; gaps: string[] } {
  const platform = league.platform.toLowerCase()
  const name = providerTradeNames[platform] ?? 'The host platform'
  const settings = record(league.settings)
  const rawEspn = record(settings.espn_settings)
  const espn = record(rawEspn.scheduleSettings)
  const espnScoring = record(rawEspn.scoringSettings)
  const yahoo = yahooImportSettings(settings)
  const fantrax = record(settings.fantrax_settings)
  const fantraxPlayoffs = record(fantrax.playoffs)
  const mfl = record(settings.mfl_settings)
  const stored = record(settings.playoffSettings)
  const fantraxType = word(record(fantrax.scoringSystem).type)
  const yahooType = word(yahoo.scoring_type)
  const espnType = word(espnScoring.scoringType)
  let teams = integer(settings.playoff_team_count)
  let starts: number | null = null
  let firstWeek = 1
  let median: boolean | null = false
  let scoring: ImportedRules['scoring'] = null
  let tiebreakers: string[] = []
  let divisionRule: NonNullable<NflRedraftPlayoffRulesInput['playoffs']['divisionPlayoffRule']> = 'none'
  let roundLengths: number[] | null = null
  let reseed: boolean | null = null
  let higherSeedWins: boolean | null = null
  let headToHeadWins = false
  let usesConfirmedEspnRules = false
  const divisionEvidence = parseStandingsDivisions(settings)
  const divisionMap = divisionEvidence?.source === platform ? divisionEvidence.teams : {}
  const observedDivisions = new Set(Object.values(divisionMap)).size
  const hasRawDivisions = (positive(settings.division_count, settings.divisions, yahoo.num_divisions) ?? 0) > 1 ||
    Array.isArray(espn.divisions) && espn.divisions.length > 1 || flag(yahoo.uses_divisions ?? yahoo.has_divisions) === true ||
    Array.isArray(yahoo.divisions) && yahoo.divisions.length > 1
  const gaps: string[] = []
  const defaultRounds = (weeks: number) => Array.from({ length: Math.ceil(Math.log2(teams ?? 1)) }, () => weeks)

  if (platform === 'sleeper') {
    teams = integer(settings.playoff_teams) ?? teams
    starts = positive(settings.playoff_start_week, settings.playoff_week_start)
    firstWeek = positive(settings.start_week) ?? 1
    median = flag(settings.league_average_match)
    if (league.sport === 'NFL') {
      scoring = 'points'
      tiebreakers = ['points_for', 'higher_points_against', 'coin_flip']
      divisionRule = observedDivisions > 1 ? 'top_seeds' : 'none'
      const roundType = integer(settings.playoff_round_type)
      if (roundType != null && [0, 1, 2].includes(roundType)) {
        roundLengths = defaultRounds(roundType === 2 ? 2 : 1)
        if (roundType === 1 && roundLengths.length) roundLengths[roundLengths.length - 1] = 2
      }
      reseed = flag(settings.playoff_reseed) ?? (integer(settings.playoff_seed_type) === 0 ? false : null)
      higherSeedWins = true
    }
  } else if (platform === 'espn') {
    teams = integer(espn.playoffTeamCount) ?? teams
    const regular = positive(espn.matchupPeriodCount, settings.regular_season_length)
    starts = regular != null ? regular + 1 : null
    firstWeek = positive(rawEspn.firstMatchupPeriod) ?? 1
    scoring = /^(h2h_)?points$/.test(espnType) ? 'points' : /categor/.test(espnType) ? 'categories' : null
    const seed = word(espn.playoffSeedingRule ?? espn.playoffSeedingTiebreaker)
    const fallback = ['division_record', 'higher_points_against', 'coin_flip']
    if (scoring === 'points' && ['total_points_scored', 'total_points', 'points_for'].includes(seed)) {
      tiebreakers = ['points_for', 'head_to_head_balanced', ...fallback]
    } else if (seed === 'h2h_record') tiebreakers = scoring === 'categories'
      ? ['head_to_head_balanced', 'division_record', 'coin_flip'] : ['head_to_head_balanced', 'points_for', ...fallback]
    divisionRule = observedDivisions > 1 ? 'top_seeds' : 'none'
    // ESPN's matchup schedule arrays list every scoring period in each playoff round.
    if (starts && teams && teams >= 2) {
      const periods = record(espn.matchupPeriods)
      const length = Math.ceil(Math.log2(teams))
      const weeks = Array.from({ length }, (_, i) => periods[String(starts! + i)])
      if (weeks.every((items) => Array.isArray(items) && items.length > 0 && items.every((item: unknown) => positive(item) != null))) {
        // The imported regular-season rows are matchup periods, not individual stat weeks.
        // A multi-week regular season cannot calibrate a different-length playoff round on the same scale.
        const regularWeeks = Array.from({ length: starts - 1 }, (_, i) => periods[String(i + 1)])
        if (regularWeeks.every((items) => Array.isArray(items) && items.length === 1)) {
          roundLengths = weeks.map((items) => (items as unknown[]).length)
        }
      }
    }
    const standardLeague = flag(rawEspn.isPublic) === true && flag(rawEspn.isCustomizable) === false
    const publicFootball = league.sport === 'NFL' && standardLeague
    reseed = flag(espn.playoffReseed ?? espn.playoffReseeding) ?? (publicFootball ? false : null)
    const playoffTie = word(espnScoring.playoffMatchupTieRule ?? espn.playoffMatchupTieRule ?? espn.playoffTiebreaker)
    higherSeedWins = ['higher_seed', 'highest_seed'].includes(playoffTie) ||
      (standardLeague && (!playoffTie || playoffTie === 'none') && ['NFL', 'NBA', 'NHL'].includes(league.sport)) ? true : null
    if (roundLengths && confirmedEspn?.tiebreaker === 'higher_seed' && typeof confirmedEspn.reseed === 'boolean' &&
      (reseed == null || reseed === confirmedEspn.reseed) && (!playoffTie || playoffTie === 'none' || higherSeedWins === true)) {
      usesConfirmedEspnRules = reseed == null || higherSeedWins == null
      reseed ??= confirmedEspn.reseed
      higherSeedWins ??= true
    }
  } else if (platform === 'yahoo') {
    teams = integer(yahoo.num_playoff_teams) ?? positive(teams)
    starts = positive(yahoo.playoff_start_week, settings.playoff_start_week)
    firstWeek = positive(yahoo.start_week, settings.start_week) ?? 1
    // In football Yahoo's 'head' is head-to-head points (see `weeklyFormat`).
    scoring = yahooType === 'headpoint' || (league.sport === 'NFL' && yahooType === 'head') ? 'points'
      : ['head', 'headone'].includes(yahooType) ? 'categories' : null
    // Yahoo Football uses total points and then reverse-chronological matchup scores.
    if (league.sport === 'NFL' && scoring === 'points' && !hasRawDivisions && !observedDivisions) {
      tiebreakers = ['points_for', 'recent_scores']
      roundLengths = defaultRounds(1)
      reseed = flag(yahoo.uses_playoff_reseeding)
      higherSeedWins = ['higher_seed', 'higher_seed_wins'].includes(word(yahoo.playoff_tiebreaker)) ? true : null
    } else if (scoring && !hasRawDivisions && !observedDivisions) {
      if (league.sport === 'MLB' || league.sport === 'NBA') tiebreakers = scoring === 'points' ? ['points_for', 'recent_results'] : ['recent_results']
      if (league.sport === 'NHL') tiebreakers = scoring === 'points' ? ['more_wins', 'points_for', 'recent_results'] : ['more_wins', 'recent_results']
      const end = positive(yahoo.playoff_end_week, settings.end_week)
      const playoffTie = word(yahoo.playoff_tiebreaker)
      headToHeadWins = ['best_record', 'best_regular_season_record_vs_opponent', 'head_to_head'].includes(playoffTie)
      const rounds = defaultRounds(1)
      roundLengths = end != null && starts != null && end - starts + 1 === rounds.length ? rounds : null
      reseed = flag(yahoo.uses_playoff_reseeding)
      higherSeedWins = ['higher_seed', 'higher_seed_wins'].includes(playoffTie) ? true : null
    }
    if (flag(yahoo.uses_playoff) === false) teams = 0
  } else if (platform === 'fantrax') {
    teams = integer(fantraxPlayoffs.numPlayoffTeams) ?? teams
    starts = positive(fantraxPlayoffs.firstPlayoffPeriod, fantrax.firstPlayoffPeriod,
      positive(fantraxPlayoffs.lastRegularSeasonPeriod) != null ? positive(fantraxPlayoffs.lastRegularSeasonPeriod)! + 1 : null)
    scoring = /^(h2h|head_to_head)_points(_based)?$/.test(fantraxType) ? 'points'
      : /categor|head_to_head_roti/.test(fantraxType) ? 'categories' : null
    const summary = record(fantrax.categoryRulesSummary)
    const bracket = record(summary.bracket)
    const ordered = summary.standings
    const knownTiebreakers = ['head_to_head', 'more_wins', 'coin_flip', ...(scoring === 'points' ? ['points_for', 'points_against', 'higher_points_against'] : [])]
    if (scoring && observedDivisions <= 1 && Array.isArray(ordered) && ordered.length &&
      ordered.every((rule) => typeof rule === 'string' && knownTiebreakers.includes(rule))) {
      tiebreakers = ordered
    }
    if (Array.isArray(bracket.roundLengths) && bracket.roundLengths.length === Math.ceil(Math.log2(teams ?? 1)) &&
      bracket.roundLengths.every((length) => length === 1)) roundLengths = bracket.roundLengths
    reseed = flag(bracket.reseed)
    higherSeedWins = flag(summary.higherSeedWins)
    headToHeadWins = higherSeedWins === true && flag(summary.playoffHeadToHead) === true
    if (flag(fantraxPlayoffs.used) === false) teams = 0
  } else if (platform === 'mfl') {
    const regular = positive(settings.regular_season_length)
    starts = regular != null ? regular + 1 : null
    scoring = league.sport === 'NFL' && Object.keys(mfl).length > 0 ? 'points' : null
  } else if (platform === 'fleaflicker') {
    const regular = positive(settings.regular_season_length)
    starts = regular != null ? regular + 1 : null
    scoring = league.sport === 'NFL' ? 'points' : null
  }

  // The canonical import stores normalized rule facts under playoffSettings when the source supplies
  // them. The generic display labels and AF's schema defaults are intentionally ignored here.
  if (!tiebreakers.length && !['sleeper', 'yahoo', 'espn'].includes(platform)) {
    const confirmed = word(stored.seedingRule)
    if (confirmed === 'record_then_points' && (observedDivisions === 0 || ['none', 'guaranteed', 'top_seeds'].includes(word(stored.divisionPlayoffRule)))) {
      tiebreakers = ['points_for']
      const division = word(stored.divisionPlayoffRule)
      divisionRule = division === 'top_seeds' || division === 'guaranteed' ? division : 'none'
    }
  }
  if (locked && scoring === 'categories') {
    if ((teams != null && teams !== locked.fieldSize) || (starts != null && starts !== locked.firstWeek)) {
      return { gaps: [`The uploaded championship field or playoff start disagrees with the saved ${name} settings.`] }
    }
    teams = locked.fieldSize
    starts = locked.firstWeek
    roundLengths = locked.roundLengths
    reseed = locked.reseed
    higherSeedWins = locked.titleTie === 'higher_seed'
    headToHeadWins = locked.titleTie === 'regular_season_head_to_head'
  }
  if (!locked && observedDivisions > (teams ?? teamIds.length)) gaps.push(`The ${name} division qualification rules exceed the saved playoff field size.`)
  if (teams === 0) return { gaps: [`${name} reports that this league has no championship playoffs.`] }
  if (teams == null || teams < 2 || teams > teamIds.length) gaps.push(`${name} has not supplied a verified playoff field size.`)
  if (starts == null || starts <= firstWeek || starts > 100) gaps.push(`${name} has not supplied a verified end to the regular season.`)
  if (!scoring) gaps.push(`The imported ${name} scoring format is missing or unsupported.`)
  if (!locked && !tiebreakers.length) gaps.push(`The import is missing ${name}’s qualification or seeding tiebreakers.`)
  if (!locked && (hasRawDivisions || observedDivisions > 1) && (observedDivisions < 2 || teamIds.some((id) => !divisionMap[id]) ||
    (divisionRule === 'none' && word(stored.divisionPlayoffRule) !== 'none'))) {
    gaps.push(`The import is missing ${name} division assignments or the division qualification rule.`)
  }
  if (gaps.length) return { gaps }
  const titleTie = headToHeadWins ? 'regular_season_head_to_head' : higherSeedWins ? 'higher_seed' : null
  const espnEdited = platform === 'espn' && rawEspn.playoffMatchupsEdited === true && !locked
  const bracketGap = espnEdited ? 'Title odds need the championship matchups from ESPN’s commissioner-edited bracket.'
    : !roundLengths?.length || reseed == null || titleTie == null
      ? `Title odds need the ${name} bracket, round lengths, reseeding and playoff tie rules.` : null
  return { value: { firstWeek, scoring, divisions: divisionMap, median, bracketGap, roundLengths: bracketGap ? null : roundLengths,
    observedRoundLengths: roundLengths, reseed, titleTie, usesConfirmedEspnRules,
    rules: { playoffs: { teamCount: teams, startWeek: starts, divisionPlayoffRule: divisionRule, standingsTiebreakers: tiebreakers,
      reseedBehavior: reseed ? 'reseed' : null }, schedule: { regularSeasonLength: starts! - 1 } } } }
}

/** The saved host matchup period must identify the same NFL week as the projection. */
export function importedTradeProjectionPeriod(league: { platform: string; settings: unknown }, week: number) {
  if (league.platform === 'sleeper' || league.platform === 'yahoo') return true
  if (league.platform !== 'espn') return false
  const schedule = record(record(record(league.settings).espn_settings).scheduleSettings)
  const periods = record(schedule.matchupPeriods)[String(week)]
  return Array.isArray(periods) && periods.length === 1 && integer(periods[0]) === week
}

/** Normalize host slot names without confusing NBA small forward (SF) with football superflex. */
export function normalizeImportedTradeSlot(sport: string, slot: string): string {
  if (slot.trim().toUpperCase() === 'BE') return 'BENCH'
  const football = sport === 'NFL' || sport === 'NCAAF'
  return normalizeToken((football ? footballSlotSpec(slot)?.name : null) ?? slot)
}

/** Eligibility for provider slots that are broader than the sport’s default redraft setup. */
export function importedTradeSlotPositions(sport: string, slot: string): string[] {
  const football = sport === 'NFL' || sport === 'NCAAF'
  const providerSlot = football ? footballSlotSpec(slot) : null
  return providerSlot?.kind === 'starter' ? [...new Set(providerSlot.positions.map(normalizeToken))]
    : allowedPositionsForSlot(sport, slot)
}

/** Read only a saved layout. Old imports can carry the counts in the saved roster configuration. */
export function importedTradeRosterSlots(sport: string, settings: unknown, saved: unknown): string[] {
  const expanded = expandImportedTradeSlots(settings, saved)
  if (expanded.length) return expanded.map((slot) => normalizeImportedTradeSlot(sport, slot))
  const config = resolveRedraftRosterConfig(sport, settings)
  if (config.source !== 'commissioner') return []
  const entries = [...config.starterCapacities, ['BENCH', config.benchSlots] as const]
  if (entries.reduce((total, [, count]) => total + count, 0) > 100) return []
  return entries.flatMap(([slot, count]) => Array<string>(count).fill(normalizeImportedTradeSlot(sport, slot)))
}

/** Imports write both repeated slots and compact provider counts such as WR:3. */
export function expandImportedTradeSlots(settings: unknown, saved: unknown) {
  const configured = record(settings).roster_positions
  const raw = Array.isArray(configured) && configured.length ? configured : saved
  if (!Array.isArray(raw) || !raw.length) return []
  const slots: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') return []
    const match = /^([\w+/ -]+?)(?::(\d+))?$/.exec(entry.trim())
    if (!match) return []
    const count = match[2] ? Number(match[2]) : 1
    if (count < 1 || count > 50 || slots.length + count > 100) return []
    slots.push(...Array<string>(count).fill(match[1]!))
  }
  return slots
}
