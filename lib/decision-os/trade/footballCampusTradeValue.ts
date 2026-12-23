import 'server-only'

import { getC2CConfig } from '@/lib/merged-devy-c2c/C2CLeagueConfig'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readStoredLeagueTradeChart, storedRookieSlotValues, type LeagueTradeChart } from '@/lib/trade-value-console/leagueTradePricing'
import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import { loadNcaafCampusDraftRates, loadNcaafClassYears, loadNcaafRedraftBase } from './ncaafRedraftContext'
import { getC2CPhaseConfig } from '@/lib/merged-devy-c2c/draft/C2CDraftOrchestration'
import { heldDevyOptionValue, qbShareFor } from './leagueAssetRules'
import { loadAvailableDevyPool } from './leagueAssetPolicy'
import { readOpenAnnualC2CDraft, savedSpecialtyDraftSlot } from './openAnnualC2CDraft'
import { combinedDraftPickValue } from './combinedC2CDraftValue'
import { resolveNcaafRosteredPlayer } from './ncaafRedraftValue'
import { DYNASTY_SEASONS, FULL_SEASON_GAMES, FUTURE_DISCOUNT } from './sportDynastyValue'
import type { TradeGradeLine } from './tradeGrade'

const SKILL = new Set(['QB', 'RB', 'WR', 'TE'])
const MIN_ANCHORS = 8
const MAX_ANCHORS = 24

/** Match the upper portions of the observed campus production and pro value distributions. */
export function campusPointsToMarket(campus: readonly number[], canton: readonly number[], collegeGames = FULL_SEASON_GAMES.NCAAF): number | null {
  const usable = (rows: readonly number[]) => rows.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => b - a)
  const campusRanks = usable(campus)
  const proRanks = usable(canton)
  const n = Math.min(campusRanks.length, proRanks.length, MAX_ANCHORS)
  if (n < MIN_ANCHORS) return null
  const sum = (rows: readonly number[]) => rows.slice(0, n).reduce((a, b) => a + b, 0)
  const proHorizon = Array.from({ length: DYNASTY_SEASONS }, (_, year) => FUTURE_DISCOUNT ** year).reduce((a, b) => a + b, 0)
  return sum(proRanks) / (sum(campusRanks) * collegeGames * proHorizon)
}

/**
 * Rescale a devy option value (priced on the dynasty Superflex 12-team PPR board) to THIS chart: 1 on that
 * board, the median ratio of skill players' values on any other dynasty chart, null on a redraft chart.
 * Exported for the open analyzer's college prospects (`lib/devy/openMarketDevy.ts`).
 */
export async function optionChartFactor(chart: LeagueTradeChart): Promise<number | null> {
  if (!chart.chartIsDynasty) return null
  if (chart.isSuperFlex && chart.leagueSize === 12 && chart.pprNfl === 1) return 1
  return medianSkillRatioToDevyBoard(chart.fcPlayers)
}

/**
 * How much of that factor a college QUARTERBACK keeps. The devy board is a superflex board, where quarterbacks are
 * worth far more than in a one-QB league, and the median above is mostly receivers and backs. Measured on the
 * chart's own quarterbacks. 1 in superflex, on a redraft chart, and where too few are listed to measure.
 */
export async function optionChartQbShare(chart: LeagueTradeChart): Promise<number> {
  if (!chart.chartIsDynasty || chart.isSuperFlex) return 1
  return qbShareToDevyBoard(chart.fcPlayers)
}

/** The same share for a caller holding a market profile (the trade evaluator). */
export async function optionChartQbShareForMarket(profile: { isDynasty: boolean; isSuperFlex: boolean; numTeams: number; ppr: 0 | 0.5 | 1 }): Promise<number> {
  if (!profile.isDynasty || profile.isSuperFlex) return 1
  const own = await readStoredLeagueTradeChart({ isDynasty: true, numQbs: 1, numTeams: profile.numTeams, ppr: profile.ppr })
  return qbShareToDevyBoard(own.players)
}

async function qbShareToDevyBoard(players: LeagueTradeChart['fcPlayers']): Promise<number> {
  const [qb, all] = await Promise.all([medianSkillRatioToDevyBoard(players, new Set(['QB'])), medianSkillRatioToDevyBoard(players)])
  return qb != null && all != null && all > 0 ? Math.min(1, qb / all) : 1
}

