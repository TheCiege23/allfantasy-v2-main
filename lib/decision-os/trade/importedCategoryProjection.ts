import 'server-only'

import { yahooRosterId } from '@/lib/import-os/collector/importedCategorySnapshots'

import { accumulateTeamTotals, categoryStat, type TeamStatTotals } from '@/lib/category-scoring'
import { applyGamesLimits, parseGamesLimits, type GamesLimits, type LimitLedgerEntry } from '@/lib/redraft/gamesLimits'
import { MLB_PITCHING_STAT_KEYS } from '@/lib/scoring-runtime/mlbStatNormalization'
import { categoryComponentKeys, categoryRecord, importedCategoryComponents, importedCategoryMinimum, readImportedCategoryRules } from './importedCategoryRules'
import { providerTradeNames, yahooImportSettings } from './importedPlayoffRules'
import { readDailyTradeProjections, tradeEasternDay } from './dailyTradeSchedule'
import { valueRotoTrade, type RotoSeasonMinimum } from './rotisserieTradeValue'

type Projection = Parameters<typeof readDailyTradeProjections>[0]
type League = Projection['league']
type Window = { week: number; start: Date; end: Date; kickoff?: { start: number; end: number } }
type Policy = { daily: boolean; limits: GamesLimits | null; seasonOuts: number | null; pitchingOutsPerDay?: number; uploaded?: boolean }
const DAY = 86_400_000
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
const whole = (value: unknown) => typeof value === 'string' && value.trim() ? Number(value) : value
const cap = (value: unknown) => {
  const parsed = whole(value)
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}
const startOfDay = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null
  const day = value.slice(0, 10)
  const result = Date.parse(day + 'T00:00:00Z')
  return Number.isFinite(result) && new Date(result).toISOString().slice(0, 10) === day ? result : null
}

function windowsFor(league: League): Window[] {
  const settings = categoryRecord(league.settings)
  const provider = categoryRecord(settings.fantrax_settings)
  const espn = categoryRecord(settings.espn_settings)
  const rows = settings.category_trade_calendar ?? (league.platform === 'fantrax' ? provider.scoringPeriods : espn.categoryCalendar)
  const uploadedCalendar = categoryRecord(settings.category_trade_upload).calendar
  const supplied = Array.isArray(uploadedCalendar) ? uploadedCalendar : []
  const observed = Array.isArray(rows) ? rows : []
  const hostWeeks = new Set(observed.map((entry) => cap(categoryRecord(entry).week ?? categoryRecord(entry).number)))
  const dates = [...observed, ...supplied.filter((entry) => !hostWeeks.has(cap(categoryRecord(entry).week)))]
  const windows = dates.flatMap((entry): Window[] => {
    const row = categoryRecord(entry)
    const week = cap(row.week ?? row.number)
    if (!week || week > 100) return []
    if (league.platform === 'fantrax' && typeof row.startDate === 'string' && typeof row.endDate === 'string' &&
      row.startDate.includes('T') && row.endDate.includes('T')) {
      const first = Date.parse(row.startDate)
      const last = Date.parse(row.endDate)
      if (!Number.isFinite(first) || !Number.isFinite(last) || last < first || last - first >= 31 * DAY) return []
      return [{ week, start: new Date(tradeEasternDay(new Date(first))), end: new Date(Date.parse(tradeEasternDay(new Date(last))) + DAY),
        kickoff: { start: first, end: last + 1000 } }]
    }
    const start = startOfDay(row.startDay ?? row.startDate)
    const end = startOfDay(row.endDay ?? row.endDate)
    return start != null && end != null && end >= start && end - start < 31 * DAY
      ? [{ week, start: new Date(start), end: new Date(end + DAY) }] : []
  }).sort((a, b) => a.week - b.week)
  return windows.some((row, i) => {
    const previous = windows[i - 1]
    return previous && (row.week === previous.week || (row.kickoff?.start ?? row.start.getTime()) < (previous.kickoff?.end ?? previous.end.getTime()))
  }) ? [] : windows
}

