import { MLB_SIX_BY_SIX, NBA_NINE_CAT, NHL_STANDARD_CATEGORIES, type CategoryDefinition, type TeamStatTotals } from '@/lib/category-scoring'
import { ESPN_MLB_CATEGORY_KEYS, ESPN_MLB_POINT_KEYS } from '@/lib/league-import/espn/EspnMlbScoring'
import { ESPN_DAILY_CATEGORY_KEYS } from '@/lib/league-import/espn/EspnDailyScoring'
import { yahooImportSettings } from './importedPlayoffRules'

export const categoryRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
const nameKey = (value: string) => value.toLowerCase().replace(/%/g, ' percent ').replace(/[^a-z0-9]/g, '')
const keyed = (sport: string) => sport === 'NBA' ? NBA_NINE_CAT : sport === 'NHL' ? NHL_STANDARD_CATEGORIES : MLB_SIX_BY_SIX
const component = (id: string, label: string, statKey = id, direction: CategoryDefinition['direction'] = 'higher'): CategoryDefinition =>
  ({ id, label, direction, computation: { kind: 'sum', statKey } })
const ratio = (id: string, label: string, numeratorStatKey: string, denominatorStatKey: string, multiplier = 1,
  extra?: string[]): CategoryDefinition => ({ id, label, direction: 'higher',
  computation: { kind: 'ratio', numeratorStatKey, denominatorStatKey, multiplier,
    additionalNumeratorStatKeys: extra, unqualifiedWhenZero: true } })

const aliases: Record<string, Record<string, string>> = {
  MLB: { runs: 'r', runsscored: 'r', homeruns: 'hr', runsbattedin: 'rbi', stolenbases: 'sb',
    battingaverage: 'avg', wins: 'w', saves: 'sv', strikeouts: 'k', pitchersstrikeouts: 'k',
    earnedrunaverage: 'era', walksplushitsperinningpitched: 'whip', totalbases: 'tb', holds: 'hld',
    qualitystarts: 'qs', losses: 'l', battersstrikeouts: 'bat_so', battingstrikeouts: 'bat_so',
    hits: 'h', walks: 'bb', baseonballs: 'bb', slugging: 'slg', sluggingpercentage: 'slg', onbasepercentage: 'obp', onbasepercent: 'obp', strikeoutspernineinnings: 'k9',
    atbats: 'ab', hitbypitch: 'hbp', sacrificeflies: 'sf', hitsallowed: 'p_h', walksallowed: 'p_bb', earnedruns: 'er',
    outsrecorded: 'outs', pitchingouts: 'outs', inningspitched: 'ip', innings: 'ip' },
  NBA: { points: 'nba_pts', totalrebounds: 'nba_reb', rebounds: 'nba_reb', assists: 'nba_ast', steals: 'nba_stl',
    blocks: 'nba_blk', turnovers: 'nba_to', threepointersmade: 'nba_3pm', threesmade: 'nba_3pm', '3ptm': 'nba_3pm',
    fieldgoalpercentage: 'nba_fg_pct', freethrowpercentage: 'nba_ft_pct', fieldgoalsmade: 'fgm', fieldgoalsattempted: 'fga',
    freethrowsmade: 'ftm', freethrowsattempted: 'fta', doubledoublesonly: 'dd', doubledoubles: 'dd',
    threepointpercentage: 'nba_3p_pct', threepointpercent: 'nba_3p_pct', '3ptpercent': 'nba_3p_pct', threepointersattempted: '3pa' },
  NHL: { goals: 'nhl_g', assists: 'nhl_a', plusminus: 'nhl_pm', penaltyminutes: 'nhl_pim', powerplaypoints: 'nhl_ppp',
    shotsongoal: 'nhl_sog', shots: 'nhl_sog', hits: 'nhl_hit', blocks: 'nhl_blk', blockedshots: 'nhl_blk', sho: 'nhl_so',
    wins: 'nhl_w', goaliewins: 'nhl_w', winsonlygoalies: 'nhl_w', winsgoaliesonly: 'nhl_w', shutouts: 'nhl_so', goalsagainstaverage: 'nhl_gaa',
    savepercentage: 'nhl_sv_pct', tk: 'tk', shotpercent: 'nhl_sh_pct', shootingpercentage: 'nhl_sh_pct', stp: 'stp' },
}

