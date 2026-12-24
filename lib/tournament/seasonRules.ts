import { z } from 'zod'
import { getDefaultScoringTemplate, SCORING_DEFAULTS_REGISTRY_VERSION } from '@/lib/scoring-defaults/ScoringDefaultsRegistry'
import { MAX_FAAB_BUDGET } from '@/lib/waiver-wire/faabBudgetLimit'
import type { SeasonBlueprint } from './seasonBlueprint'
import { KBI_FORMAT } from './seasonKbi'
import { MLB_TOURNAMENT_STAT_KEYS } from './seasonMlbStats'
import { DAILY_REDRAFT_ROSTER_LAYOUTS } from '@/lib/sportConfig/dailySportRedraftRoster'
import { MLB_OFFICIAL_SCORER_CORRECTION_HOURS } from '@/lib/scoring-runtime/mlbStatNormalization'
import { NCAAF_ROSTER_TEMPLATES } from '@/lib/ncaaf-roster/NcaafRosterTemplates'
import { resolveSoccerRosterTemplate } from '@/lib/soccer-roster/SoccerRosterTemplates'

export const NHL_TOURNAMENT_STAT_KEYS: Readonly<Record<string, string>> = {
  goal: 'g', assist: 'a', shot_on_goal: 'sog', blocked_shot: 'blks',
  power_play_point: 'ppp', short_handed_point: 'shp',
  save: 'g_sv', goal_allowed: 'g_ga', win: 'g_win', loss: 'g_loss', shutout: 'g_so',
}

export const NCAAB_TOURNAMENT_STAT_KEYS: Readonly<Record<string, string>> = {
  points: 'pts', rebounds: 'reb', assists: 'ast', steals: 'stl',
  blocks: 'blk', turnovers: 'to', three_pointers_made: 'threes',
}

export const NCAAF_TOURNAMENT_STAT_KEYS: Readonly<Record<string, string>> = {
  passing_yards: 'pass_yds', passing_td: 'pass_td', interception: 'pass_int',
  rushing_yards: 'rush_yds', rushing_td: 'rush_td', receptions: 'rec',
  receiving_yards: 'rec_yds', receiving_td: 'rec_td', fumble_lost: 'fum_lost',
  passing_2pt: 'pass_2pt', rushing_2pt: 'rush_2pt', receiving_2pt: 'rec_2pt',
  pat_made: 'xp_made', fg_made: 'fg_made',
}

const { BN: ncaafBench, IR: ncaafIr, ...ncaafStarters } = NCAAF_ROSTER_TEMPLATES.find(template => template.key === 'redraft')!.slots
// Goals conceded and goalkeeper saves are counted once. Unmeasured events stay out of the frozen rules.
export const SOCCER_TOURNAMENT_STAT_KEYS: Readonly<Record<string, string | readonly string[]>> = {
  goal: 'goals', assist: 'assists', shot_on_target: 'shots_on_target', shot: 'shots',
  clean_sheet: ['clean_sheet_gk', 'clean_sheet_def'], goal_conceded: 'gk_goals_against',
  save: 'saves', penalty_save: 'pen_save', penalty_miss: 'pen_miss',
  yellow_card: 'yellow_card', red_card: 'red_card', minutes_played: 'minutes_played',
}

