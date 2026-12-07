import 'server-only'

import { prisma } from '@/lib/prisma'
import { importedCategoryCacheKey, parseImportedCategoryPairs, yahooRosterId } from '@/lib/import-os/collector/importedCategorySnapshots'
import { categoryRecord, importedCategoryComponents, importedCategoryDisplayTotals, importedEspnCategoryTie, importedEspnCategoryMinimum, importedYahooCategoryMinimum, importedFantraxRegularTies, readImportedCategoryRules } from './importedCategoryRules'
import { providerTradeNames } from './importedPlayoffRules'
import { tradeSeasonMatchup, type SeasonScoring, type SettledSeasonGame } from './nativeTradeSeasonSim'

type Team = { externalId: string; wins: number; losses: number; ties: number }
type League = { sport: string; platform: string; platformLeagueId: string; season: number; settings: unknown }
type Scoring = NonNullable<SeasonScoring>
type History = { history: SettledSeasonGame[]; scoring: Scoring; displayOnly: boolean; gaps: string[] }
type Missing = { history?: never; scoring?: never; displayOnly?: never; gaps: string[] }

export function categoryRecordsMatch(teams: Team[], games: SettledSeasonGame[], scoring: Scoring) {
  const tally = new Map(teams.map(({ externalId }) => [externalId, { wins: 0, losses: 0, ties: 0 }]))
  for (const game of games) {
    const home = tally.get(game.homeRosterId)
    const away = game.awayRosterId && tally.get(game.awayRosterId)
    if (!home || !away || game.away == null) return false
    const score = tradeSeasonMatchup([game.home], [game.away], scoring, true)
    const each = scoring.recordMode === 'each'
    home.wins += each ? score.home : Number(score.home > score.away)
    away.wins += each ? score.away : Number(score.away > score.home)
    home.losses += each ? score.away : Number(score.home < score.away)
    away.losses += each ? score.home : Number(score.away < score.home)
    const ties = each ? score.ties : Number(score.home === score.away)
    home.ties += ties
    away.ties += ties
  }
  return teams.every((team) => {
    const record = tally.get(team.externalId)!
    return record.wins === team.wins && record.losses === team.losses && record.ties === team.ties
  })
}