/**
 * The same factor for a caller that holds a market profile rather than a `LeagueTradeChart` — the trade
 * evaluator, which prices on `getFantasyCalcPlayers(labelCtx)`. Reads the stored chart for that profile
 * (DB-first, no provider call) and applies the identical rule, so a prospect is rescaled the same way on
 * both surfaces (2026-11-28).
 */
export async function optionChartFactorForMarket(profile: { isDynasty: boolean; isSuperFlex: boolean; numTeams: number; ppr: 0 | 0.5 | 1 }): Promise<number | null> {
  if (!profile.isDynasty) return null
  if (profile.isSuperFlex && profile.numTeams === 12 && profile.ppr === 1) return 1
  const own = await readStoredLeagueTradeChart({ isDynasty: true, numQbs: profile.isSuperFlex ? 2 : 1, numTeams: profile.numTeams, ppr: profile.ppr })
  return medianSkillRatioToDevyBoard(own.players)
}

async function medianSkillRatioToDevyBoard(players: LeagueTradeChart['fcPlayers'], positions: ReadonlySet<string> = SKILL): Promise<number | null> {
  const reference = await readStoredLeagueTradeChart({ isDynasty: true, numQbs: 2, numTeams: 12, ppr: 1 })
  const values = new Map(reference.players.filter((p) => p.player.sleeperId && p.value > 0).map((p) => [p.player.sleeperId, p.value]))
  const ratios = players.flatMap((p) => {
    const base = values.get(p.player.sleeperId)
    return base && p.value > 0 && positions.has(p.player.position) ? [p.value / base] : []
  }).sort((a, b) => a - b)
  return ratios.length >= MIN_ANCHORS ? ratios[Math.floor(ratios.length / 2)]! : null
}