const { BN: soccerBench, ...soccerStarters } = resolveSoccerRosterTemplate('tournament').slots
export const SOCCER_TOURNAMENT_ROSTER_SIZE = Object.values(soccerStarters).reduce((count, slots) => count + slots, soccerBench!)
const BASKETBALL_STARTERS = { PG: 1, SG: 1, SF: 1, PF: 1, C: 1, G: 1, F: 1, UTIL: 1 }
const DEFAULT_STARTERS = {
  NFL: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DST: 1 },
  NBA: BASKETBALL_STARTERS,
  NCAAB: BASKETBALL_STARTERS,
  NCAAF: ncaafStarters,
  SOCCER: soccerStarters,
  MLB: { C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: 2, UTIL: 1, P: 3 },
  NHL: Object.fromEntries(DAILY_REDRAFT_ROSTER_LAYOUTS.NHL.starters.map(slot => [slot.key, slot.count])),
}
const ALLOWED_STARTERS = {
  NFL: [...Object.keys(DEFAULT_STARTERS.NFL), 'SUPERFLEX'],
  NBA: Object.keys(BASKETBALL_STARTERS),
  NCAAB: Object.keys(BASKETBALL_STARTERS),
  NCAAF: [...Object.keys(ncaafStarters), 'SUPERFLEX'],
  SOCCER: Object.keys(soccerStarters),
  MLB: [...Object.keys(DEFAULT_STARTERS.MLB), 'SP', 'RP'],
  NHL: Object.keys(DEFAULT_STARTERS.NHL),
}
const instant = z.union([z.literal(''), z.string().datetime({ offset: true })])
const draftWindow = z.object({ stage: z.number().int().min(1).max(3), startsAt: instant, completeBy: instant })
const draftOverride = z.discriminatedUnion('scope', [
  draftWindow.extend({ scope: z.literal('division'), target: z.string().trim().min(1).max(40) }),
  draftWindow.extend({ scope: z.literal('league'), target: z.string().regex(/^stage-[1-3]-league-[1-9][0-9]?$/) }),
])
export const seasonRulesSchema = z.object({
  version: z.literal(1),
  sport: z.enum(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAB', 'NCAAF', 'SOCCER']),
  scoringPreset: z.enum(['ppr', 'half_ppr', 'standard', 'nba_points']),
  scoringSourceVersion: z.string().min(1).max(80),
  weights: z.array(z.object({ statKey: z.string().min(1).max(80), points: z.number().finite().min(-100).max(100) })).min(1).max(300),
  starters: z.array(z.object({ position: z.string().min(1).max(20), count: z.number().int().min(0).max(10) })).min(1).max(12),
  bench: z.number().int().min(0).max(19),
  ir: z.number().int().min(0).max(5),
  draftPolicy: z.object({ version: z.literal(1), openingOrder: z.enum(['audited_shuffle', 'shuffle_within_signup_groups']), laterOrder: z.literal('previous_seed'), autodraft: z.literal('best_available_legal'), pickClockSeconds: z.number().int().min(10).max(300), auctionBudget: z.number().int().min(10).max(1000), nominationClockSeconds: z.number().int().min(10).max(120), bidExtensionSeconds: z.number().int().min(5).max(60), minimumBid: z.literal(1) }).optional(),
  transactionPolicy: z.object({
    version: z.literal(1), irEligibleStatuses: z.array(z.enum(['IR', 'OUT', 'INJURED'])).min(1).max(3),
    ineligibleIr: z.literal('block_adds_until_corrected'), waiverInitialPriority: z.literal('reverse_draft_order'),
    waiverTie: z.literal('rolling_priority'), zeroDollarBids: z.boolean(),
    resetBudgetAndPriorityEachDraft: z.literal(true), finalTrades: z.literal(false),
  }).optional(),
  lineupLock: z.enum(['individual_game', 'period_start']),
  leagueMedian: z.boolean().optional(),
  soccerCompetition: z.enum(['EPL', 'LALIGA', 'SERIEA']).optional(),
  nbaGames: z.object({ mode: z.enum(['capped_starts', 'all_scheduled']), startsPerPeriod: z.number().int().min(1).max(100), shortPeriods: z.enum(['same_cap', 'prorate_by_days']) }),
  waivers: z.object({ mode: z.enum(['faab', 'rolling_priority']), budget: z.number().int().min(0).max(MAX_FAAB_BUDGET), processingHourUtc: z.number().int().min(0).max(23), holdHours: z.number().int().min(0).max(72) }),
  tradeDeadlineHoursBeforeCut: z.number().int().min(1).max(168),
  tradeReviewHours: z.number().int().min(0).max(72),
  correctionHours: z.number().int().min(1).max(168),
  postponements: z.literal('actual_game_start_period'),
  unresolvedTies: z.literal('audited_commissioner_resolution'),
  finalRosterRelease: z.literal(false),
  calendar: z.object({
    timezone: z.string().min(1).max(80).refine(value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false } }, 'Choose a valid IANA time zone.'),
    seasonLabel: z.string().trim().max(40),
    sourceUrl: z.union([z.literal(''), z.string().url().max(500)]),
    regularSeasonStartsAt: instant,
    regularSeasonEndsAt: instant,
    scheduleReviewed: z.boolean(),
    periods: z.array(z.object({ number: z.number().int().min(1).max(30), startsAt: instant, endsAt: instant, finalizesAt: instant })).max(30),
    drafts: z.array(draftWindow).max(3),
    // An explicit list opts in to room deadlines. Preserve older published calendars that omit it.
    draftOverrides: z.array(draftOverride).max(80).optional(),
  }),
})
export type SeasonRules = z.infer<typeof seasonRulesSchema>
export type SeasonDraftOverride = z.infer<typeof draftOverride>