export async function loadImportedCategoryHistory(league: League, settled: SettledSeasonGame[], teams: Team[]): Promise<History | Missing> {
  const provider = providerTradeNames[league.platform] ?? 'Your provider'
  const config = readImportedCategoryRules(league)
  if (!config.value || config.value.mode === 'roto') return {
    gaps: [`The ${provider} category rules are missing or unsupported${config.missing?.length ? ' (' + config.missing.join(', ') + ')' : ''}.`],
  }
  const rules = config.value
  const yahooMinimum = importedYahooCategoryMinimum(league, rules)
  const espnMinimum = importedEspnCategoryMinimum(league, rules)
  const minimum = yahooMinimum ?? espnMinimum ?? undefined
  const regularTie = importedEspnCategoryTie(league, rules)
  const regularCategoryTies = importedFantraxRegularTies(league, rules)
  if (regularTie === false || regularCategoryTies === null) return { gaps: [`The ${provider} regular-season category matchup tiebreaker is missing or unsupported.`] }
  if (yahooMinimum === null) return { gaps: [`The ${provider} scoring rules are missing the league’s ${league.sport === 'MLB' ? 'minimum innings pitched' : 'minimum goalie appearances'}.`] }
  const periods = [...new Set(settled.map(({ week }) => week))]
  if (periods.length < 3) return { gaps: [`At least three settled ${provider} category scoring periods are needed.`] }
  const rows = await prisma.sportsDataCache.findMany({ where: { cacheKey: { in: periods.map((week) =>
    importedCategoryCacheKey(league.platform, league.platformLeagueId, league.season, week)) } }, select: { data: true } })
  const pairs = new Map<number, ReturnType<typeof parseImportedCategoryPairs>>()
  for (const { data } of rows) {
    const snapshot = categoryRecord(data)
    if (snapshot.provider !== league.platform || snapshot.leagueId !== league.platformLeagueId ||
      snapshot.season !== league.season || typeof snapshot.week !== 'number' || !periods.includes(snapshot.week)) continue
    pairs.set(snapshot.week, parseImportedCategoryPairs(snapshot.pairs))
  }
  const componentGames: SettledSeasonGame[] = []
  const displayGames: SettledSeasonGame[] = []
  const missingWeeks = new Set<number>()
  const missingInputs = new Set<string>()
  for (const game of settled) {
    const homeId = league.platform === 'yahoo' ? yahooRosterId(game.homeRosterId) ?? game.homeRosterId : game.homeRosterId
    const awayId = league.platform === 'yahoo' && game.awayRosterId ? yahooRosterId(game.awayRosterId) ?? game.awayRosterId : game.awayRosterId
    const candidates = pairs.get(game.week)?.filter((pair) => pair.roster1 === homeId && pair.roster2 === awayId ||
      pair.roster2 === homeId && pair.roster1 === awayId)
    const pair = candidates?.length === 1 ? candidates[0] : null
    if (!pair) {
      missingWeeks.add(game.week)
      continue
    }
    const [a, b] = pair.roster1 === homeId ? [pair.categories1, pair.categories2] : [pair.categories2, pair.categories1]
    const home = importedCategoryDisplayTotals(a, rules)
    const away = importedCategoryDisplayTotals(b, rules)
    if (!home || !away) {
      missingWeeks.add(game.week)
      continue
    }
    const tieStat = regularTie && 'stat' in regularTie ? regularTie.stat : undefined
    if (tieStat && (!Number.isFinite(home[tieStat]) || !Number.isFinite(away[tieStat]))) {
      missingWeeks.add(game.week)
      continue
    }
    displayGames.push({ ...game, home, away })
    const rawHome = importedCategoryComponents(a, rules, league.platform)
    const rawAway = importedCategoryComponents(b, rules, league.platform)
    for (const label of [...rawHome.missing, ...rawAway.missing]) missingInputs.add(label)
    const missingMinimum = minimum && (!Number.isFinite(rawHome.totals[minimum.stat]) || !Number.isFinite(rawAway.totals[minimum.stat]))
    if (missingMinimum) missingInputs.add(league.sport === 'MLB' ? 'innings pitched' : 'goalie appearances')
    if (!rawHome.missing.length && !rawAway.missing.length && !missingMinimum) componentGames.push({ ...game, home: rawHome.totals, away: rawAway.totals })
  }
  if (missingWeeks.size) return { gaps: [`Complete ${provider} category snapshots are missing for scoring periods ${[...missingWeeks].sort((a, b) => a - b).join(', ')}.`] }
  const recordMode = rules.mode as 'each' | 'most'
  const scoring = { categories: rules.categories, recordMode, imported: true, minimum, regularTie, regularCategoryTies }
  if (espnMinimum !== null && !missingInputs.size && categoryRecordsMatch(teams, componentGames, scoring)) {
    return { history: componentGames, scoring, displayOnly: false, gaps: [] }
  }
  if (minimum && yahooMinimum) return { gaps: [missingInputs.size
    ? `The ${provider} category history needs ${[...missingInputs].join(', ')} to apply the league’s appearance minimum.`
    : `The ${provider} category history does not reconcile after applying the league’s appearance minimum.`] }
  const displayed = { categories: rules.categories.map((category) => ({ ...category,
    computation: { kind: 'sum' as const, statKey: category.id } })), recordMode, imported: true, regularTie, regularCategoryTies }
  if (!categoryRecordsMatch(teams, displayGames, displayed)) {
    return { gaps: [`The ${provider} category snapshots disagree with the league’s record. Check category minimums, matchup ties and stat corrections.`] }
  }
  return { history: displayGames, scoring: displayed, displayOnly: true, gaps: [missingInputs.size
    ? `Trade-adjusted odds need ${provider}’s underlying inputs for ${[...missingInputs].join(', ')}.`
    : `Trade-adjusted odds need ${provider}’s exact category qualification and tie calculations.`] }
}