export async function loadFootballCampusTradeEvidence(
  league: { id: string; platform?: string | null; season?: number | null },
  chart: LeagueTradeChart,
) {
  if (!league.season || !isNativePlatform(league.platform)) return null
  const [config, campus, optionFactor, qbShare] = await Promise.all([
    getC2CConfig(league.id),
    loadNcaafRedraftBase({ id: league.id, platform: league.platform, settings: null, campusOnly: true }),
    optionChartFactor(chart),
    optionChartQbShare(chart).catch(() => 1),
  ])
  if (!config || config.collegeScoringSystem !== 'ppr' || !campus.ok || campus.base.window.season !== league.season || (optionFactor == null && config.standingsModel !== 'separate')) return null
  const proWeight = config.hybridProWeight ?? 60
  if (config.standingsModel === 'hybrid' && (!(proWeight > 0) || proWeight > 100)) return null
  const campusWeight = config.standingsModel === 'hybrid' ? (100 - proWeight) / proWeight : 1
  const { rostered, perGameByRosterId, replacementFor, window } = campus.base
  const replacement = await replacementFor([...SKILL])
  /*
   * A freshman helps the college side for years, not weeks. Before 2026-12-22 only this season's remaining weeks
   * counted, so in December every college player's own points were worth nothing. He now counts until he can enter
   * the NFL draft (three years out of high school), each later season at the 15% a year discount the dynasty grades
   * use. A class not on file counts this season only.
   */
  const classYears = await loadNcaafClassYears(league.platform, rostered.map((p) => p.rosterPlayerId), league.season, true)
    .catch(() => new Map<string, number>())
  const collegeGames = (id: string): number => {
    let games = window.weeks
    const later = Math.max(0, 3 - (classYears.get(id) ?? 3))
    for (let year = 1; year <= later; year++) games += FULL_SEASON_GAMES.NCAAF * FUTURE_DISCOUNT ** year
    return games
  }
  const production = new Map<string, number>()
  for (const p of rostered) {
    const line = perGameByRosterId.get(p.rosterPlayerId)
    const position = (line?.position ?? p.position ?? '').toUpperCase()
    const free = replacement.get(position)
    if (line && free && SKILL.has(position)) production.set(p.rosterPlayerId, Math.max(0, line.perGame - free.perGame))
  }
  const separate = config.standingsModel === 'separate'
  const sharedRate = campusPointsToMarket(
    [...production.values()],
    chart.fcPlayers.filter((p) => p.player.sleeperId && SKILL.has(p.player.position)).map((p) => p.value),
  )
  const marketRate = separate ? 1 : sharedRate
  if (marketRate == null) return null

  /** His college points over a free player for the seasons he has left there, and his pro future on this chart. */
  const worthOf = (asset: Extract<TradeAssetInput, { kind: 'player' }>, line: TradeGradeLine): { campus: number; pro: number } | null => {
    const player = resolveNcaafRosteredPlayer({ ...asset, name: asset.name ?? line.name }, rostered)
    const points = player.ok ? production.get(player.player.rosterPlayerId) : null
    if (!player.ok || points == null || line.marketValue == null) return null
    const position = perGameByRosterId.get(player.player.rosterPlayerId)?.position ?? player.player.position
    return { campus: points * collegeGames(player.player.rosterPlayerId), pro: line.marketValue * (optionFactor ?? 0) * qbShareFor(position, qbShare) }
  }

  const phase = getC2CPhaseConfig(config, 'merged_rookie_college')
  let combinedBoard: Promise<number[]> | undefined
  let openDraft: ReturnType<typeof readOpenAnnualC2CDraft> | undefined
  return {
    season: window.season,
    weeks: window.weeks,
    separate,
    async combinedPick(pick: Extract<TradeAssetInput, { kind: 'pick' }>) {
      if (!config.mergedRookieCollegeDraft || separate || (phase.draftType !== 'snake' && phase.draftType !== 'linear') || optionFactor == null) return null
      const open = await (openDraft ??= readOpenAnnualC2CDraft(league.id).catch(() => null))
      const draftYear = open?.year ?? chart.pickSlots?.draftYear ?? window.season + 1
      const canton = storedRookieSlotValues(chart, draftYear)
      if (!canton.length) return null
      const campus = await (combinedBoard ??= (async () => {
        const held = new Set(rostered.map((player) => player.rosterPlayerId))
        const prospects = (await loadAvailableDevyPool(league.id, { season: window.season, held: [...held] }))
          .filter((prospect) => !held.has(prospect.devyPlayerId))
        const rates = await loadNcaafCampusDraftRates(prospects, window.season)
        return prospects.flatMap((prospect) => {
          const line = rates.get(prospect.devyPlayerId)
          const free = replacement.get((line?.position ?? '').toUpperCase())
          if (!line || !free) return []
          const option = heldDevyOptionValue(prospect, draftYear).value
          const aboveReplacement = Math.max(0, line.perGame - free.perGame)
          return option == null ? [] : [aboveReplacement * FULL_SEASON_GAMES.NCAAF * marketRate * campusWeight + option * optionFactor * qbShareFor(prospect.position, qbShare)]
        })
      })())
      return combinedDraftPickValue({ pick: savedSpecialtyDraftSlot(pick, open), campus, canton, teams: pick.year === open?.year ? open.teams : chart.leagueSize,
        nextDraftYear: draftYear, rounds: pick.year === open?.year ? open.rounds : phase.rounds })
    },
    price(asset: Extract<TradeAssetInput, { kind: 'player' }>, line: TradeGradeLine): number | null {
      const worth = worthOf(asset, line)
      if (!worth) return null
      return separate ? worth.campus : worth.pro + worth.campus * marketRate * campusWeight
    },
    /** Separate standings only: his college points and his pro future on the pro chart's scale, for one letter over both. */
    ...(separate && sharedRate != null && optionFactor != null ? {
      combinedPrice(asset: Extract<TradeAssetInput, { kind: 'player' }>, line: TradeGradeLine): number | null {
        const worth = worthOf(asset, line)
        return worth ? worth.pro + worth.campus * sharedRate : null
      },
    } : {}),
  }
}


/** One stored Campus board per chart for the main grade and its counter offers. */
export function createFootballCombinedPickQuote(league: { id: string; platform?: string | null; season?: number | null }) {
  const boards = new WeakMap<LeagueTradeChart, ReturnType<typeof loadFootballCampusTradeEvidence>>()
  return (chart: LeagueTradeChart) => async (pick: Extract<TradeAssetInput, { kind: 'pick' }>) => {
    let board = boards.get(chart)
    if (!board) {
      board = loadFootballCampusTradeEvidence(league, chart).catch(() => null)
      boards.set(chart, board)
    }
    return (await board)?.combinedPick(pick).catch(() => null) ?? null
  }
}
