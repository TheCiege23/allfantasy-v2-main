import 'server-only'

import { prisma } from '@/lib/prisma'
import { readWeeklyHistory, type MatchupRow } from '@/lib/core-app/weekBoard'
import { yahooRosterId } from '@/lib/import-os/collector/importedCategorySnapshots'
import { weeklyScopeKey } from '@/lib/core-app/weeklyCapabilities'
import { buildNflRedraftPlayoffRuntimeState } from '@/lib/playoff-runtime/canonicalNflRedraftPlayoffRuntime'
import { leagueHasMedianGame, medianGameRecords } from '@/lib/core-app/medianGame'
import { providerTradeNames, readImportedPlayoffRules } from './importedPlayoffRules'
import { simulateNativeTradeSeason, type SeasonGame, type SeasonSample, type SeasonScoring, type SettledSeasonGame, type TradeSeasonShift } from './nativeTradeSeasonSim'
import { loadImportedCategoryHistory, categoryRecordsMatch } from './importedCategoryHistory'
import { categoryRecord, readImportedCategoryRules } from './importedCategoryRules'
import { importedTradeRoundPeriods, loadLockedImportedCategoryBracket, lockHostedSeeds, readHostedCategorySeeds, uploadedPlayoffConfig } from './importedCategoryBracket'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'

export type ImportedTradeLeague = { id: string; sport: string; season: number; platform: string; platformLeagueId: string; settings: unknown; status: string | null }
type Team = { externalId: string; teamName: string; wins: number; losses: number; ties: number; pointsFor?: number }