const extraMlb = [
  component('h', 'H'), component('ab', 'AB'), component('bb', 'BB'), component('hbp', 'HBP'), component('sf', 'SF'),
  component('p_h', 'Hits allowed'), component('p_bb', 'Walks allowed'), component('er', 'ER'), component('outs', 'Outs'), component('ip', 'IP'),
  component('qs', 'QS'), component('l', 'L', 'l', 'lower'), component('bat_so', 'Batting K', 'bat_so', 'lower'),
  ratio('k9', 'K/9', 'so', 'outs', 27), ratio('kbb', 'K/BB', 'so', 'p_bb'),
  ratio('obp', 'OBP', 'obp_times_on_base', 'obp_opportunities'), ratio('slg', 'SLG', 'tb', 'ab'),
]
const extraNba = [component('fgm', 'FGM', 'field_goals_made'), component('fga', 'FGA', 'field_goals_attempted'),
  component('ftm', 'FTM', 'free_throws_made'), component('fta', 'FTA', 'free_throws_attempted'),
  component('dd', 'Double-doubles', 'double_doubles'), component('3pa', '3PA', 'three_point_attempted'),
  ratio('nba_3p_pct', '3P%', 'three_point_made', 'three_point_attempted')]
const extraNhl = [component('g_sv', 'Saves'), component('g_sa', 'Shots against'), component('g_toi', 'Goalie minutes'),
  component('g_ga', 'Goals against', 'g_ga', 'lower'), component('g_start', 'Goalie starts'),
  component('g_loss', 'Goalie losses', 'g_loss', 'lower'), component('g_otl', 'Overtime losses', 'g_otl', 'lower'),
  component('pts', 'Points'), component('fow', 'Faceoffs won'), component('fol', 'Faceoffs lost', 'fol', 'lower'), component('shp', 'Short-handed points'),
  component('tk', 'Takeaways'), component('stp', 'Special Teams Points'), ratio('nhl_sh_pct', 'Shooting %', 'g', 'sog'),
  ratio('nhl_skater_toi_per_game', 'Time On Ice Per Game', 'skater_toi', 'skater_gp'),
  component('skater_gp', 'Skater Games Played'), component('skater_toi', 'Skater Minutes Played')]
const nhlAliases = { saves: 'g_sv', shotsagainst: 'g_sa', shotsagainstgoalies: 'g_sa', goalietimeonice: 'g_toi',
  goalieminutes: 'g_toi', goalsagainst: 'g_ga', goaliestarts: 'g_start', goalieappearances: 'g_start', goaltenderappearances: 'g_start' }
Object.assign(aliases.NHL!, nhlAliases)

function definition(sport: string, label: string) {
  const key = nameKey(label)
  const catalog = [...keyed(sport), ...(sport === 'NBA' ? extraNba : sport === 'NHL' ? extraNhl : extraMlb)]
  const alias = aliases[sport]?.[key]
  return catalog.find((entry) => entry.id === alias || nameKey(entry.id) === key ||
    // Plus/minus contains only punctuation. Accept its explicit label.
    (key ? nameKey(entry.label) === key : sport === 'NHL' && label === '+/-' && entry.id === 'nhl_pm'))
}

type Stat = { sourceId: string; definition: CategoryDefinition; active: boolean; aliases?: string[] }
type Composite = { sourceId: string; numerator: string; denominator: string }
const yahooComposites: Record<string, [string, string]> = {
  hab: ['h', 'ab'], hitsatbats: ['h', 'ab'], hitsatbat: ['h', 'ab'],
  fgma: ['field_goals_made', 'field_goals_attempted'], fieldgoalsmadeattempted: ['field_goals_made', 'field_goals_attempted'],
  ftma: ['free_throws_made', 'free_throws_attempted'], freethrowsmadeattempted: ['free_throws_made', 'free_throws_attempted'],
  svsa: ['g_sv', 'g_sa'], savesshotsagainst: ['g_sv', 'g_sa'],
}
type League = { sport: string; platform: string; settings: unknown }
export type ImportedCategoryRules = { sport: string; mode: 'roto' | 'most' | 'each'; stats: Stat[]; categories: CategoryDefinition[]; composites: Composite[] }