export function resolveSeasonDraftWindow(calendar: SeasonRules['calendar'], stage: number, league: { key: string; division: string | null }) {
  const overrides = calendar.draftOverrides?.filter(row => row.stage === stage)
  return overrides?.find(row => row.scope === 'league' && row.target === league.key)
    ?? overrides?.find(row => row.scope === 'division' && row.target === league.division)
    ?? calendar.drafts.find(row => row.stage === stage)
}

export const SEASON_DRAFT_DEADLINE_POLICY = 'If any league misses its draft deadline, scoring stays locked for the whole stage pending commissioner review.'

function tournamentStatKeys(sport: SeasonBlueprint['sport']) {
  if (sport === 'MLB') return MLB_TOURNAMENT_STAT_KEYS
  if (sport === 'NHL') return NHL_TOURNAMENT_STAT_KEYS
  if (sport === 'NCAAB') return NCAAB_TOURNAMENT_STAT_KEYS
  if (sport === 'NCAAF') return NCAAF_TOURNAMENT_STAT_KEYS
  if (sport === 'SOCCER') return SOCCER_TOURNAMENT_STAT_KEYS
  return null
}

/** Snapshot defaults into the saved plan; future registry changes cannot silently alter its rules. */
export function defaultSeasonRules(sport: SeasonBlueprint['sport'], preset: SeasonBlueprint['scoring']): SeasonRules {
  const template = getDefaultScoringTemplate(sport, preset === 'nba_points' ? 'points' : preset === 'half_ppr' ? 'half_ppr' : preset)
  const statKeys = tournamentStatKeys(sport)
  return {
    version: 1, sport, scoringPreset: preset, scoringSourceVersion: SCORING_DEFAULTS_REGISTRY_VERSION,
    weights: template.rules.filter(r => r.enabled && (!statKeys || Object.hasOwn(statKeys, r.statKey))).map(r => ({ statKey: r.statKey, points: r.pointsValue * r.multiplier })),
    starters: Object.entries(DEFAULT_STARTERS[sport]).map(([position, count]) => ({ position, count })),
    draftPolicy: { version: 1, openingOrder: 'audited_shuffle', laterOrder: 'previous_seed', autodraft: 'best_available_legal', pickClockSeconds: 90, auctionBudget: 200, nominationClockSeconds: 30, bidExtensionSeconds: 10, minimumBid: 1 },
    transactionPolicy: { version: 1, irEligibleStatuses: sport === 'NBA' ? ['OUT', 'INJURED'] : ['IR', 'OUT'], ineligibleIr: 'block_adds_until_corrected', waiverInitialPriority: 'reverse_draft_order', waiverTie: 'rolling_priority', zeroDollarBids: true, resetBudgetAndPriorityEachDraft: true, finalTrades: false },
    bench: { NBA: 4, NCAAB: 4, NCAAF: ncaafBench!, SOCCER: soccerBench!, NFL: 6, MLB: 5, NHL: DAILY_REDRAFT_ROSTER_LAYOUTS.NHL.benchSlots }[sport],
    ir: sport === 'NCAAF' ? ncaafIr! : sport === 'SOCCER' ? 0 : 2,
    lineupLock: sport === 'NCAAB' || sport === 'NCAAF' || sport === 'SOCCER' ? 'period_start' : 'individual_game',
    ...(sport === 'SOCCER' ? { soccerCompetition: 'EPL' as const } : {}),
    nbaGames: { mode: 'capped_starts', startsPerPeriod: 40, shortPeriods: 'prorate_by_days' },
    waivers: { mode: 'faab', budget: 100, processingHourUtc: 8, holdHours: 24 },
    tradeDeadlineHoursBeforeCut: 48, tradeReviewHours: 24, correctionHours: 24,
    postponements: 'actual_game_start_period', unresolvedTies: 'audited_commissioner_resolution', finalRosterRelease: false,
    calendar: { timezone: 'America/New_York', seasonLabel: '', sourceUrl: '', regularSeasonStartsAt: '', regularSeasonEndsAt: '', scheduleReviewed: false, periods: [], drafts: [], draftOverrides: [] },
  }
}