function hostCategoryLineupPolicy(league: League, slots: string[], roto: boolean): Policy | string {
  const settings = categoryRecord(league.settings)
  const normalized = categoryRecord(settings.category_trade_lineup)
  let mode: unknown = normalized.mode
  let rawLimits: unknown = normalized.limits
  let seasonOuts = cap(normalized.seasonPitchingOuts)
  let pitchingOutsPerDay: number | undefined
  if (league.platform === 'yahoo' && mode == null) {
    const raw = yahooImportSettings(settings)
    const cadence = String(raw.roster_type ?? raw.roster_deadline ?? raw.weekly_deadline ?? '').toLowerCase().replace(/[ -]+/g, '_')
    mode = ['date', 'daily', 'intraday', 'daily_today', 'daily_tomorrow'].includes(cadence) ? 'daily'
      : ['week', 'weekly', 'monday'].includes(cadence) ? 'weekly' : null
    const maxGames = cap(raw.max_games_played)
    const maxInnings = cap(raw.max_innings_pitched)
    const minInnings = cap(raw.min_innings_pitched)
    const goalieMin = cap(raw.min_goalie_appearances ?? raw.min_goalie_starts)
    if (roto && maxGames != null && (league.sport !== 'MLB' || maxInnings != null)) {
      const capped = slots.filter((slot) => league.sport !== 'MLB' || !['P', 'SP', 'RP'].includes(slot))
      rawLimits = maxGames ? { gamesPlayedCaps: Object.fromEntries(capped.map((slot) => [slot, maxGames])) } : {}
      if (league.sport === 'MLB' && maxInnings) seasonOuts = maxInnings * 3
    } else if (!roto && (league.sport === 'NBA' || (league.sport === 'MLB' && minInnings != null) ||
      (league.sport === 'NHL' && goalieMin != null))) {
      rawLimits = maxGames ? { gamesPlayedCaps: Object.fromEntries(slots.map((slot) => [slot, maxGames])) } : {}
    }
  }
  if (league.platform === 'fantrax' && mode == null) {
    const source = categoryRecord(categoryRecord(settings.fantrax_settings).categoryRulesSummary)
    const minimum = categoryRecord(source.minimum)
    if (source.lineupLimitsKnown === true && (!source.minimum || (league.sport === 'NHL' &&
      (roto ? minimum.scope !== 'matchup' : minimum.scope === 'matchup')))) {
      mode = source.lineupMode
      rawLimits = {}
    }
  }
  if (league.platform === 'espn' && mode == null) {
    const raw = categoryRecord(settings.espn_settings)
    const roster = categoryRecord(raw.rosterSettings)
    const scoring = categoryRecord(raw.scoringSettings)
    const lock = roster.lineupLocktimeType
    mode = lock === 'INDIVIDUAL_GAME' || lock === 'FIRSTGAME_DAY' ? 'daily' : lock === 'SCORING_PERIOD' ? 'weekly' : null
    const limits = categoryRecord(roster.lineupSlotStatLimits)
    const qualification = categoryRecord(scoring.statQualificationMinimum)
    const categoryMinimum = /CATEGOR/.test(String(scoring.scoringType)) && ['NHL', 'MLB'].includes(league.sport)
    if (Object.hasOwn(roster, 'lineupSlotStatLimits') && Object.keys(limits).length === 0 &&
      (!qualification.limitValue || categoryMinimum)) rawLimits = {}
    const pitcherLimit = categoryRecord(limits['22'])
    if (!roto && mode === 'daily' && league.sport === 'MLB' && Object.keys(limits).length === 1 &&
      pitcherLimit.statId === 34 && typeof pitcherLimit.limitValue === 'number' && pitcherLimit.limitValue > 0 &&
      Number.isFinite(pitcherLimit.limitValue) && (!qualification.limitValue || categoryMinimum)) {
      pitchingOutsPerDay = pitcherLimit.limitValue
      rawLimits = {}
    }
  }
  if ((mode !== 'daily' && mode !== 'weekly') || rawLimits === undefined || rawLimits === null) {
    return 'lineup change cadence and games, innings or goalie limits'
  }
  const parsed = parseGamesLimits(rawLimits, league.sport, { starter_slots: Object.fromEntries(slots.map((slot) => [slot, slots.filter((entry) => entry === slot).length])) })
  if (!parsed.ok || (mode === 'weekly' && (parsed.value || seasonOuts)) || (!roto && seasonOuts)) return 'lineup and usage limit rules supported by this model'
  if (parsed.value && (parsed.value.goalieMinStarts || parsed.value.inningsMin)) return 'minimum-appearance category penalties'
  return { daily: mode === 'daily', limits: parsed.value, seasonOuts, pitchingOutsPerDay }
}