function sourceRows(league: League) {
  const settings = categoryRecord(league.settings)
  const yahoo = yahooImportSettings(settings)
  const espn = categoryRecord(categoryRecord(settings.espn_settings).scoringSettings)
  const fantrax = categoryRecord(categoryRecord(settings.fantrax_settings).scoringSystem)
  const list = (value: unknown) => Array.isArray(value) ? value : Object.entries(categoryRecord(value))
    .filter(([key]) => /^\d+$/.test(key)).map(([, entry]) => entry)
  if (league.platform === 'yahoo') return { type: yahoo.scoring_type, rows: list(categoryRecord(yahoo.stat_categories).stats).map((entry) => {
    const stat = categoryRecord(entry).stat ?? entry
    const row = Array.isArray(stat) ? Object.assign({}, ...stat.map(categoryRecord)) as Record<string, unknown> : categoryRecord(stat)
    return { id: row.stat_id, labels: [row.display_name, row.name], active: ![0, '0', false, 'false'].includes(row.enabled as never) &&
      ![1, '1', true, 'true'].includes(row.is_only_display_stat as never), reverse: null, weight: undefined }
  }) }
  if (league.platform === 'espn') return { type: espn.scoringType, rows: list(espn.scoringItems).map((entry) => {
    const row = categoryRecord(entry)
    return { id: row.statId, labels: [row.abbreviation, row.name], active: true,
      reverse: typeof row.isReverseItem === 'boolean' ? row.isReverseItem : null, weight: undefined }
  }) }
  const settingsRows = list(fantrax.scoringCategorySettings).flatMap((group) => list(categoryRecord(group).configs))
  return { type: fantrax.type, rows: (settingsRows.length ? settingsRows : list(fantrax.categories ?? fantrax.scoringCategories)).map((entry) => {
    const row = categoryRecord(entry)
    const cat = categoryRecord(row.scoringCategory ?? row.category ?? row)
    const direction = row.lowerIsBetter ?? cat.lowerIsBetter
    return { id: cat.id ?? cat.categoryId ?? cat.name ?? cat.abbreviation, labels: [cat.shortName ?? cat.abbreviation, cat.name],
      active: row.enabled !== false && row.active !== false, reverse: typeof direction === 'boolean' ? direction : null, weight: row.weight }
  }) }
}

export function readImportedCategoryRules(league: League): { value: ImportedCategoryRules; missing?: never } | { missing: string[]; value?: never } {
  if (!['MLB', 'NBA', 'NHL'].includes(league.sport) || !['yahoo', 'espn', 'fantrax'].includes(league.platform)) return { missing: ['category scoring format'] }
  const { type, rows } = sourceRows(league)
  const mode = ['roto', 'ROTO', 'ROTISSERIE'].includes(String(type)) ? 'roto'
    : ['headone', 'H2H_MOST_CATEGORIES', 'HEAD_TO_HEAD_ROTI_SINGLE_WIN'].includes(String(type)) ? 'most'
    : ['head', 'H2H_CATEGORY', 'H2H_EACH_CATEGORY', 'HEAD_TO_HEAD_ROTI_MULTI_WIN'].includes(String(type)) ? 'each' : null
  if (!mode || !rows.some((row) => row.active) || rows.length > 100) return { missing: ['scored category list and category standings format'] }
  const stats: Stat[] = []
  const composites: Composite[] = []
  const missing: string[] = []
  for (const row of rows) {
    const sourceId = String(row.id ?? '').trim()
    const sport = league.sport
    const labels = row.labels.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    const composite = league.platform === 'yahoo' ? labels.map((label) => yahooComposites[nameKey(label)]).find(Boolean) : undefined
    if (composite && sourceId) {
      composites.push({ sourceId, numerator: composite[0], denominator: composite[1] })
      continue
    }
    const espnKey = league.platform !== 'espn' ? undefined : sport === 'MLB'
      ? ESPN_MLB_CATEGORY_KEYS[Number(sourceId)] ?? ({ 0: 'ab', 1: 'h', 17: 'obp', 49: 'k9', 82: 'kbb' } as Record<number,string>)[Number(sourceId)]
        ?? ESPN_MLB_POINT_KEYS[Number(sourceId)] : ESPN_DAILY_CATEGORY_KEYS[sport]?.[Number(sourceId)]
    // Yahoo can use the same abbreviation for batting and pitching. Prefer the full stat name.
    const lookup = (league.platform === 'yahoo' ? [...labels].reverse() : labels).flatMap((label) => definition(sport, label) ?? [])[0]
      ?? (espnKey ? definition(sport, espnKey) : undefined)
    if (!lookup || !sourceId || stats.some((entry) => entry.sourceId === sourceId)) {
      if (row.active) missing.push((labels[0] ?? sourceId) || 'unnamed category')
      continue
    }
    const weight = mode === 'roto' && row.weight != null ? number(row.weight) : 1
    if (weight == null || weight < 0 || weight > 100) {
      if (row.active) missing.push((labels[0] || sourceId) + ' category weight')
      continue
    }
    stats.push({ sourceId, active: row.active && weight !== 0, ...(league.platform === 'fantrax' ? { aliases: labels } : {}), definition: { ...lookup,
      direction: row.reverse == null ? lookup.direction : row.reverse ? 'lower' : 'higher',
      ...(weight === 1 ? {} : { rotisserieWeight: weight }) } })
  }
  const categories = stats.filter((entry) => entry.active).map((entry) => entry.definition)
  if (new Set(categories.map(({ id }) => id)).size !== categories.length) missing.push('ambiguous category IDs')
  return missing.length || !categories.length ? { missing: missing.length ? missing : ['scored category list'] }
    : { value: { sport: league.sport, mode, stats, categories, composites } }
}

