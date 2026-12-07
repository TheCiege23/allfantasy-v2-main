import 'server-only'

import { prisma } from '@/lib/prisma'
import { nativeCategoryScoringContext } from '@/lib/category-scoring/nativeCategoryScoringContext'
import { settingsForScoringWeek } from '@/lib/category-scoring/leagueScoringType'
import { resolveCanonicalLeagueRules } from '@/lib/league-runtime'
import { resolveNflRedraftPlayoffRuntime } from '@/lib/playoff-runtime/resolveNflRedraftPlayoffRuntime'
import { readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { isMatchupComplete } from '@/lib/redraft/medianGame'
import { readExtraMatchupRecord, readExtraMatchupSettings } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { nativeForecastRounds, simulateNativeTradeSeason, tradeSeasonMatchup, type SeasonScoring,
  type SeasonSample, type SettledSeasonGame, type TradeSeasonShift } from './nativeTradeSeasonSim'

const object = (value: unknown) => value != null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : null
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export type TradeForecastLeague = { id: string; season: number; sport: string; settings: unknown;
  playoffWeeksPerRound: number | null; medianGame: boolean | null }

function statLine(value: unknown) {
  const data = object(value)
  if (!data || !Object.keys(data).length) return null
  const pairs = Object.entries(data)
  return pairs.every(([, stat]) => finite(stat)) ? Object.fromEntries(pairs) as Record<string, number> : null
}

type SavedGame = { week: number; homeRosterId: string; awayRosterId: string | null; homeScore: number | null;
  awayScore: number | null; status: string; lineupSnapshots: unknown; isMedianMatchup: boolean }

export function readSettledTradeGame(row: SavedGame, scoring: SeasonScoring): SettledSeasonGame | null {
  if (!isMatchupComplete(row) || !finite(row.homeScore) || (row.awayRosterId && !finite(row.awayScore))) return null
  if (!scoring) {
    return { week: row.week, homeRosterId: row.homeRosterId, awayRosterId: row.awayRosterId,
      home: row.homeScore, away: row.awayScore }
  }
  const saved = object(row.lineupSnapshots)
  const result = object(saved?.categoryMatchup)
  const receipt = object(saved?.redraftScoring)
  const home = statLine(object(receipt?.home)?.statTotals)
  const away = row.awayRosterId ? statLine(object(receipt?.away)?.statTotals) : null
  if (!home || (row.awayRosterId && !away)) return null
  if (away) {
    if (saved?.categoryRecordMode !== scoring.recordMode || !result || !Array.isArray(result.categories)) return null
    const ids = new Set(result.categories.map((entry: unknown) => object(entry)?.categoryId))
    if (ids.size !== scoring.categories.length || scoring.categories.some(({ id }) => !ids.has(id))) return null
    const recomputed = tradeSeasonMatchup([home], [away], scoring)
    if (recomputed.home !== row.homeScore || recomputed.away !== row.awayScore || recomputed.ties !== result.ties) return null
  }
  return { week: row.week, homeRosterId: row.homeRosterId, awayRosterId: row.awayRosterId, home, away }
}

function completeRounds(rows: SavedGame[], ids: Set<string>, end: number) {
  const periods = new Map<number, Set<string>>()
  if (end < 1 || end > 100) return false
  for (const row of rows) {
    if (row.week < 1 || row.week > end || row.isMedianMatchup) return false
    const period = periods.get(row.week) ?? new Set<string>()
    for (const id of [row.homeRosterId, row.awayRosterId]) {
      if (!id) continue
      if (!ids.has(id) || period.has(id)) return false
      period.add(id)
    }
    periods.set(row.week, period)
  }
  return periods.size === end && [...periods.values()].every((row) => row.size === ids.size)
}

export async function loadNativeTradeForecast({
  league, categoryMode, project,
}: {
  league: TradeForecastLeague
  categoryMode: boolean
  project: (week: number, scoring: SeasonScoring) => Promise<TradeSeasonShift['byRoster'] | null>
}) {
  const season = await prisma.redraftSeason.findUnique({ where: { leagueId_season: { leagueId: league.id, season: league.season } },
    select: { id: true, currentWeek: true, playoffStartWeek: true, medianGame: true, status: true } })
  if (!season || ['complete', 'completed', 'setup', 'drafting'].includes(season.status)) return null
  const medianGame = league.medianGame ?? season.medianGame
  if (medianGame && categoryMode) return null
  if (readExtraMatchupSettings(league.settings).enabled) return null
  const category = categoryMode ? nativeCategoryScoringContext(league.settings, league.sport) : null
  if (categoryMode && (category?.mode !== 'h2h_category' || (category.recordMode !== 'each' && category.recordMode !== 'most'))) return null
  const scoring: SeasonScoring = category?.recordMode === 'each' || category?.recordMode === 'most'
    ? { categories: category.categories, recordMode: category.recordMode } : null
  const rules = await resolveCanonicalLeagueRules(league.id)
  if (!rules?.playoffs.teamCount || !rules.playoffs.startWeek) return null
  const result = await resolveNflRedraftPlayoffRuntime({ seasonId: season.id }, { loadRules: async () => rules })
  if (!result.ok || !result.state.settings.supported) return null
  const state = result.state
  const last = state.settings.regularSeasonEndWeek
  if (last !== state.settings.playoffStartWeek - 1 || season.playoffStartWeek !== state.settings.playoffStartWeek) return null
  const ids = new Set(state.teams.map(({ rosterId }) => rosterId))
  if (ids.size < 2 || ids.size !== state.teams.length || ids.size > 32) return null
  const rows = await prisma.redraftMatchup.findMany({ where: { seasonId: season.id, type: 'regular', week: { lte: last } },
    select: { week: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true,
      status: true, lineupSnapshots: true, isMedianMatchup: true } })
  if (!completeRounds(rows, ids, last) || rows.some((row) => !row.awayRosterId && readExtraMatchupRecord(row.lineupSnapshots))) return null
  const history: SettledSeasonGame[] = []
  const schedule: SavedGame[] = []
  const samples = new Map<string, SeasonSample[]>([...ids].map((id) => [id, []]))
  const rounds = nativeForecastRounds(state, league.playoffWeeksPerRound, readChampionshipLength(league.settings))
  if (!rounds.length) return null
  const activePlayoff = state.bracket.rounds.find((round) => round.status !== 'completed')
  if (state.bracket.generated && activePlayoff && (activePlayoff.matchups.some((game) => game.metadata.live != null) ||
    (rounds[activePlayoff.roundNumber - 1]?.[0] ?? 0) < season.currentWeek)) return null
  for (const row of rows) {
    if (!isMatchupComplete(row)) {
      if (row.week < season.currentWeek || !['scheduled', 'pending'].includes(row.status) || (row.homeScore ?? 0) !== 0 || (row.awayScore ?? 0) !== 0) return null
      schedule.push(row)
      continue
    }
    if (!row.awayRosterId) {
      history.push({ week: row.week, homeRosterId: row.homeRosterId, awayRosterId: null, home: row.homeScore ?? 0, away: null })
      continue
    }
    const periodSettings = settingsForScoringWeek(object(league.settings), league.season, row.week)
    const historical = nativeCategoryScoringContext(periodSettings, league.sport)
    if (scoring && (historical?.mode !== 'h2h_category' || historical.recordMode !== scoring.recordMode ||
      JSON.stringify(historical.categories) !== JSON.stringify(scoring.categories))) return null
    if (!scoring && (historical || object(row.lineupSnapshots)?.categoryRecordMode != null)) return null
    const game = readSettledTradeGame(row, scoring)
    if (!game || game.away == null) return null
    history.push(game)
    samples.get(row.homeRosterId)!.push(game.home)
    samples.get(row.awayRosterId)!.push(game.away)
  }
  if ([...samples.values()].some((pool) => pool.length < 3)) return null
  if (state.bracket.generated && schedule.length) return null
  const regularWeeks = schedule.map(({ week }) => week)
  const playoffWeeks = state.bracket.generated && activePlayoff ? rounds.slice(activePlayoff.roundNumber - 1).flat() : rounds.flat()
  const candidates = [...new Set([...regularWeeks, ...playoffWeeks])].filter((week) => week >= season.currentWeek).sort((a, b) => a - b)
  let shift: TradeSeasonShift | null = null
  for (const week of candidates.slice(0, 3)) {
    if (history.some((game) => game.week === week)) continue
    const byRoster = await project(week, scoring).catch(() => null)
    if (byRoster?.size && [...byRoster.keys()].every((id) => ids.has(id))) {
      shift = { week, byRoster }
      break
    }
  }
  const odds = simulateNativeTradeSeason({ state, history, schedule, samples, scoring, rounds, shift, medianGame })
  const format = scoring ? scoring.recordMode === 'each' ? 'Each category counts in the standings.' : 'Each matchup counts once in the standings.' : ''
  const base = [format, 'Uses the league’s saved schedule, scoring and playoff rules.', medianGame ? 'Includes the weekly league median.' : '', state.settings.byePlan ? 'Includes the saved bye plan.' : '',
    state.settings.seriesLengths ? 'Rounds follow the configured series lengths.' : '',
    state.settings.reseedAfterEachRound ? 'Teams are reseeded after each round.' : '', shift ? `The offer changes Week ${shift.week} only.` : 'A complete scoring period could not be projected for the offer.']
    .filter(Boolean).join(' ')
  return odds && { odds, basis: base }
}