export function importedCategoryLineupPolicy(league: League, slots: string[], roto: boolean): Policy | string {
  const host = hostCategoryLineupPolicy(league, slots, roto)
  if (typeof host !== 'string') return host
  const upload = categoryRecord(categoryRecord(league.settings).category_trade_upload)
  const declared = categoryRecord(upload.lineup)
  if (upload.season !== league.season || (declared.mode !== 'daily' && declared.mode !== 'weekly')) return host
  const settings = { ...categoryRecord(league.settings), category_trade_lineup: {
    mode: declared.mode, limits: { gamesPlayedCaps: declared.gamesPlayedCaps }, seasonPitchingOuts: declared.seasonPitchingOuts,
  } }
  const result = hostCategoryLineupPolicy({ ...league, settings }, slots, roto)
  return typeof result === 'string' ? result : { ...result, uploaded: true }
}

function teamSnapshot(raw: unknown, league: League, id: string) {
  const entries = categoryRecord(raw)
  const alias = league.platform === 'yahoo' ? yahooRosterId(id) : null
  return categoryRecord(entries[id] ?? (alias != null ? entries[alias] : null))
}

function usageFor(league: League, id: string, slots: string[], policy: Policy, now: Date) {
  const snapshot = categoryRecord(categoryRecord(league.settings).category_trade_usage)
  const time = typeof snapshot.asOf === 'string' ? Date.parse(snapshot.asOf) : NaN
  const latest = snapshot.season === league.season && Number.isFinite(time) && time <= now.getTime() &&
    tradeEasternDay(new Date(time)) === tradeEasternDay(now)
  const upload = categoryRecord(categoryRecord(league.settings).category_trade_upload)
  const uploadedTime = typeof upload.asOf === 'string' ? Date.parse(upload.asOf) : NaN
  const uploadCurrent = upload.season === league.season && Number.isFinite(uploadedTime) && uploadedTime <= now.getTime() &&
    tradeEasternDay(new Date(uploadedTime)) === tradeEasternDay(now)
  const fallback = uploadCurrent ? teamSnapshot(upload.usage, league, id) : {}
  const host = latest ? teamSnapshot(snapshot.teams, league, id) : {}
  const raw = { ...fallback, ...host }
  const usingUpload = Object.keys(fallback).some((key) => !Object.hasOwn(host, key))
  const prior: LimitLedgerEntry[] = []
  for (const [slot, limit] of Object.entries(policy.limits?.gamesPlayedCaps ?? {})) {
    const stat = categoryRecord(raw[slot])
    const count = cap(stat.played)
    const seats = slots.filter((entry) => entry === slot).length
    if (count == null || seats === 0 || cap(stat.max) !== limit * seats) return null
    prior.push({ day: '1900-01-01', playerId: id, slot, positions: [], gamesPlayed: count, stats: {} })
  }
  const pitching = categoryRecord(raw.pitchingOuts)
  return { prior, usingUpload, pitchingOuts: policy.seasonOuts && cap(pitching.max) === policy.seasonOuts ? cap(pitching.played) : null }
}