/** Configuration readiness only; provider coverage and execution services have separate launch gates. */
export function assessSeasonRules(config: SeasonBlueprint) {
  const blockers: string[] = []
  const r = config.rules
  if (!r) return { ready: false, blockers: ['Add playing rules and a dated season calendar.'] }
  const add = (condition: boolean, message: string) => { if (condition) blockers.push(message) }
  add(r.sport !== config.sport || r.scoringPreset !== config.scoring, 'Refresh the playing rules for the selected sport and scoring preset.')
  add(config.sport === 'MLB' && r.correctionHours < MLB_OFFICIAL_SCORER_CORRECTION_HOURS, 'MLB tournament scoring requires at least 24 hours for official scorer corrections.')
  add(!r.draftPolicy, 'Add draft order, clocks and auction terms before publication.')
  add(config.draftType === 'auction' && !!r.draftPolicy && r.draftPolicy.auctionBudget < config.rosterSize, 'Auction budget must cover at least one dollar per drafted roster spot.')
  add(!r.transactionPolicy, 'Add the IR and waiver transaction policy before publishing or opening registration.')
  add(!!r.transactionPolicy && new Set(r.transactionPolicy.irEligibleStatuses).size !== r.transactionPolicy.irEligibleStatuses.length, 'IR eligibility statuses must be unique.')
  add(config.sport === 'NCAAB' && r.lineupLock !== 'period_start', 'The college basketball tournament rehearsal uses period-start lineups.')
  add(config.sport === 'NCAAF' && r.lineupLock !== 'period_start', 'The college football tournament rehearsal uses period-start lineups.')
  add(config.sport === 'SOCCER' && (!r.soccerCompetition || r.lineupLock !== 'period_start'), 'Choose one soccer competition and use period-start lineups for the rehearsal.')
  const sportStatKeys = tournamentStatKeys(config.sport)
  const allowedStats = new Set(sportStatKeys ? Object.keys(sportStatKeys)
    : getDefaultScoringTemplate(config.sport, config.scoring === 'nba_points' ? 'points' : config.scoring).rules.map(s => s.statKey))
  add(new Set(r.weights.map(s => s.statKey)).size !== r.weights.length || r.weights.some(s => !allowedStats.has(s.statKey)), 'Scoring must contain distinct supported stat keys.')
  add(!r.weights.some(s => s.points !== 0), 'Enable at least one nonzero scoring weight.')
  const allowedSlots = ALLOWED_STARTERS[config.sport]
  add(new Set(r.starters.map(s => s.position)).size !== r.starters.length || r.starters.some(s => !allowedSlots.includes(s.position)), 'Starter positions must be distinct and supported by this sport.')
  const starters = r.starters.reduce((sum, s) => sum + s.count, 0)
  add(starters < 1 || starters + r.bench !== config.rosterSize, 'Starters plus bench must equal total drafted roster slots. IR slots are additional.')
  add(r.waivers.mode === 'faab' && r.waivers.budget === 0, 'FAAB requires a positive budget.')
  add(config.trades && r.tradeReviewHours >= r.tradeDeadlineHoursBeforeCut, 'The trade deadline must leave time for review before each cut.')
  const c = r.calendar
  add(!c.seasonLabel || !c.sourceUrl || !c.scheduleReviewed, 'Add a season label and schedule source, then confirm the scoring calendar has been reviewed against actual games.')
  const ms = (value: string) => value ? Date.parse(value) : NaN
  const seasonStart = ms(c.regularSeasonStartsAt), seasonEnd = ms(c.regularSeasonEndsAt)
  add(!Number.isFinite(seasonStart) || !Number.isFinite(seasonEnd) || seasonStart >= seasonEnd, 'Set valid regular-season start and end timestamps.')
  const expected = Array.from({ length: config.finalWeek - config.startWeek + 1 }, (_, i) => config.startWeek + i)
  add(c.periods.length !== expected.length || new Set(c.periods.map(p => p.number)).size !== c.periods.length || expected.some(n => !c.periods.some(p => p.number === n)), 'Provide exactly one dated window for every configured scoring period.')
  const periods = [...c.periods].sort((a, b) => a.number - b.number)
  periods.forEach((p, i) => {
    const start = ms(p.startsAt), end = ms(p.endsAt), finalize = ms(p.finalizesAt)
    add(!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(finalize) || start >= end || finalize - end < r.correctionHours * 3600000, `Period ${p.number}: set start, end and finalization with the full correction window.`)
    add(start < seasonStart || end > seasonEnd, `Period ${p.number}: scoring must stay inside the regular season.`)
    add(config.competition?.format !== KBI_FORMAT && p.number > config.secondCutWeek + 1 && i > 0 && start < ms(periods[i - 1]!.finalizesAt), `Period ${p.number}: the prior bracket result must finalize before the next matchup begins.`)
    add(i > 0 && start < ms(periods[i - 1]!.endsAt), `Period ${p.number}: scoring windows cannot overlap.`)
  })
  add(c.drafts.length !== 3 || new Set(c.drafts.map(d => d.stage)).size !== 3, 'Schedule one draft window for each of the three stages.')
  const windows = [
    ...c.drafts.map(draft => ({ draft, label: `Stage ${draft.stage}` })),
    ...(c.draftOverrides ?? []).map(draft => ({ draft, label: `Stage ${draft.stage} ${draft.scope} ${draft.target}` })),
  ]
  for (const { draft, label } of windows) {
    const { stage } = draft
    const byeOffset = config.competition?.format === KBI_FORMAT ? 2 : 1
    const first = c.periods.find(p => p.number === (stage === 1 ? config.startWeek : (stage === 2 ? config.firstCutWeek : config.secondCutWeek) + byeOffset))
    const prior = c.periods.find(p => p.number === (stage === 2 ? config.firstCutWeek : config.secondCutWeek))
    const start = ms(draft.startsAt), end = ms(draft.completeBy)
    add(!Number.isFinite(start) || !Number.isFinite(end) || start >= end, `${label}: set a draft start and completion deadline.`)
    add(stage > 1 && (!prior || !Number.isFinite(ms(prior.finalizesAt)) || start < ms(prior.finalizesAt)), `${label}: redraft must start after the previous cut's scores finalize.`)
    add(!first || !Number.isFinite(ms(first.startsAt)) || end + config.redraftBufferHours * 3600000 > ms(first.startsAt), `${label}: draft completion must leave ${config.redraftBufferHours} hours before scoring starts.`)
  }
  return { ready: blockers.length === 0, blockers }
}

/** Half-open scoring windows: a game at the boundary belongs to the next window. */
export function scoringPeriodForGame(rules: SeasonRules, actualStartsAt: string): number | null {
  const time = Date.parse(actualStartsAt)
  const matches = rules.calendar.periods.filter(p => time >= Date.parse(p.startsAt) && time < Date.parse(p.endsAt))
  if (matches.length > 1) throw new Error('Overlapping scoring windows')
  return matches[0]?.number ?? null
}

/** Counted starts are consumed by eligible starters in actual tipoff order; the ingest adapter must enforce this. */
export function nbaStartCap(rules: SeasonRules, periodNumber: number): number | null {
  if (rules.nbaGames.mode === 'all_scheduled') return null
  const period = rules.calendar.periods.find(p => p.number === periodNumber)
  if (!period || !period.startsAt || !period.endsAt) throw new Error('A dated period is required')
  const days = (Date.parse(period.endsAt) - Date.parse(period.startsAt)) / 86400000
  if (days <= 0) throw new Error('Invalid scoring window')
  return rules.nbaGames.shortPeriods === 'same_cap' ? rules.nbaGames.startsPerPeriod : Math.max(1, Math.floor(rules.nbaGames.startsPerPeriod * days / 7))
}