export const categoryComponentKeys = (definition: CategoryDefinition) => definition.computation.kind === 'sum'
  ? [definition.computation.statKey] : [definition.computation.numeratorStatKey,
    definition.computation.denominatorStatKey, ...definition.computation.additionalNumeratorStatKeys ?? []]

/** Counting components can be summed across periods. Displayed percentages can only compare a single period. */
function importedCategoryStat(raw: Record<string, unknown>, stat: Stat) {
  return [stat.sourceId, ...(stat.aliases ?? [])].map((id) => number(raw[id])).find((value) => value != null) ?? null
}

export function importedFantraxRegularTies(league: League, rules: ImportedCategoryRules) {
  if (league.platform !== 'fantrax') return undefined
  const raw = categoryRecord(categoryRecord(categoryRecord(league.settings).fantrax_settings).categoryRulesSummary).matchupCategories
  if (!Array.isArray(raw) || raw.length > 40 || raw.some((name) => typeof name !== 'string')) return null
  const categories = raw.map((name) => rules.categories.find(({ id }) => definition(league.sport, name)?.id === id))
  return categories.every((category): category is CategoryDefinition => Boolean(category)) ? categories : null
}

function fantraxShotAttempts(made: number | undefined, rate: number | null) {
  if (made == null || !Number.isSafeInteger(made) || made <= 0 || rate == null || rate <= 0 || rate > 1) return null
  return fantraxIntegerDenominator(made, rate, made)
}

// A displayed rate only identifies a denominator when exactly one integer fits the provider’s precision.
function fantraxIntegerDenominator(numerator: number, rate: number, minimum: number) {
  const precision = 0.000001
  if (rate <= precision) return null
  const least = Math.max(minimum, Math.ceil(numerator / (rate + precision)))
  const most = Math.floor(numerator / (rate - precision))
  return least === most && Number.isSafeInteger(least) ? least : null
}