type DailyScore = NonNullable<NonNullable<Awaited<ReturnType<typeof readDailyTradeProjections>>>['scored'][number]['before']>
function categoryProjectionStats(score: DailyScore, sport: string) {
  const totals = { ...score.totals }
  if (sport === 'NHL') totals.g_start = score.goalieAppearances
  return totals
}

function missingProjectionInputs(score: DailyScore, rules: NonNullable<ReturnType<typeof readImportedCategoryRules>['value']>, sport: string) {
  const totals = categoryProjectionStats(score, sport)
  return rules.categories.filter((def) => categoryComponentKeys(def).some((key) => !Number.isFinite(categoryStat(totals, key)))).map(({ label }) => label)
}

function limitedStats(score: DailyScore, league: League, slots: string[], policy: Policy, state: { days: LimitLedgerEntry[]; outs: number }) {
  const seats = new Map(slots.map((slot) => [slot, slots.filter((entry) => entry === slot).length]))
  const week = score.ledger.sort((a, b) => a.day.localeCompare(b.day))
  const applied = policy.limits ? applyGamesLimits({ sport: league.sport, limits: policy.limits, scoringMode: 'category',
    seats, prior: state.days, week }).stats : week.map(({ stats }) => stats)
  if (policy.limits?.gamesPlayedCaps) state.days.push(...week)
  if (!policy.seasonOuts) {
    const totals = accumulateTeamTotals(applied)
    if (league.sport === 'NHL') totals.g_start = policy.limits?.gamesPlayedCaps
      ? week.reduce((sum, entry, index) => sum + (entry.positions.includes('G') && Object.keys(applied[index]!).length ? entry.gamesPlayed : 0), 0)
      : score.goalieAppearances
    return totals
  }
  // Yahoo credits all eligible pitcher lines on the day the season cap is crossed.
  let day = ''
  let blocked = false
  return accumulateTeamTotals(applied.map((stats, index) => {
    if (day !== week[index]!.day) {
      day = week[index]!.day
      blocked = state.outs >= policy.seasonOuts!
    }
    if (!blocked) {
      state.outs += stats.outs ?? 0
      return stats
    }
    return Object.fromEntries(Object.entries(stats).filter(([key]) => !MLB_PITCHING_STAT_KEYS.has(key)))
  }))
}

function pitchingOutsCap(policy: Policy, window: Window) {
  if (policy.pitchingOutsPerDay == null) return undefined
  const value = policy.pitchingOutsPerDay * ((window.end.getTime() - window.start.getTime()) / DAY)
  const outs = Math.round(value)
  return Math.abs(outs - value) < 0.000001 ? outs : null
}

// Points deltas use the same league-scored rates as lineup impact. A category
// snapshot's commissioner overrides do not establish a points league's rules.
export async function projectImportedPointsPeriod(args: Omit<Projection, 'categories'>, week: number) {
  const { league, slots } = args
  const name = providerTradeNames[league.platform] ?? 'Your provider'
  const policy = hostCategoryLineupPolicy(league, slots, false)
  if (typeof policy === 'string') return { gap: `Trade-adjusted odds need ${name}’s ${policy}.` }
  if (policy.limits) return { gap: `Trade-adjusted odds need ${name}’s points rules for capped lineup slots.` }
  const qualification = yahooPointsQualification(league)
  if (qualification === undefined) return { gap: `Trade-adjusted odds need ${name}’s pitcher or goalie requirements.` }
  const window = windowsFor(league).find((period) => period.week === week)
  if (!window) return { gap: `The dated ${name} calendar is missing for scoring period ${week}.` }
  const outsCap = pitchingOutsCap(policy, window)
  if (outsCap === null) return { gap: `Trade-adjusted odds need ${name}’s pitching cap for the length of period ${week}.` }
  const result = await readDailyTradeProjections({ ...args, window, categories: false, requireUnstarted: true, lockLineupForWindow: !policy.daily,
    pointsQualification: qualification ?? undefined, pitchingOutsCap: outsCap })
  if (!result || result.scored.some(({ before, after }) => !before || !after)) {
    return { gap: `Trade-adjusted odds need complete player projections and eligible ${name} lineups for an unplayed period.` }
  }
  return { deltas: new Map(result.scored.map(({ id, before, after }) => [id!, after!.points - before!.points])) }
}