export function pairImportedTradeGames(rows: readonly MatchupRow[], rosterIds: string[], firstWeek: number, lastWeek: number, categoryMode = false) {
  const ids = new Set(rosterIds)
  const groups = new Map<string, MatchupRow[]>()
  const countsByWeek = new Map<number, Set<string>>()
  for (const row of rows) {
    if (row.week < firstWeek || row.week > lastWeek) continue
    if (!ids.has(row.rosterId) || row.matchupId == null) return null
    const seen = countsByWeek.get(row.week) ?? new Set<string>()
    if (seen.has(row.rosterId)) return null
    seen.add(row.rosterId)
    countsByWeek.set(row.week, seen)
    const key = `${row.week}:${row.matchupId}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  for (let week = firstWeek; week <= lastWeek; week++) if (countsByWeek.get(week)?.size !== ids.size) return null
  const schedule: SeasonGame[] = []
  const settled: SettledSeasonGame[] = []
  const unsettledWithScores = new Set<number>()
  for (const pair of groups.values()) {
    const [a, b] = pair
    if (pair.length !== 2 || !a || !b || a.rosterId === b.rosterId) return null
    const fixture = { week: a.week, homeRosterId: a.rosterId, awayRosterId: b.rosterId }
    if (a.finalized === true && b.finalized === true) {
      if (!categoryMode && (![a.pointsFor, b.pointsFor, a.pointsAgainst, b.pointsAgainst].every(Number.isFinite) ||
        Math.abs(a.pointsFor - b.pointsAgainst) > 0.02 || Math.abs(b.pointsFor - a.pointsAgainst) > 0.02 ||
        !(a.scored || b.scored || a.pointsFor !== 0 || b.pointsFor !== 0))) return null
      settled.push({ ...fixture, home: a.pointsFor, away: b.pointsFor })
    } else {
      if (a.finalized === true || b.finalized === true || a.finalized == null || b.finalized == null) return null
      if (a.scored || b.scored || a.pointsFor !== 0 || b.pointsFor !== 0) unsettledWithScores.add(a.week)
      schedule.push(fixture)
    }
  }
  if (settled.some(({ week }) => schedule.some((next) => next.week === week))) return null
  return { schedule, settled, unsettledWithScores }
}

export async function loadImportedTradeForecast(args: {
  league: ImportedTradeLeague
  userId: string
  teams: Team[]
  project: (week: number, scoring?: SeasonScoring) => Promise<{ deltas: ReadonlyMap<string, SeasonSample>; coverageLimited?: boolean } | { gap: string }>
}) {
  const { league, teams, project } = args
  const name = providerTradeNames[league.platform] ?? 'The host'
  const failure = (...gaps: string[]) => ({ odds: null, gaps })
  if (['complete', 'completed', 'setup', 'drafting', 'pre_draft'].includes(league.status ?? '')) {
    return failure(`${name} does not report an active season for this league.`)
  }
  const ids = teams.map(({ externalId }) => externalId)
  if (!league.platformLeagueId || ids.length < 2 || ids.length > 64 || ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    return failure(`A complete set of unique ${name} team IDs is required to match the schedule to league rosters.`)
  }
  const ignoredCollision = await prisma.league.findFirst({ where: {
    platformLeagueId: league.platformLeagueId, NOT: { platform: league.platform },
  }, select: { id: true } })
  if (ignoredCollision) return failure('This provider league ID is shared by another platform, so the saved matchup rows cannot be attributed safely.')
  const scoped = weeklyScopeKey(league)
  const history = await readWeeklyHistory(args.userId, [league])
  const stated = history?.periodsByLeague.get(scoped)
  if (!history || stated?.season !== league.season) {
    return failure(`${name}’s current scoring period could not be verified for ${league.season}.`)
  }
  const uploaded = uploadedPlayoffConfig(league, stated.week)
  const confirmed = uploaded && readHostedCategorySeeds(league, ids, stated.week, uploaded.firstWeek, uploaded.fieldSize)
  const savedRules = categoryRecord(categoryRecord(categoryRecord(league.settings).category_trade_upload).playoffRules)
  const confirmedEspn = !confirmed && savedRules.tiebreaker === 'higher_seed' && typeof savedRules.reseed === 'boolean'
    ? { tiebreaker: savedRules.tiebreaker, reseed: savedRules.reseed } as const : null
  const espnSchedule = categoryRecord(categoryRecord(categoryRecord(league.settings).espn_settings).scheduleSettings)
  const espnStart = Number(espnSchedule.matchupPeriodCount) + 1
  const espnField = Number(espnSchedule.playoffTeamCount)
  const espnSeeds = league.platform === 'espn' && Number.isInteger(espnStart) && Number.isInteger(espnField)
    ? readHostedCategorySeeds(league, ids, stated.week, espnStart, espnField) : null
  const observedQualification = (seeds: Map<string, number> | null, ...gaps: string[]) => seeds ? {
    odds: new Map(ids.map((id) => [id, { currentPlayoffPct: seeds.has(id) ? 100 : 0,
      offerPlayoffPct: null, currentTitlePct: null, offerTitlePct: null }])), gaps,
    basis: confirmed ? 'Qualification uses the playoff seeds you supplied from the host.' : `Qualification uses the playoff seeds reported by ${name}.`,
  } : failure(...gaps)
  const source = readImportedPlayoffRules(league, ids, confirmed ? uploaded : null, confirmedEspn)
  if (source.gaps) {
    const category = weeklyFormat(league) === 'categories' ? readImportedCategoryRules(league) : null
    return observedQualification(espnSeeds, ...source.gaps, ...(category?.missing ? [`The ${name} category rules are missing or unsupported (${category.missing.join(', ')}).`] : []))
  }
  const config = source.value
  const last = config.rules.schedule.regularSeasonLength!
  const yahooTeams = league.platform === 'yahoo' ? new Map(ids.map((id) => [yahooRosterId(id) ?? id, id])) : null
  if (yahooTeams && yahooTeams.size !== ids.length) {
    return failure('The saved Yahoo team IDs cannot be matched uniquely to the scoring schedule.')
  }
  let allRows = history.rows.filter((row) => row.leagueId === scoped && row.seasonYear === league.season)
    .map((row) => yahooTeams ? { ...row, rosterId: yahooTeams.get(yahooRosterId(row.rosterId) ?? row.rosterId) ?? row.rosterId } : row)
  const categoryMode = config.scoring === 'categories'
  const hostedSeeds = (categoryMode || league.platform === 'espn')
    ? readHostedCategorySeeds(league, ids, stated.week, last + 1, config.rules.playoffs.teamCount!) : null
  let matchups = pairImportedTradeGames(allRows, ids, config.firstWeek, last, categoryMode)
  if (!matchups) {
    return observedQualification(hostedSeeds, `The import needs a complete ${name} regular-season schedule with one verified opponent per team each scoring period, including unplayed matchups.`)
  }
  if (league.platform === 'fantrax' && !categoryMode && matchups.unsettledWithScores.has(stated.week)) {
    const settledWeeks = new Set(matchups.settled.map(({ week }) => week))
    const currentRows = allRows.filter(({ week }) => week === stated.week)
    // Fantrax can credit the final result in the standings on the last game day
    // while the lineup period remains open until the first game of the next week.
    const standingsCreditedPeriod = currentRows.length === ids.length && currentRows.every(({ scored }) => scored) &&
      teams.every((team) => {
        const recorded = allRows.filter(({ rosterId, week }) => rosterId === team.externalId &&
          (settledWeeks.has(week) || week === stated.week))
        const wins = recorded.filter(({ pointsFor, pointsAgainst }) => pointsFor > pointsAgainst).length
        const losses = recorded.filter(({ pointsFor, pointsAgainst }) => pointsFor < pointsAgainst).length
        const total = recorded.reduce((sum, row) => sum + row.pointsFor, 0)
        return recorded.length === settledWeeks.size + 1 && wins === team.wins && losses === team.losses &&
          recorded.length - wins - losses === team.ties && team.pointsFor != null && Math.abs(total - team.pointsFor) < 0.06
      })
    if (standingsCreditedPeriod) {
      const reconciled = allRows.map((row) => row.week === stated.week ? { ...row, finalized: true } : row)
      const verified = pairImportedTradeGames(reconciled, ids, config.firstWeek, last, false)
      if (verified) {
        allRows = reconciled
        matchups = verified
      }
    }
  }
  const locked = hostedSeeds && !matchups.schedule.length ? loadLockedImportedCategoryBracket(league, ids, stated.week, {
    start: last + 1, fieldSize: config.rules.playoffs.teamCount!, roundLengths: config.observedRoundLengths, reseed: config.reseed,
  }) : null
  if (!matchups.schedule.length && !locked) {
    return observedQualification(hostedSeeds, `${name}’s regular season is settled. Forecasting the remaining rounds needs a verified championship bracket and either settled playoff results or the completed portion of an underway multi-period round.`)
  }
  const category = categoryMode ? await loadImportedCategoryHistory(league, matchups.settled, teams) : null
  if (category && !category.history) return observedQualification(hostedSeeds, ...category.gaps)
  const settledGames = category?.history ?? matchups.settled
  const scoring = category?.scoring ?? null
  const samples = new Map<string, SeasonSample[]>(ids.map((id) => [id, []]))
  for (const { homeRosterId, awayRosterId, home, away } of settledGames) {
    samples.get(homeRosterId)!.push(home)
    samples.get(awayRosterId!)!.push(away!)
  }
  if ([...samples.values()].some((values) => values.length < 3)) return observedQualification(hostedSeeds, `At least three settled ${name} scores per team are required to fit playoff odds.`)
  const initialState = buildNflRedraftPlayoffRuntimeState({ leagueId: league.id, seasonId: String(league.season), season: league.season,
    week: stated.week, rules: config.rules, matchups: locked?.matchups, bracketStatus: locked ? 'locked' : null,
    teams: teams.map(({ externalId, teamName, wins, losses, ties }) => ({
      rosterId: externalId, displayName: teamName, wins, losses, ties, divisionId: config.divisions[externalId] ?? null,
    })) })
  const state = locked ? lockHostedSeeds(initialState, locked.seedByRoster) : initialState
  const played = new Set(matchups.settled.map(({ week }) => week)).size
  const maxGames = Math.max(...teams.map(({ wins, losses, ties }) => wins + losses + ties))
  const median = categoryMode ? false : config.median ?? leagueHasMedianGame(league.settings, { maxGames, weeksDone: played })
  if ([...samples.values()].some((values) => values.length !== played) ||
    (!categoryMode && teams.some(({ wins, losses, ties }) => wins + losses + ties !== played * (median ? 2 : 1)))) {
    return observedQualification(hostedSeeds, `The saved ${name} schedule and standings disagree on how many games count. This can happen when a matchup or league-median result is missing.`)
  }
  const settled = allRows.filter(({ week, finalized }) => week >= config.firstWeek && week <= last && finalized === true)
  const medianRecords = median ? medianGameRecords(settled) : new Map<string, { wins: number; losses: number; ties: number }>()
  if (scoring && !categoryRecordsMatch(teams, settledGames, scoring)) return failure(`The saved ${name} category results do not reconcile with the league’s standings. Check category minimums, matchup ties and corrections.`)
  for (const team of categoryMode ? [] : teams) {
    const rows = settled.filter(({ rosterId }) => rosterId === team.externalId)
    const bonus = medianRecords.get(team.externalId)
    const wins = rows.filter(({ pointsFor, pointsAgainst }) => pointsFor > pointsAgainst).length
    const losses = rows.filter(({ pointsFor, pointsAgainst }) => pointsFor < pointsAgainst).length
    const ties = rows.length - wins - losses
    if (wins + (bonus?.wins ?? 0) !== team.wins || losses + (bonus?.losses ?? 0) !== team.losses ||
      ties + (bonus?.ties ?? 0) !== team.ties) {
      return observedQualification(hostedSeeds, `The saved ${name} matchup results do not reconcile with the league’s win, loss and tie totals.`)
    }
  }
  let next = state.settings.playoffStartWeek
  const titleRoundsAvailable = !(category?.displayOnly && config.observedRoundLengths?.some((length) => length > 1))
  const minimumStat = scoring?.minimum?.stat
  const partialMinimumMissing = minimumStat && locked && [...locked.partial.values()].some(({ home, away }) =>
    !Number.isFinite(home[minimumStat]) || !Number.isFinite(away[minimumStat]))
  const rounds = !titleRoundsAvailable || partialMinimumMissing ? [] : locked ? (config.titleTie ? locked.rounds : [])
    : categoryMode && config.roundLengths ? importedTradeRoundPeriods(next, config.roundLengths)
      : config.roundLengths?.map((length) => Array.from({ length }, () => next++)) ?? []
  const espnDailyPoints = !categoryMode && league.platform === 'espn' && ['MLB', 'NBA', 'NHL'].includes(league.sport)
  // A multi-week ESPN points matchup has one host ID but several simulated
  // samples. Apply the full host period's delta once in that round.
  const espnHostPeriods = new Map(espnDailyPoints ? rounds.map(([week], index) => [week!, last + 1 + index]) : [])
  const playoffCandidates = categoryMode || espnDailyPoints ? rounds.map(([week]) => week!) : rounds.flat()
  const candidates = [...new Set([...matchups.schedule.map(({ week }) => week), ...playoffCandidates])]
    .filter((week) => !locked || (week >= locked.firstForecastPeriod && !(locked.partial.size && week === locked.firstForecastPeriod))).sort((a, b) => a - b)
  const gaps = [...(config.bracketGap && !rounds.length ? [config.bracketGap] : []), ...(category?.gaps ?? [])]
  if (matchups.unsettledWithScores.size) gaps.push(`Scoring periods underway use estimates from settled ${categoryMode ? 'category results' : 'scores'} until the host finalizes them.`)
  if (locked && rounds.length && locked.firstForecastPeriod === stated.week) {
    gaps.push(locked.partial.size ? 'The forecast holds supplied category totals fixed for completed portions of this playoff round.'
      : `Unsettled playoff matchups use estimated ${categoryMode ? 'category totals' : 'scores'}. Confirmed winners and byes are carried forward.`)
  }
  if (partialMinimumMissing) gaps.push('The completed portion of this playoff round needs the appearances used for category qualification.')
  if (!titleRoundsAvailable) gaps.push('Multi-period title odds need the underlying category totals for every round.')
  let shift: TradeSeasonShift | null = null
  let projectionGap = ''
  let coverageLimited = false
  const additional = new Map<number, ReadonlyMap<string, SeasonSample>>()
  const unplayed = candidates.filter((week) => !matchups.unsettledWithScores.has(week))
  for (const week of category?.displayOnly ? [] : unplayed.slice(0, 3)) {
    const projected = await project(espnHostPeriods.get(week) ?? week, scoring)
    if ('gap' in projected) {
      projectionGap = projected.gap
      continue
    }
    if (projected.deltas.size === 2 && [...projected.deltas].every(([id, points]) => ids.includes(id) && (typeof points === 'number' ? !scoring && Number.isFinite(points) : Boolean(scoring) && Object.values(points).every(Number.isFinite)))) {
      coverageLimited ||= projected.coverageLimited === true
      if (!shift) shift = { week, byRoster: projected.deltas, additional }
      else additional.set(week, projected.deltas)
      if (!categoryMode && !['MLB', 'NHL', 'NBA'].includes(league.sport)) break
    }
  }
  if (coverageLimited) gaps.push('Trade-adjusted odds use eligible players with current projections. Unprojected players are excluded from the lineup estimates.')
  if (!shift && !category?.displayOnly && candidates.length) gaps.push(projectionGap || `A complete unplayed ${name} scoring period could not be projected for both trade teams.`)
  const odds = simulateNativeTradeSeason({ state, history: settledGames, schedule: matchups.schedule, samples,
    scoring, rounds, shift, medianGame: median, partialTitle: locked?.partial, titleHeadToHead: config.titleTie === 'regular_season_head_to_head' })
  if (!odds) return failure(`The saved ${name} matchup schedule and playoff configuration could not be simulated.`)
  const adjustedPeriods = shift ? [shift.week, ...additional.keys()].map((week) => espnHostPeriods.get(week) ?? week).join(', ') : ''
  return { odds, gaps, basis: `Uses settled ${name} ${categoryMode ? 'category results' : 'scores'}, the saved schedule and verified playoff rules.${locked && confirmed ? ' Uses the host bracket you supplied, including its locked seeds and settled results.' : locked ? ' The host’s playoff seeds and settled rounds are locked.' : config.usesConfirmedEspnRules ? ' Includes the ESPN reseeding and tie rule you supplied.' : ''}${median ? ' Includes the weekly league median.' : ''}${shift ? ` The offer is applied in scoring ${additional.size ? 'periods' : 'period'} ${adjustedPeriods}.` : ''}` }
}