export function importedCategoryComponents(raw: Record<string, unknown>, rules: ImportedCategoryRules, provider: string) {
  const result: TeamStatTotals = {}
  for (const stat of rules.stats) {
    const { sourceId, definition } = stat
    const value = importedCategoryStat(raw, stat)
    if (value != null && definition.computation.kind === 'sum') result[definition.computation.statKey] = value
    if (provider === 'espn' && raw[sourceId + '.ineligible'] === 1) result['ineligible_' + definition.id] = 1
  }
  if (provider === 'fantrax' && rules.sport === 'NBA') for (const stat of rules.stats) {
    const { definition } = stat
    const computation = definition.computation
    if (!['nba_fg_pct', 'nba_ft_pct', 'nba_3p_pct'].includes(definition.id) || computation.kind !== 'ratio' ||
      Number.isFinite(result[computation.denominatorStatKey])) continue
    const attempts = fantraxShotAttempts(result[computation.numeratorStatKey], importedCategoryStat(raw, stat))
    if (attempts !== null) result[computation.denominatorStatKey] = attempts
  }
  if (provider === 'fantrax' && rules.sport === 'NHL') {
    const saveRate = rules.stats.find(({ definition }) => definition.id === 'nhl_sv_pct')
    const gaa = rules.stats.find(({ definition }) => definition.id === 'nhl_gaa')
    const shots = saveRate ? fantraxShotAttempts(result.g_sv, importedCategoryStat(raw, saveRate)) : null
    if (shots != null && (result.g_sa == null || result.g_sa === shots) &&
      (result.g_ga == null || result.g_ga === shots - result.g_sv)) {
      result.g_sa ??= shots
      result.g_ga ??= shots - result.g_sv
    }
    const gaaRate = gaa ? importedCategoryStat(raw, gaa) : null
    if (gaaRate != null && Number.isSafeInteger(result.g_ga) && result.g_ga > 0 && result.g_toi == null) {
      const seconds = fantraxIntegerDenominator(3600 * result.g_ga, gaaRate, 1)
      if (seconds != null) result.g_toi = seconds / 60
    }
  }
  for (const { sourceId, numerator, denominator } of rules.composites) {
    const made = number(raw[sourceId + '.made'])
    const attempts = number(raw[sourceId + '.attempts'])
    if (made != null && attempts != null && made >= 0 && made <= attempts) {
      result[numerator] ??= made
      result[denominator] ??= attempts
    }
  }
  if (provider === 'espn') {
    const tie = espnCategoryTieInput(rules.sport, raw)
    if (tie !== null) result.espn_tie_stat = tie
  }
  if (provider === 'espn' && rules.sport === 'MLB') {
    for (const [id, key] of Object.entries({ 0: 'ab', 1: 'h', 10: 'bb', 12: 'hbp', 13: 'sf', 34: 'outs', 37: 'p_h', 39: 'p_bb', 45: 'er', 48: 'so' })) {
      const value = number(raw[id])
      if (value != null) result[key] = value
    }
  }
  if (provider === 'espn' && rules.sport === 'NBA') {
    for (const [id, key] of Object.entries({ 13: 'field_goals_made', 14: 'field_goals_attempted', 15: 'free_throws_made',
      16: 'free_throws_attempted', 17: 'three_point_made', 18: 'three_point_attempted' })) {
      const value = number(raw[id])
      if (value != null) result[key] = value
    }
  }
  if (provider === 'espn' && rules.sport === 'NHL') {
    for (const [id, key] of Object.entries({ 0: 'g_start', 3: 'g_sa', 4: 'g_ga', 6: 'g_sv', 8: 'g_toi' })) {
      const value = number(raw[id])
      if (value != null) result[key] = id === '8' ? value / 60 : value
    }
  }
  if (provider === 'yahoo' && rules.sport === 'MLB' && result.outs == null && Number.isFinite(result.ip)) {
    const innings = Math.trunc(result.ip)
    const partial = Math.round((result.ip - innings) * 10)
    if (partial >= 0 && partial <= 2 && Math.abs(result.ip - (innings + partial / 10)) < 0.00001) result.outs = innings * 3 + partial
  }
  if (['h', 'ab', 'bb', 'hbp', 'sf'].every((key) => Number.isFinite(result[key]))) {
    result.obp_times_on_base = result.h + result.bb + result.hbp
    result.obp_opportunities = result.ab + result.bb + result.hbp + result.sf
  }
  const missing = rules.categories.filter((category) => categoryComponentKeys(category).some((key) => !Number.isFinite(result[key])))
  return { totals: result, missing: missing.map(({ label }) => label) }
}

function espnCategoryTieInput(sport: string, raw: Record<string, unknown>) {
  // Keep the stat by its provider ID so a non-scoring category can break an ESPN matchup tie.
  return sport === 'MLB' ? number(raw['0']) : null
}

export function importedEspnCategoryTie(league: League, rules: ImportedCategoryRules) {
  const { mode } = rules
  if (league.platform !== 'espn') return undefined
  const raw = categoryRecord(categoryRecord(categoryRecord(league.settings).espn_settings).scoringSettings)
  if (raw.matchupTieRule === 'NONE') return undefined
  if (raw.matchupTieRule === 'HOME_TEAM') return { home: true as const }
  if (raw.matchupTieRule === 'STAT_POINTS' && mode === 'each') return undefined
  if (raw.matchupTieRule === 'STAT_POINTS') {
    if (league.sport === 'MLB' && raw.matchupTieRuleBy === 0) return { stat: 'espn_tie_stat', lowerWins: false }
    const stat = rules.stats.find((row) => row.active && row.sourceId === String(raw.matchupTieRuleBy))
    if (stat) return { categoryId: stat.definition.id }
  }
  return false as const
}