function yahooPointsQualification(league: League) {
  if (league.platform !== 'yahoo' || !['MLB', 'NHL'].includes(league.sport)) return null
  const raw = yahooImportSettings(league.settings)
  const goalie = league.sport === 'NHL'
  const minimum = cap(goalie ? raw.min_goalie_appearances ?? raw.min_goalie_starts : raw.min_innings_pitched)
  if (minimum == null) return undefined
  return minimum ? { stat: goalie ? 'goalieAppearances' as const : 'outs' as const, count: minimum * (goalie ? 1 : 3) } : null
}

export function importedTradeScheduleArgs(league: League, slots: string[], format: 'points' | 'categories' | 'roto', now = new Date()) {
  const name = providerTradeNames[league.platform] ?? 'Your provider'
  const categories = format !== 'points'
  const roto = format === 'roto'
  const policy = categories ? importedCategoryLineupPolicy(league, slots, roto) : hostCategoryLineupPolicy(league, slots, false)
  if (typeof policy === 'string') return { gap: `Scoring-period lineup impact needs ${name}’s ${policy}.` }
  const today = tradeEasternDay(now)
  // Compare a whole host period so a locked lineup or weekly minimum is evaluated on the correct time scale.
  const window = windowsFor(league).find((period) =>
    period.kickoff ? period.kickoff.start >= now.getTime() : period.start.toISOString().slice(0, 10) > today)
  if (!window) return { gap: `Scoring-period lineup impact needs a dated upcoming ${name} scoring period.` }
  const qualification = categories ? null : yahooPointsQualification(league)
  if (qualification === undefined) return { gap: `Scoring-period lineup impact needs ${name}’s pitcher or goalie requirements.` }
  if (!categories && policy.limits) return { gap: `Scoring-period lineup impact needs ${name}’s points rules for capped lineup slots.` }
  const outsCap = pitchingOutsCap(policy, window)
  if (outsCap === null) return { gap: `Scoring-period lineup impact needs ${name}’s pitching cap for the length of period ${window.week}.` }
  return { window, requireUnstarted: true, lockLineupForWindow: !policy.daily, pointsQualification: qualification ?? undefined, pitchingOutsCap: outsCap,
    ...(policy.limits || policy.seasonOuts ? { usageLimitsExcluded: true } : {}) }
}

export async function projectImportedCategoryPeriod(args: Omit<Projection, 'categories'>, week: number) {
  const { league, slots } = args
  const name = providerTradeNames[league.platform] ?? 'Your provider'
  const policy = importedCategoryLineupPolicy(league, slots, false)
  if (typeof policy === 'string') return { gap: `Trade-adjusted odds need ${name}’s ${policy}.` }
  const window = windowsFor(league).find((period) => period.week === week)
  if (!window) return { gap: `The dated ${name} calendar is missing for scoring period ${week}.` }
  const now = new Date()
  if (window.kickoff ? now.getTime() >= window.kickoff.end : tradeEasternDay(now) >= window.end.toISOString().slice(0, 10)) {
    return { gap: `A complete, unplayed ${name} scoring period is needed to apply the offer.` }
  }
  const outsCap = pitchingOutsCap(policy, window)
  if (outsCap === null) return { gap: `Trade-adjusted odds need ${name}’s pitching cap for the length of period ${week}.` }
  const result = await readDailyTradeProjections({ ...args, window, categories: true, requireUnstarted: true, lockLineupForWindow: !policy.daily,
    pitchingOutsCap: outsCap })
  if (!result || result.scored.some(({ before, after }) => !before || !after)) {
    return { gap: `Trade-adjusted odds need complete player projections and eligible ${name} lineups for an unplayed period.` }
  }
  const rules = readImportedCategoryRules(league).value
  if (!rules) return { gap: `Trade-adjusted odds need the ${name} category list.` }
  const minimum = importedCategoryMinimum(league, rules)
  if (minimum === null) return { gap: `Trade-adjusted odds need ${name}’s category qualification rules.` }
  const espn = categoryRecord(categoryRecord(categoryRecord(league.settings).espn_settings).scoringSettings)
  const tieUsesAtBats = league.platform === 'espn' && league.sport === 'MLB' && rules.mode === 'most' &&
    espn.matchupTieRule === 'STAT_POINTS' && espn.matchupTieRuleBy === 0
  const missing = new Set(result.scored.flatMap(({ before, after }) => [before!, after!].flatMap((scenario) => {
    const labels = missingProjectionInputs(scenario, rules, league.sport)
    if (minimum && !Number.isFinite(categoryProjectionStats(scenario, league.sport)[minimum.stat])) labels.push(minimum.stat === 'outs' ? 'innings pitched' : 'goalie appearances')
    if (tieUsesAtBats && !Number.isFinite(scenario.totals.ab)) labels.push('at-bats for the matchup tiebreaker')
    return labels
  })))
  if (missing.size) return { gap: `Player projections are missing inputs for ${[...missing].join(', ')}.` }
  return { deltas: new Map(result.scored.map(({ id, before, after }) => {
    const a = limitedStats(before!, league, slots, policy, { days: [], outs: 0 })
    const b = limitedStats(after!, league, slots, policy, { days: [], outs: 0 })
    const keys = new Set(rules.categories.flatMap(categoryComponentKeys))
    if (minimum) keys.add(minimum.stat)
    const delta = Object.fromEntries([...keys].map((key) => [key, (categoryStat(b, key) ?? 0) - (categoryStat(a, key) ?? 0)]))
    if (tieUsesAtBats) delta.espn_tie_stat = (b.ab ?? 0) - (a.ab ?? 0)
    return [id!, delta]
  })) }
}