export function importedEspnCategoryMinimum(league: League, rules: ImportedCategoryRules) {
  if (league.platform !== 'espn' || rules.mode === 'roto') return undefined
  const espn = categoryRecord(categoryRecord(league.settings).espn_settings)
  const configured = categoryRecord(categoryRecord(espn.scoringSettings).statQualificationMinimum)
  if (!configured.limitValue) return undefined
  if (league.sport === 'NHL') {
    const count = number(configured.limitValue)
    if (configured.statId !== 0 || count == null || !Number.isInteger(count) || count < 1) return null
    const affected = new Set(['2', '4', '5', '9', '10', '11', '12'])
    const categories = rules.stats.filter((stat) => stat.active && affected.has(stat.sourceId)).map((stat) => stat.definition.id)
    return categories.length ? { stat: 'g_start', count, categories, scope: 'matchup' as const } : undefined
  }
  if (league.sport !== 'MLB') return null
  const minimum = categoryRecord(espn.categoryPitchingQualification)
  const count = number(minimum.outs)
  if (configured.statId !== 34 || count == null || count !== configured.limitValue || !Array.isArray(minimum.categories)) return null
  const categories = rules.stats.filter((stat) => stat.active && (minimum.categories as unknown[]).includes(stat.sourceId)).map((stat) => stat.definition.id)
  return categories.length ? { stat: 'outs', count, categories, scope: 'matchup' as const } : null
}

export function importedYahooCategoryMinimum(league: League, rules: ImportedCategoryRules) {
  if (league.platform !== 'yahoo' || rules.mode === 'roto') return undefined
  const raw = yahooImportSettings(league.settings)
  const mlb = league.sport === 'MLB'
  const nhl = league.sport === 'NHL'
  if (!mlb && !nhl) return undefined
  const pitching = new Set(['w', 'sv', 'k', 'era', 'whip', 'hld', 'qs', 'l', 'k9', 'kbb', 'p_h', 'p_bb', 'er', 'ip', 'outs'])
  const goalie = new Set(['nhl_w', 'nhl_gaa', 'nhl_sv_pct', 'nhl_so', 'g_sv', 'g_sa', 'g_toi', 'g_ga', 'g_start'])
  const categories = rules.categories.map(({ id }) => id).filter((id) => (mlb ? pitching : goalie).has(id))
  if (!categories.length) return undefined
  const value = mlb ? raw.min_innings_pitched : raw.min_goalie_appearances ?? raw.min_goalie_starts
  const minimum = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < 0) return null
  return minimum > 0 ? { stat: mlb ? 'outs' : 'g_start', count: minimum * (mlb ? 3 : 1), categories } : undefined
}

export function importedCategoryMinimum(league: League, rules: ImportedCategoryRules) {
  if (league.platform === 'yahoo') return importedYahooCategoryMinimum(league, rules)
  if (league.platform === 'espn') return importedEspnCategoryMinimum(league, rules)
  if (league.platform !== 'fantrax' || league.sport !== 'NHL' || rules.mode === 'roto') return undefined
  const host = categoryRecord(categoryRecord(categoryRecord(league.settings).fantrax_settings).categoryRulesSummary)
  const minimum = categoryRecord(host.minimum)
  if (host.lineupLimitsKnown !== true) return null
  if (!host.minimum) return undefined
  const count = number(minimum.count)
  const required = minimum.categories
  if (minimum.scope !== 'matchup' || minimum.stat !== 'g_start' || count == null ||
    !Number.isSafeInteger(count) || count < 1 || !Array.isArray(required)) return null
  const categories = rules.categories.map(({ id }) => id).filter((id) => required.includes(id))
  return categories.length ? { stat: 'g_start', count, categories, scope: 'matchup' as const } : undefined
}

export function importedCategoryDisplayTotals(raw: Record<string, unknown>, rules: ImportedCategoryRules): TeamStatTotals | null {
  const totals: TeamStatTotals = {}
  for (const stat of rules.stats) {
    const { sourceId, definition, active } = stat
    if (!active) continue
    const value = importedCategoryStat(raw, stat)
    if (value == null) return null
    totals[definition.id] = value
    if (raw[sourceId + '.ineligible'] === 1) totals['ineligible_' + definition.id] = 1
  }
  const tie = rules.sport === 'MLB' ? number(raw['0']) : null
  if (tie != null) totals.espn_tie_stat = tie
  return totals
}