export async function loadImportedRotoTradeValue(args: Omit<Projection, 'categories'>, now = new Date()) {
  const { league, sides, slots } = args
  const provider = providerTradeNames[league.platform] ?? 'Your provider'
  const unavailable = (gap: string) => ({ impact: null, gap })
  const resolved = readImportedCategoryRules(league)
  if (!resolved.value || resolved.value.mode !== 'roto') return unavailable(`Roto trade value needs ${provider}’s scoring categories${resolved.missing?.length ? ' (' + resolved.missing.join(', ') + ')' : ''}.`)
  const rules = resolved.value
  const ids = sides.flatMap(({ redraftRosterId }) => redraftRosterId ? [redraftRosterId] : [])
  if (ids.length < 2 || ids.length !== sides.length || ids.length !== league.leagueSize || new Set(ids).size !== ids.length) {
    return unavailable(`Roto trade value needs a verified ${provider} roster and standings team for every manager.`)
  }
  const settings = categoryRecord(league.settings)
  const upload = categoryRecord(settings.category_trade_upload)
  const userAsOf = typeof upload.asOf === 'string' ? Date.parse(upload.asOf) : NaN
  const currentUpload = upload.season === league.season && Number.isFinite(userAsOf) && userAsOf <= now.getTime() &&
    tradeEasternDay(new Date(userAsOf)) === tradeEasternDay(now)
  const snapshot = categoryRecord(settings.category_trade_totals)
  const asOf = typeof snapshot.asOf === 'string' ? Date.parse(snapshot.asOf) : NaN
  const currentHost = snapshot.season === league.season && Number.isFinite(asOf) && asOf <= now.getTime() &&
    tradeEasternDay(new Date(asOf)) === tradeEasternDay(now)
  const actual = new Map<string, TeamStatTotals>()
  const missing = new Set<string>()
  const fields = new Set(rules.categories.flatMap(categoryComponentKeys))
  let usingUploadedTotals = false
  for (const id of ids) {
    const read = currentHost ? importedCategoryComponents(teamSnapshot(snapshot.teams, league, id), rules, league.platform) : null
    if (read && !read.missing.length) {
      actual.set(id, read.totals)
      continue
    }
    const supplied = currentUpload ? teamSnapshot(upload.totals, league, id) : {}
    if ([...fields].every((key) => finite(supplied[key]))) {
      usingUploadedTotals = true
      actual.set(id, Object.fromEntries(Object.entries(supplied).filter((entry): entry is [string, number] => typeof entry[1] === 'number')))
      continue
    }
    for (const label of read?.missing ?? rules.categories.map(({ label }) => label)) missing.add(label)
  }
  if (!actual.size && !currentHost) {
    return unavailable(`Roto trade value needs a current ${provider} season totals snapshot for every team. In Add missing league data, supply the raw standings totals, including the counts behind ratio categories${league.platform === 'fantrax' ? ' (standings ranks and roto points alone lack these counts)' : ''}.`)
  }
  if (missing.size) return unavailable(`Roto trade value needs ${provider}’s season totals and ratio inputs for ${[...missing].join(', ')}.`)
  const policy = importedCategoryLineupPolicy(league, slots, true)
  if (typeof policy === 'string') return unavailable(`Roto trade value needs ${provider}’s ${policy}.`)
  const fantraxRules = categoryRecord(categoryRecord(settings.fantrax_settings).categoryRulesSummary)
  const uploadedMinimum = categoryRecord(upload.lineup).minimum
  const declaredMinimum = categoryRecord((league.platform === 'fantrax' && fantraxRules.lineupLimitsKnown === true ? fantraxRules.minimum : null) ?? uploadedMinimum)
  const minCount = cap(declaredMinimum.count)
  const minimum = minCount && ['outs', 'g_start'].includes(String(declaredMinimum.stat)) && Array.isArray(declaredMinimum.categories)
    ? { stat: declaredMinimum.stat, count: minCount, categories: rules.categories.map(({ id }) => id).filter((id) => (declaredMinimum.categories as unknown[]).includes(id)) } as RotoSeasonMinimum : undefined
  if (minimum && ids.some((id) => !finite(actual.get(id)?.[minimum.stat]))) {
    return unavailable(`Roto trade value needs each team’s current ${minimum.stat === 'outs' ? 'pitching innings' : 'goalie appearances'} to apply the season minimum.`)
  }
  const usage = ids.map((id) => usageFor(league, id, slots, policy, now))
  const pitcherOuts = ids.map((id, index) => usage[index]?.pitchingOuts ?? actual.get(id)?.outs)
  if (usage.some((entry) => !entry) || (policy.seasonOuts && pitcherOuts.some((outs) => !finite(outs)))) {
    return unavailable(`Roto trade value needs ${provider}’s current games used by starting slot or season pitching outs for every team.`)
  }
  const today = tradeEasternDay(now)
  const windows = windowsFor(league).filter((window) => window.end.toISOString().slice(0, 10) > today)
  if (!windows.length || windows.some((row, index) => index > 0 && row.week !== windows[index - 1]!.week + 1)) {
    return unavailable(`Roto trade value needs the dated ${provider} schedule through the rest of the season.`)
  }
  const tomorrow = new Date(Date.parse(today) + DAY)
  // Season totals are captured as of the provider snapshot. Daily changes start tomorrow;
  // weekly locks require the first full period. The elapsed/current-day stats are held fixed.
  const periods = policy.daily ? windows.flatMap((row) => {
    const start = row.start < tomorrow ? tomorrow : row.start
    return start < row.end ? [{ ...row, start }] : []
  }) : windows.filter((row) => row.start >= tomorrow)
  if (!periods.length) return unavailable('The saved calendar has no remaining eligible lineup period.')
  const result = await readDailyTradeProjections({ ...args, categories: true, periods, now,
    window: { start: periods[0]!.start, end: periods.at(-1)!.end }, lockLineupForWindow: !policy.daily })
  if (!result?.periods?.length) return unavailable(`The saved ${provider} dates could not be matched to upcoming games and team rosters.`)
  const make = () => new Map(ids.map((id, index) => [id, {
    stats: {} as TeamStatTotals, days: [...usage[index]!.prior], outs: pitcherOuts[index] ?? 0,
  }]))
  const before = make()
  const after = make()
  let throughWeek = 0
  let missingProjections: string[] = []
  for (const { week, scored } of result.periods) {
    if (scored.length !== ids.length || scored.some(({ id, before, after }) => !id || !actual.has(id) || !before || !after)) break
    missingProjections = [...new Set(scored.flatMap(({ before, after }) => [before!, after!]
      .flatMap((scenario) => {
        const missing = missingProjectionInputs(scenario, rules, league.sport)
        if (minimum && !finite(categoryProjectionStats(scenario, league.sport)[minimum.stat])) {
          missing.push(minimum.stat === 'outs' ? 'pitching innings' : 'goalie appearances')
        }
        return missing
      })))]
    if (missingProjections.length) break
    for (const { id, before: old, after: next } of scored) {
      const a = before.get(id!)!
      const b = after.get(id!)!
      a.stats = accumulateTeamTotals([a.stats, limitedStats(old!, league, slots, policy, a)])
      b.stats = accumulateTeamTotals([b.stats, limitedStats(next!, league, slots, policy, b)])
    }
    throughWeek = week
  }
  if (!throughWeek && missingProjections.length) return unavailable(`Player projections are missing inputs for ${missingProjections.join(', ')}.`)
  if (!throughWeek) return unavailable(`The first available ${provider} period needs complete player projections and eligible lineups for every team.`)
  const impact = valueRotoTrade(ids.map((id) => ({ id, actual: actual.get(id)!,
    before: before.get(id)!.stats, after: after.get(id)!.stats })), rules.categories, minimum)
  if (!impact) return unavailable('Rotisserie standings could not be calculated for all teams.')
  const calendarEnd = cap(settings.end_week) ?? cap(categoryRecord(settings.fantrax_settings).lastPeriod) ??
    (league.platform === 'espn' ? windows.at(-1)?.week : null)
  const complete = throughWeek === periods.at(-1)!.week && calendarEnd === throughWeek
  const supplied = usingUploadedTotals || usage.some((row) => row?.usingUpload) || policy.uploaded || Boolean(uploadedMinimum && !fantraxRules.minimum) || Boolean(upload.calendar)
  const totalsDate = usingUploadedTotals ? userAsOf : asOf
  return { impact, throughWeek, tradeWeek: periods[0]!.week,
    basis: `Uses ${provider} totals as of ${tradeEasternDay(new Date(totalsDate))}${supplied ? ' with league data you supplied' : ''} and eligible games from ${periods[0]!.start.toISOString().slice(0, 10)} through ${new Date(periods.find((period) => period.week === throughWeek)!.end.getTime() - DAY).toISOString().slice(0, 10)}.`,
    gap: complete ? undefined : `The roto estimate ends after scoring period ${throughWeek}. ${missingProjections.length
      ? 'Later player projections are missing inputs for ' + missingProjections.join(', ') + '.'
      : 'Later dates or complete team projections are missing.'}` }
}
