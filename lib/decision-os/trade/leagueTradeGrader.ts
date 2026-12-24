import 'server-only'

import type { PricedAsset } from '@/lib/hybrid-valuation'
import { prisma } from '@/lib/prisma'
import { resolveNormalizedLeagueContext } from '@/lib/league-context-engine'
import type { NormalizedLeagueContext } from '@/lib/league-context-engine/types'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { leagueTypeBasis, type LeagueTypeBasis } from '@/lib/league/leagueTypeGrading'
import { loadLeagueForTrade, type LoadedTradeLeague } from '@/lib/trade-value-console/league-loader'
import { gradeBaseOf, gradeOnLeagueValue, isNonPlayerLine, type LeagueGrade, type LeagueGradeInput } from '@/lib/trade-value-console/leagueGrade'
import {
  applyChartTePremium,
  leagueSizePickNote,
  resolveAssets,
  resolveLeagueTradeChart,
  withDatedMarket,
  type LeagueTradeChart,
} from '@/lib/trade-value-console/leagueTradePricing'
import { marketBookFor, type ChartProfile, type DatedMarket, type MarketBook } from './datedMarket'
import { fantasyCalcSettingsForChart } from '@/lib/fantasycalc-profile-capture'
import { snapshotFromLoaded } from '@/lib/trade-value-console/quick-badges'
import type { TradeAssetInput, TradeConsolePlayerLine } from '@/lib/trade-value-console/types'
import { withBasisNote } from './basisText'
import { gradeTrade, signedGapPct, type TradeGradeLine, type TradeGradeMove, type TradeGradeView } from './tradeGrade'
import { leagueFaabNote } from '@/lib/trade-value/faabValue'
import { crownEffect, type CrownEffect } from '@/lib/king-of-the-hill/tradeRisk'
import { asOtherTeam, partnerHolding, teamFit, withTeamLetters, type DealTeam, type DealTeams } from './teamGrade'
import { createDealTeams } from './loadDealTeams'
import { nflNowShares } from './nflNowShare'
import {
  rosterSpotBasisSentence,
  rosterSpotCredit,
  rosterSpotPrice,
  type RosterSpotCredit,
  type RosterSpotPrice,
} from '@/lib/trade-value/rosterSpotCharge'
import { tradeValueAsOf, tradeValueSourceOf } from './valueSource'
import { loadRosterNeedFactors, loadViewerNeedFactors, type NeedFactors } from '@/lib/trade-value/viewerNeedFactors'
import { unpriceableReason, type GradeInputs, type NativeNameLookup } from './tradeGradeInputs'
import { playerIdSpaceFor, providerNameInChartOrder, resolveTradePlayers } from './tradePlayers'
export { providerNameInChartOrder } from './tradePlayers'
import { proposalEligibilityReason } from '@/lib/trade-value-console/tradeEligibility'
import { createNcaafLeagueGrader } from './ncaafLeagueGrader'
import { createSportPointsGrader } from './sportPointsGrader'
import { importedTradeRosterSlots } from './importedPlayoffRules'
import { nativeWeeklyLeague } from '@/lib/core-app/weeklyCapabilities'
import { isNonStarterSlot } from '@/lib/redraft/lineupValidation'
import { createFootballTradeFormatGrader } from './footballTradeFormatGrade'
import { createFootballCombinedPickQuote } from './footballCampusTradeValue'
import { createFootballCampusDraftGrader } from './footballCampusDraftGrade'
import { createGuillotineGrader } from './guillotineGrader'
import { createZombieGrader } from './zombieGrader'
import { createLeagueAssetPolicy } from './leagueAssetPolicy'
import { chartRankedDraftBoard, devyBasisNotes, KEEPER_PICK_SEASON_SHARE, redraftSeasonPickOverall } from './leagueAssetRules'
import { belowChartFloorNote } from '@/lib/trade-value/belowChartFloor'
import { baseChartNote, isAdjustableChartLine } from '@/lib/trade-value/baseChartPrice'
import { projectedPicksNote } from '@/lib/trade-value/pickSlotProjection'
import { isPirateLeague } from '@/lib/trade-intel/pirateSteal'
import {
  moveBoardPlayerValues,
  loadBoardMarketInputs,
  loadTradeMarketOverlay,
  sleeperIdOfLine,
} from '@/lib/trade-value-console/tradeMarketOverlay'
import { bookKey } from '@/lib/trade-market/formatMarkets'
import { lineupProfileFromSettings } from '@/lib/league/lineupProfile'
import { resolveConceptGrading } from './conceptGradingRegistry'
import {
  DRAFT_BOARD_UNAVAILABLE_REASON,
  DRAFT_BOARD_WINDOW_HALF_WIDTH,
  draftBoardBasisNote,
  priceDraftBoardPicks,
  type LiveDraftBoard,
  type LiveDraftBoardPlayer,
} from '@/lib/trade-value-console/draftBoardPickPricing'

type PickInput = Extract<TradeAssetInput, { kind: 'pick' }>
/** A pick in a startup/redraft draft being run now — priced from that draft's board, never the pick market. */
const isBoardPick = (a: TradeAssetInput): a is PickInput & { liveBoardOverall: number } =>
  a.kind === 'pick' && a.liveBoardOverall != null

/**
 * 🛑 THE LEARNED MARKET IN EVERY GRADE (owner's call, 2026-11-22 — trade learning, step 4).
 *
 * What managers actually paid in completed trades (`lib/trade-market/formatMarkets.ts`: one market per
 * dynasty/redraft × 1QB/superflex book) and how leagues with this lineup pay for a position
 * (`computeLineupFactors`) were applied ONLY by the trade console. Every other surface — pending offers, the
 * Trade Center, Chimmy, notifications, the trade finder — graded on the bare chart, so the same deal could
 * read one letter in the console and another on the offer card.
 *
 * Now every grade from `createLeagueTradeGrader` carries the same overlay, read from the same rows, as a
 * visible per-line adjustment beside the chart value (never a silent rewrite). A line moves only when the
 * chart priced it and the market measured that player in this book; anything else grades exactly as before.
 * ⚠ NEVER ON A DATED GRADE: a completed trade priced on its own day (`atMarket`) or a `marketless` grader must
 * not read today's market. `TRADE_MARKET_IN_GRADES=off` turns it off for every surface but the console.
 */
export const TRADE_MARKET_IN_GRADES_ENV = 'TRADE_MARKET_IN_GRADES'
export function tradeMarketInGradesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env[TRADE_MARKET_IN_GRADES_ENV] ?? '').trim().toLowerCase() !== 'off'
}

/**
 * The ONE trade grade, computed. Every surface that shows a letter for a deal that has not happened
 * yet — the Trade Center, pending-offer cards on /core and the league page, the /core Trades list,
 * Chimmy — reaches `gradePricedSides` below, and only through it. See `./tradeGrade.ts` for the
 * decision and the measurement behind it.
 *
 * Two entry points, one path:
 *   - `gradePricedSides` — for a caller that has already priced both sides with `resolveAssets`
 *     (the console, which needs the priced assets for its driver model too);
 *   - `createLeagueTradeGrader` — for everyone else: loads the league and its chart ONCE, then
 *     prices and grades as many deals as the caller has (a panel of pending offers) on that chart.
 *
 * Roster fit is separate from the shared trade-value letter. Completed trades cannot reconstruct
 * the pre-trade roster, so changing the letter with current need made calculator C/C become email
 * D/B. Every letter now uses chart + league scoring; personal utility remains explicit below it.
 * ROSTER NEED IS THE VIEWER'S, AND ONLY WHEN THE VIEWER IS THE `give` SIDE. The need model asks
 * what each asset is worth to the viewer's own roster (`loadViewerNeedFactors`), so it is priced
 * only when the caller says the deal is seen from the viewer's side. A commissioner looking at two
 * other managers' offer gets the league's chart and scoring, no need, and `needGap` says why.
 */

export type NeedScope = {
  leagueId: string
  userId: string
  sport: string
  starters: unknown
  /**
   * Price need for THIS roster instead of the user's claimed one — how the nightly trade agent asks
   * whether the partner's roster gains, when the partner has no AllFantasy account to look up.
   */
  playerData?: unknown
}

/** Price-independent: a line counts as a move only when this league's value differs from market. */
function movesOf(leagueGrade: LeagueGrade): TradeGradeMove[] {
  const out: TradeGradeMove[] = []
  const collect = (side: 'give' | 'get', lines: TradeConsolePlayerLine[]) => {
    for (const l of lines) {
      const adjustments = l.valueAdjustments ?? []
      if (l.leagueValue == null || adjustments.length === 0 || l.leagueValue === l.marketValue) continue
      out.push({ side, name: l.name, base: l.marketValue, leagueValue: l.leagueValue, reasons: adjustments.map((a) => a.reason) })
    }
  }
  collect('give', leagueGrade.giveLines)
  collect('get', leagueGrade.getLines)
  return out
}

/**
 * The grade's lines, each with the evidence that priced it and when that evidence was captured
 * (`./valueSource.ts`). `priced` is index-aligned with the lines — `gradeOnLeagueValue` maps its input
 * lines in order — so each line reads the `PricedAsset` it came from. Exported for tests.
 */
export function linesOf(
  leagueGrade: Pick<LeagueGrade, 'giveLines' | 'getLines'>,
  priced: { give: ReadonlyArray<PricedAsset>; get: ReadonlyArray<PricedAsset> } = { give: [], get: [] },
  chartSyncedAt: string | null = null,
): TradeGradeLine[] {
  const one = (side: 'give' | 'get') => (l: TradeConsolePlayerLine, i: number): TradeGradeLine => {
    const valueSource = tradeValueSourceOf(priced[side][i], l)
    const scope = l.projectionScope
    return {
      side,
      assetKind: l.pricedSource === 'pick' ? 'pick' : l.pricedSource === 'faab' ? 'faab' : 'player',
      name: l.name,
      marketValue: l.unpriced ? null : l.marketValue,
      leagueValue: l.leagueValue ?? null,
      source: l.dataSource ?? null,
      valueSource,
      valueAsOf: priced[side][i]?.valueAsOf ?? tradeValueAsOf(valueSource, chartSyncedAt),
      valueScope: valueSource === 'league_idp' && scope?.season && scope?.week ? `${scope.season} week ${scope.week}` : null,
    }
  }
  return [...leagueGrade.giveLines.map(one('give')), ...leagueGrade.getLines.map(one('get'))]
}

/**
 * The roster-spot charge for a deal priced on `chart` (`lib/trade-value/rosterSpotCharge.ts`), or null for
 * an even player count. Players are the lines that hold a roster spot: not picks, not FAAB, not a devy
 * prospect (who sits on a devy slot).
 */
export function rosterSpotFor(
  chart: Pick<LeagueTradeChart, 'fcPlayers' | 'leagueSize' | 'rosterSpots'>,
  giveLines: readonly TradeConsolePlayerLine[],
  getLines: readonly TradeConsolePlayerLine[],
): { credit: RosterSpotCredit; price: RosterSpotPrice } | null {
  const players = (lines: readonly TradeConsolePlayerLine[]) =>
    lines.filter((l) => !isNonPlayerLine(l) && l.dataSource !== 'devy-option').length
  const givePlayers = players(giveLines)
  const getPlayers = players(getLines)
  if (givePlayers === getPlayers) return null
  const price = rosterSpotPrice({
    chartPlayers: chart.fcPlayers.map((p) => ({ name: p.player.name, value: p.value, position: p.player.position })),
    teams: chart.leagueSize,
    rosterSpots: chart.rosterSpots ?? null,
  })
  if (!price) return null
  const credit = rosterSpotCredit({ givePlayers, getPlayers, valuePerSpot: price.valuePerSpot })
  return credit ? { credit, price } : null
}

/** Add the credit to the receiving side's totals and re-take the gap — the numbers the letter is graded on. */
export function applyRosterSpotCredit(grade: Pick<LeagueGrade, 'totals'>, credit: RosterSpotCredit): void {
  const t = grade.totals
  if (credit.side === 'give') {
    t.giveLeague += credit.value
    t.giveBase += credit.value
  } else {
    t.getLeague += credit.value
    t.getBase += credit.value
  }
  t.percentDiff = t.giveLeague > 0 ? signedGapPct(t.giveLeague, t.getLeague) : 0
}


export async function gradePricedSides(args: {
  chart: LeagueTradeChart
  giveLines: TradeConsolePlayerLine[]
  getLines: TradeConsolePlayerLine[]
  /** Already through `applyChartTePremium`. Index-aligned with the lines. */
  givePriced: PricedAsset[]
  getPriced: PricedAsset[]
  /** Estimate separate roster utility for the viewer, who is the `give` side. */
  need: NeedScope | null
  /** Both teams' rosters and standings (`./loadDealTeams.ts`), so each gets its own letter. Absent: need alone, the viewer's. */
  teams?: (DealTeams & { nflSeasonLeft?: number | null }) | null
  /** Why this deal cannot be graded at all, when the caller already knows (e.g. no league). */
  withheld?: string | null
  /** Explicit global analyzer mode: price on the market chart without requiring league settings. */
  allowGenericMarketGrade?: boolean
  /** Sentences the basis must carry about how some lines were priced (e.g. devy prospects). */
  basisNotes?: readonly string[]
  marketZeroSide?: 'give' | 'get'
  /**
   * The AllFantasy trade market's move per line, index-aligned with the lines. The trade console and
   * `createLeagueTradeGrader` (every other surface, on today's chart) pass it; a caller that omits it grades
   * on the bare chart.
   */
  tradeMarket?: LeagueGradeInput['tradeMarket']
  /** The measured lineup move per line, and the sentence for an unusual lineup that got none. Passed alongside `tradeMarket`. */
  lineup?: LeagueGradeInput['lineup']
  lineupNote?: string | null
  /** The learned pick market's move per pick line (`TRADE_LEARNED_PICKS=on`). Absent: picks priced as before. */
  learnedPicks?: LeagueGradeInput['learnedPicks']
  mark?: (name: string) => void
}): Promise<{ leagueGrade: LeagueGrade; grade: TradeGradeView; needFactors: NeedFactors | null }> {
  const { chart } = args

  const teams = args.teams ?? null
  const partner = teams ? teams.partner ?? partnerHolding(teams, (team) => {
    const ids = new Set(team.ids.map((id) => id.replace(/^sleeper:/, '')))
    return args.getLines.filter((l) => !isNonPlayerLine(l) && ids.has(sleeperIdOfLine(l) ?? '')).length
  }) : null

  let needFactors: NeedFactors | null = null
  let partnerNeed: NeedFactors | null = null
  if (chart.marketCtx && args.need) {
    const toNeed = (lines: TradeConsolePlayerLine[], priced: PricedAsset[]) =>
      lines.map((l, i) => ({
        name: l.name,
        position: isNonPlayerLine(l) ? null : l.position,
        base: gradeBaseOf(l, priced[i]),
        injuryStatus: l.injuryStatus,
        sleeperId: isNonPlayerLine(l) ? null : sleeperIdOfLine(l),
        isPick: l.pricedSource === 'pick',
      }))
    const needArgs = {
      leagueId: args.need.leagueId,
      sport: args.need.sport,
      starters: args.need.starters,
      // The book the learned tables were measured in — the grade's own chart.
      book: bookKey(marketBookFor(chart)),
      give: toNeed(args.giveLines, args.givePriced),
      get: toNeed(args.getLines, args.getPriced),
    }
    ;[needFactors, partnerNeed] = await Promise.all([
      args.need.playerData !== undefined
        ? loadRosterNeedFactors({ ...needArgs, playerData: args.need.playerData })
        : loadViewerNeedFactors({ ...needArgs, userId: args.need.userId, ...(teams?.you?.window ? { posture: false } : {}) }),
      // The same question from the other side: what they send is what the viewer receives.
      partner ? loadRosterNeedFactors({ ...needArgs, playerData: partner.playerData, give: needArgs.get, get: needArgs.give, subject: 'they' }) : null,
    ])
    args.mark?.('need_factors')
  }

  const leagueGrade = gradeOnLeagueValue({
    giveLines: args.giveLines,
    getLines: args.getLines,
    givePriced: args.givePriced,
    getPriced: args.getPriced,
    league: chart.marketCtx ? { scoringSettings: chart.marketCtx.scoring.settings } : null,
    chart: { dynasty: chart.chartIsDynasty, superflex: chart.isSuperFlex, teams: chart.leagueSize, ppr: chart.pprNfl },
    needFactors: null,
    tradeMarket: args.tradeMarket ?? null,
    lineup: args.lineup ?? null,
    lineupNote: args.lineupNote ?? null,
    learnedPicks: args.learnedPicks ?? null,
  })

  const withNeed = (factors: NeedFactors) => gradeOnLeagueValue({
    giveLines: args.giveLines,
    getLines: args.getLines,
    givePriced: args.givePriced,
    getPriced: args.getPriced,
    league: chart.marketCtx ? { scoringSettings: chart.marketCtx.scoring.settings } : null,
    chart: { dynasty: chart.chartIsDynasty, superflex: chart.isSuperFlex, teams: chart.leagueSize, ppr: chart.pprNfl },
    needFactors: factors,
    tradeMarket: args.tradeMarket ?? null,
    lineup: args.lineup ?? null,
    lineupNote: args.lineupNote ?? null,
    learnedPicks: args.learnedPicks ?? null,
  })
  const rosterFitGrade = needFactors && !needFactors.gap ? withNeed(needFactors) : null
  // Priced on the same lines, so the partner's `get` factors belong to the viewer's `give` lines.
  const partnerFitGrade = partnerNeed && !partnerNeed.gap
    ? withNeed({ give: partnerNeed.get, get: partnerNeed.give, gap: null }) : null

  /*
   * 🛑 AN UNEVEN DEAL COSTS ROSTER SPOTS (trade grade audit, 2026-10-09). The side receiving more players
   * must drop to make room; the side receiving fewer gains a spot to fill. Summing quoted prices ignored
   * that, and 447 real trades showed the cost: the many-player side read a median 7.9% ahead. The side
   * receiving fewer players is credited one last-roster-spot player per player of difference
   * (`rosterSpotCharge.ts` holds the measurement), as a visible line, before the gap is taken.
   */
  const spot = rosterSpotFor(chart, args.giveLines, args.getLines)
  if (spot) applyRosterSpotCredit(leagueGrade, spot.credit)

  const placeholder = [...leagueGrade.giveLines, ...leagueGrade.getLines].find((l) => l.dataSource === 'placeholder')
  leagueGrade.valueBasis.needGap = args.need ? needFactors?.gap ?? null : null
  const addNote = (note: string) => { leagueGrade.valueBasis.label = withBasisNote(leagueGrade.valueBasis.label, note) }
  addNote((chart.valuationGaps ?? []).join(' '))
  addNote((args.basisNotes ?? []).join(' '))
  if (chart.faabState && [...args.givePriced, ...args.getPriced].some((p) => p.position === 'FAAB')) {
    addNote(leagueFaabNote(chart.faabState))
  }
  const chartNote = baseChartNote([...args.giveLines, ...args.getLines])
  if (chartNote) addNote(chartNote)
  if (spot) addNote(rosterSpotBasisSentence(spot.credit, spot.price))
  const withheld =
    args.withheld ??
    proposalEligibilityReason(chart.proposalRules, [...args.giveLines, ...args.getLines]) ??
    (chart.marketCtx || args.allowGenericMarketGrade ? null : 'League settings are unavailable, so this league trade cannot be graded.') ??
    (placeholder ? `${placeholder.name} is priced from a placeholder, not a real value.` : null)

  // Only a dynasty chart holds later seasons, and only a deal with a team behind it is weighed by the standings.
  const withNowShares = (lines: TradeGradeLine[]): TradeGradeLine[] => {
    if (!chart.chartIsDynasty || !(teams?.you?.window || partner?.window)) return lines
    const shares = nflNowShares({
      chart: chart.fcPlayers,
      seasonLeft: teams?.nflSeasonLeft ?? null,
      lines: [...args.giveLines, ...args.getLines].map((l) => ({
        kind: l.pricedSource === 'pick' ? 'pick' as const : l.pricedSource === 'faab' ? 'faab' as const : l.dataSource === 'devy-option' ? 'prospect' as const : 'player' as const,
        sleeperId: sleeperIdOfLine(l),
      })),
    })
    return lines.map((line, i) => ({ ...line, nowShare: shares[i] ?? null }))
  }

  const t = leagueGrade.totals
  const grade = gradeTrade({
    giveValue: t.giveLeague,
    getValue: t.getLeague,
    giveMarket: t.giveBase,
    getMarket: t.getBase,
    unpriced: t.unpriced,
    giveCount: args.giveLines.length,
    getCount: args.getLines.length,
    basis: leagueGrade.valueBasis.label,
    scoringApplied: leagueGrade.valueBasis.scoringAdjusted,
    needApplied: leagueGrade.valueBasis.needAdjusted,
    needGap: args.need ? needFactors?.gap ?? null : null,
    // One line per traded asset — completed-trade pricing and every per-asset table rely on it — so the
    // roster-spot credit travels as its own field, already inside the totals above.
    lines: withNowShares(linesOf(leagueGrade, { give: args.givePriced, get: args.getPriced }, chart.fcSyncedAt ?? null)),
    moves: movesOf(leagueGrade),
    withheld,
    rosterSpot: spot?.credit ?? null,
    marketZeroSide: args.marketZeroSide,
  })
  /*
   * 🛑 THE YOUR-TEAM LETTER (Guap's ruling, 2026-10-10). On the viewer's own trades — `need` is only ever
   * set from the viewer's side — the headline moves onto the roster fit and the league-value grade is
   * kept in `market` (`withYourTeamLetter`). Every viewer surface (Trade Center, offers, email, push,
   * Chimmy) reads this one view, so they change together; completed-trade history and the open analyzer
   * pass no `need` and keep the league-value letter.
   *
   * 🛑 AND THE OTHER TEAM'S (owner, 2026-12-22). Their letter was the exact opposite of yours, so nobody could ever
   * both win. It is now taken on their own roster and standings, read the same way; contending or rebuilding moves
   * each side's letter (`./teamWindow.ts`).
   */
  if (!grade.graded) return { leagueGrade, grade, needFactors }
  const fittedFrom = (fit: LeagueGrade, sends: 'give' | 'get') => {
    const values = (lines: TradeConsolePlayerLine[]) => lines.map((l) => l.leagueValue ?? 0)
    const moves = movesOf(fit).filter((move) =>
      fit[move.side === 'give' ? 'giveLines' : 'getLines'].some((line) =>
        line.name === move.name && line.valueAdjustments?.some((adjustment) => adjustment.kind === 'need')))
    return sends === 'give'
      ? { give: values(fit.giveLines), get: values(fit.getLines), moves }
      : { give: values(fit.getLines), get: values(fit.giveLines), moves: moves.map((m) => ({ ...m, side: m.side === 'give' ? 'get' as const : 'give' as const })) }
  }
  // King of the Hill: the players the crown could cost the King, whichever side of the deal the King is on.
  const crownOf = (team: DealTeam | null | undefined, who: 'you' | 'they'): CrownEffect | null => {
    const risk = team?.crown
    if (!risk) return null
    const known = new Map([...risk.positions.keys()].map((id) => [id.replace(/^(?:sleeper:|NFL:)/i, ''), id]))
    const idsOf = (lines: readonly TradeConsolePlayerLine[]) => lines.map((l) => isNonPlayerLine(l) ? null
      : known.get(sleeperIdOfLine(l) ?? '') ?? known.get(l.playerId?.trim() ?? '') ?? null)
    const [sent, received] = [idsOf(args.giveLines), idsOf(args.getLines)]
    return crownEffect(risk, who === 'you' ? { give: sent, get: received } : { give: received, get: sent }, who)
  }
  const you = teamFit({ view: grade, side: 'give', need: null, who: 'you', window: teams?.you?.window ?? null, crown: crownOf(teams?.you, 'you'),
    fitted: rosterFitGrade && rosterFitGrade.totals.unpriced === 0 ? fittedFrom(rosterFitGrade, 'give') : null })
  const them = partner ? teamFit({ view: grade, side: 'get', need: null, who: 'they', window: partner.window, crown: crownOf(partner, 'they'),
    fitted: partnerFitGrade && partnerFitGrade.totals.unpriced === 0 ? fittedFrom(partnerFitGrade, 'get') : null }) : null
  return { leagueGrade, grade: withTeamLetters({ ...grade, rosterFit: null }, you, them), needFactors }
}

export type LeagueTradeGrader = {
  leagueId: string
  chart: LeagueTradeChart
  /** The league type every grade here is priced under, and how we know it. Also on each grade. */
  leagueType: LeagueTypeBasis
  /**
   * The league plays Pirate rules (`isPirateLeague`), so a one-way transaction in it is a STEAL, not a
   * trade — see `lib/trade-intel/pirateSteal.ts`. Read by the completed-trade grade.
   */
  pirateLeague?: boolean
  /**
   * This league's grade can price a startup/redraft live-draft pick from the draft's own remaining board
   * (`grade({ draftBoard })`): the market-chart rule in an NFL league. Anything else grades such a pick
   * by its own rule (and today withholds it).
   */
  pricesDraftBoard?: boolean
  /**
   * Price and grade one deal on this league's chart. `give` is what the graded side sends.
   * `viewerSide: true` prices the viewer's roster need, and when it can be priced the headline is the
   * YOUR-TEAM letter with the league-value grade in `market` (`withYourTeamLetter`).
   */
  grade(args: {
    give: TradeAssetInput[]
    get: TradeAssetInput[]
    viewerSide: boolean
    /** Price roster fit for this roster (the `give` side's) rather than the grader's user's. */
    needRoster?: { playerData: unknown; rosterId?: string }
    /**
     * The other team, by roster id or team id, when the surface knows it. Without it the other team is read off who
     * holds the players being received, which a deal for picks alone cannot answer.
     */
    partner?: string | null
    /**
     * Grade the `give` side on THIS team's roster and standing, by roster id or team id, when it is not the viewer's:
     * every team in a 3 to 5 team deal gets its own letter (`multiTeamTradeGrade.ts`). Its notes say "they".
     * With `partner` too, `partnerLetter` is that team's own letter: a deal planned for a team Chimmy plays.
     */
    ownTeam?: string | null
    /**
     * The remaining board of the startup/redraft draft being run now. A pick carrying `liveBoardOverall`
     * is priced from it (`draftBoardPickPricing.ts`); without it such a pick withholds the deal.
     */
    draftBoard?: LiveDraftBoard | null
  }): Promise<TradeGradeView>
  /**
   * The stored market book this league prices on (`marketContextFor` → dynasty/redraft × SF/1QB).
   * Absent when the league has no market context or does not price on the NFL market chart (a
   * college league) — such a grader cannot be priced at the time of a trade.
   */
  book?: MarketBook | null
  /**
   * The league's OWN FantasyCalc profile — the exact board its chart requests (dynasty, QBs, teams,
   * PPR; `fantasyCalcSettingsForChart`). A completed trade graded later is priced on this profile's
   * daily capture first, and on `book`'s 12-team capture only when that is missing. Present only
   * with `book`.
   */
  profile?: ChartProfile | null
  /**
   * The SAME grader on one day's stored market (`withDatedMarket`) — how a completed trade is priced
   * at the time of the trade. Not a second grader: the same `gradeOnce`, the same pricer and the same
   * `gradeTrade`, on a chart whose market rows are that day's. Present only with `book`.
   */
  atMarket?(market: DatedMarket): LeagueTradeGrader
}

/** Where "listed on another FantasyCalc chart" evidence is read from — a 7-day window, or one capture day. */
type FloorWindow = { gte: Date; lt?: Date }
const recentFloorWindow = (): FloorWindow => ({ gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) })

/**
 * Load a league's chart once and grade deals on it.
 *
 * ⚠ THE CALLER HAS ALREADY PROVEN MEMBERSHIP. Every current caller reads the league through a
 * membership-checked path first (the trades panel's owner/claim query, the /core league context,
 * Chimmy's `leagueSnapshot`), so this does not check it a second time. A new caller must do the
 * same before handing a league id here — the grader reads the viewer's roster.
 *
 * Returns null when the league cannot be read. Never throws for a single deal: `grade` returns a
 * withheld view with the reason instead.
 */
export async function createLeagueTradeGrader(args: {
  leagueId: string
  /**
   * The viewer, when there is one. Optional: a completed trade, a receipt for someone else's
   * deal or the grade email has no viewer, and then roster need is simply not priced. The league's
   * chart does not depend on it — with a league row, `marketContextFor` decides every chart input.
   */
  userId?: string | null
  /** Supply these when the caller already has them, so the league is not read twice. */
  leagueRow?: LoadedTradeLeague | null
  leagueNormCtx?: NormalizedLeagueContext | null
  /**
   * Build the league's chart without today's market (`resolveLeagueTradeChart({ marketless })`): only
   * `atMarket` grades meaningfully. For a job that prices completed trades at the time of the trade
   * and must not read today's values or trigger the FantasyCalc fetch behind them.
   */
  marketless?: boolean
  completedYahoo?: boolean
}): Promise<LeagueTradeGrader | null> {
  const leagueRow =
    args.leagueRow ??
    (await loadLeagueForTrade({ leagueId: args.leagueId, userId: args.userId ?? '', membershipPreverified: true }).catch(
      () => null,
    ))
  if (!leagueRow) return null
  const leagueSnapshot = snapshotFromLoaded(leagueRow)
  const leagueNormCtx =
    args.leagueNormCtx !== undefined
      ? args.leagueNormCtx
      : args.userId
        ? await resolveNormalizedLeagueContext({ userId: args.userId, leagueId: args.leagueId })
            .then((lc) => (lc.ok ? lc.context : null))
            .catch(() => null)
        : null
  const baseChart = await resolveLeagueTradeChart({ leagueRow, leagueSnapshot, leagueNormCtx, marketless: args.marketless })
  const sport = normalizeToSupportedSport(leagueSnapshot.sport)
  /*
   * The league type every grade from this grader is priced under, and how we know it — carried ON
   * the grade so each surface can say it beside the letter (Guap, 2026-09-25: the manager must be
   * told how much their league type matters). Withheld grades carry it too: "not graded" in a
   * league we assumed was redraft is also worth a confirm.
   */
  const leagueType = leagueTypeBasis({
    settings: leagueRow.settings,
    leagueType: leagueRow.leagueType,
    leagueVariant: leagueRow.leagueVariant,
    platform: leagueRow.platform ?? null,
  })
  const withType = (view: TradeGradeView): TradeGradeView => ({ ...view, leagueType })
  /*
   * 🛑 WHICH SUB-GRADER GRADES THIS LEAGUE IS THE REGISTRY'S CALL (`./conceptGradingRegistry.ts`, Phase 5).
   * Every concept × sport names its rule there, or is withheld with a reason; a league type with no
   * entry is withheld rather than priced on the default chart. Each sub-grader below is built only
   * when the rule names it, and still reads the league's raw type for its own costs and refusals.
   */
  const grading = resolveConceptGrading({ type: leagueType.type, variant: leagueRow.leagueVariant ?? null, sport })
  const rule = grading.rule
  const footballFormat = grading.format ? createFootballTradeFormatGrader({ id: args.leagueId, platform: leagueRow.platform, season: leagueRow.season, type: leagueType.type }) : null
  const combinedPickQuote = grading.format === 'c2c_campus'
    ? createFootballCombinedPickQuote({ id: args.leagueId, platform: leagueRow.platform, season: leagueRow.season }) : null
  const campusDraft = grading.format === 'c2c_campus' ? createFootballCampusDraftGrader({
    id: args.leagueId, platform: leagueRow.platform, season: leagueRow.season, leagueSize: leagueRow.leagueSize, status: leagueRow.status, type: leagueType.type,
  }) : null
  // Every college football concept uses the league’s stored projections and scoring, on the basis the registry names.
  const college =
    rule.grader === 'ncaaf_college'
      ? createNcaafLeagueGrader({
          id: args.leagueId, platform: leagueRow.platform ?? null, settings: leagueRow.settings, leagueType,
          leagueSize: leagueRow.leagueSize, season: leagueRow.season, status: leagueRow.status,
        })
      : null
  /*
   * NBA, college basketball and NHL: points over replacement under the league's own rules
   * (`./sportPointsGrader.ts`, trade grade audit 2026-10-09). Before this they had no value source at
   * all and every deal was withheld. Its view is final — it never falls through to the NFL chart.
   */
  const needStarters = sport === 'NFL' && !nativeWeeklyLeague(leagueRow)
    ? importedTradeRosterSlots(sport, leagueRow.settings, leagueRow.starters)
      .filter((slot) => !isNonStarterSlot(slot))
      .map((slot) => slot === 'FLX' ? 'FLEX' : slot)
    : leagueRow.starters
  const sportPoints = rule.grader !== 'sport_points' ? null : createSportPointsGrader({
    sport,
    league: {
      id: args.leagueId,
      platform: leagueRow.platform,
      platformLeagueId: leagueRow.platformLeagueId,
      settings: leagueRow.settings,
      starters: leagueRow.starters,
      leagueType: leagueType.type,
      leagueSize: leagueRow.leagueSize ?? null,
      season: leagueRow.season ?? null,
      status: leagueRow.status ?? null,
    },
  })
  /*
   * A guillotine league (NFL and every daily sport incl. NCAAB and soccer): points over the free agent for the same lineup slot, over the weeks a team
   * can expect to survive, and FAAB at its purchasing power (`./guillotineGrader.ts`, Guap 2026-10-11).
   * Its view is final — the market chart priced a 4 FLEX + 1 SUPER_FLEX lineup on the 2-QB board and FAAB
   * as a flat share of the budget.
   */
  const guillotine = rule.grader !== 'guillotine' ? null : createGuillotineGrader({
    sport,
    leagueType: leagueType.type,
    leagueVariant: leagueRow.leagueVariant ?? null,
    league: { id: args.leagueId, platform: leagueRow.platform, settings: leagueRow.settings, leagueSize: leagueRow.leagueSize ?? null },
  })
  const zombie = rule.grader !== 'zombie' ? null : createZombieGrader({
    leagueType: leagueType.type,
    dynastyBase: leagueSnapshot.isDynasty,
    league: { id: args.leagueId, settings: leagueRow.settings, leagueSize: leagueRow.leagueSize ?? null, sport },
  })
  /* Phase 9: picks refused where nothing prices them, and devy prospects this league holds priced. */
  const assets = createLeagueAssetPolicy({
    id: args.leagueId,
    sport,
    leagueType,
    season: leagueRow.season ?? null,
    status: leagueRow.status ?? null,
    leagueSize: leagueRow.leagueSize ?? null,
  })

  /*
   * One board player's league value on `chart`, through the SAME pricer a traded player goes through —
   * memoised per chart, because the suggestions list prices many swaps on one board.
   */
  type BoardPlayerValue = { value: number | null; source: string | null; sleeperId: string | null; position: string | null; chartPriced: boolean }
  const boardValues = new WeakMap<LeagueTradeChart, Map<string, Promise<BoardPlayerValue>>>()
  const boardPlayerValue = (
    chart: LeagueTradeChart,
    p: LiveDraftBoardPlayer,
    opts: Parameters<typeof resolveAssets>[1],
  ): Promise<BoardPlayerValue> => {
    let memo = boardValues.get(chart)
    if (!memo) boardValues.set(chart, (memo = new Map()))
    // An id is passed only when it is a Sleeper id this chart carries; a draft-pool id may be another space.
    const id = p.playerId && chart.fcPlayers.some((r) => r.player.sleeperId === p.playerId) ? p.playerId : null
    const key = `${id ?? ''}|${p.name.trim().toLowerCase()}`
    const hit = memo.get(key)
    if (hit) return hit
    const run = resolveAssets([{ kind: 'player', name: p.name, ...(id ? { playerId: id } : {}) }], { ...opts, dataGaps: [] })
      .then((r): BoardPlayerValue => {
        const priced = applyChartTePremium(chart, r.priced)[0]
        const line = r.lines[0]
        return priced && !priced.unpriced
          ? {
              value: priced.value,
              source: priced.source ?? null,
              sleeperId: line ? sleeperIdOfLine(line) : null,
              position: line?.position ?? p.position ?? null,
              // The overlay moves only lines the chart priced (`buildTradeMarketOverlay`); so does the board.
              chartPriced: line != null && isAdjustableChartLine(line),
            }
          : { value: null, source: null, sleeperId: null, position: null, chartPriced: false }
      })
      .catch((): BoardPlayerValue => ({ value: null, source: null, sleeperId: null, position: null, chartPriced: false }))
    memo.set(key, run)
    return run
  }

  // The league's own starting lineup, read by the one parser the market measurement uses.
  const lineupProfile = lineupProfileFromSettings(leagueRow.settings)
  // An arrow, not a function declaration: a hoisted declaration loses the `leagueRow` null narrowing.
  // Completed Yahoo reviews use one verified chart for every asset in the trade.
  const useYahooArchive = args.completedYahoo && sport === 'NFL' && leagueRow.platform?.toLowerCase() === 'yahoo'

  const gradeOnce = async (
    chart: LeagueTradeChart,
    floorWindow: () => FloorWindow,
    useMarket: boolean,
    {
      give,
      get,
      viewerSide,
      needRoster,
      draftBoard,
      teams = null,
    }: {
      give: TradeAssetInput[]
      get: TradeAssetInput[]
      viewerSide: boolean
      needRoster?: { playerData: unknown }
      draftBoard?: LiveDraftBoard | null
      teams?: Awaited<ReturnType<typeof dealTeams>>
    },
  ): Promise<TradeGradeView> => {
    try {
      // A rule whose sub-grader did not build is a registry/factory disagreement: withhold, never fall through.
      const unwired: TradeGradeView = { graded: false, reason: 'This league type’s grading rule could not be applied, so this deal is not graded.', basis: null }
      switch (rule.grader) {
        case 'withheld':
          return { graded: false, reason: rule.reason ?? 'This league type has no trade-grading rule yet, so this deal is not graded.', basis: null }
        case 'zombie':
          return zombie ? await zombie.grade(give, get, teams) : unwired
        case 'ncaaf_college':
          // Final, like every sub-grader here: an NCAAF deal never falls through to the NFL chart (2026-11-26).
          return (college ? await college.grade(give, get, teams) : null) ?? unwired
        case 'guillotine':
          return guillotine ? await guillotine.grade(give, get, teams) : unwired
        case 'sport_points':
          return sportPoints ? await sportPoints.grade(give, get, teams) : unwired
        case 'market_chart':
          break
      }
      /*
       * A redraft league's own current-season pick is a board pick too (`redraftSeasonPickOverall`, 2026-12-02):
       * priced from the board at its slot, exactly as the draft room prices it. Today's grade only: a dated grade
       * has no board from that day.
       */
      const seasonPick = (a: TradeAssetInput): TradeAssetInput => {
        if (!useMarket || a.kind !== 'pick') return a
        const overall = redraftSeasonPickOverall({
          pick: a, sport, leagueType: leagueType.type, leagueSeason: leagueRow.season ?? null, leagueStatus: leagueRow.status ?? null,
          teams: chart.leagueSize ?? leagueRow.leagueSize ?? null,
          chartIsDynasty: chart.chartIsDynasty,
        })
        return overall == null ? a : { ...a, liveBoardOverall: overall }
      }
      // A live-draft pick handed in WITHOUT its board stays unpriced, as before: only a deal whose board picks
      // are all this season's redraft picks falls back to the league chart's own rank (`chartRankedDraftBoard`).
      const liveDraftPicks = [...give, ...get].some(isBoardPick)
      give = give.map(seasonPick)
      get = get.map(seasonPick)
      const seasonPicks = [...give, ...get].filter(isBoardPick)
      if (!draftBoard && !liveDraftPicks && seasonPicks.length > 0) {
        draftBoard = chartRankedDraftBoard(Math.max(...seasonPicks.map((a) => a.liveBoardOverall)) + DRAFT_BOARD_WINDOW_HALF_WIDTH)
      }
      // A board pick is this draft's own slot, not a future-season pick: the pick policy is not asked about it.
      const pickWhy = assets.pickRefusal([...give, ...get].filter((a) => !isBoardPick(a)))
      if (pickWhy) return { graded: false, reason: pickWhy, basis: null }
      const dataGaps: string[] = []
      const baseOpts = {
        effectiveSport: sport,
        nflCtx: useYahooArchive ? { ...chart.nflCtx, afLeagueMarketBook: undefined } : chart.nflCtx,
        waiverBudget: chart.waiverBudget,
        faabState: chart.faabState ?? null,
        dataGaps,
        fcPlayers: chart.fcPlayers,
        resolveEnrichmentIds: false,
        pickSlots: chart.pickSlots ?? null,
        ...(combinedPickQuote ? { combinedPickQuote: combinedPickQuote(chart) } : {}),
      }
      /*
       * 🛑 A STARTUP/REDRAFT LIVE-DRAFT PICK IS WORTH THE PLAYERS THE DRAFT EXPECTS THERE (owner, 2026-11-26).
       * Priced from the draft's own remaining board, each player on THIS chart by the same `resolveAssets`
       * a player line uses (and the same TE premium). A pick the board cannot price withholds the deal with
       * the board's own reason — never the generic "no value on the chart".
       */
      const boardPicks = [...give, ...get].filter(isBoardPick)
      let draftBoardQuote: ((pick: PickInput) => { value: number; source?: string | null } | null) | undefined
      let boardNote: string | null = null
      if (boardPicks.length > 0) {
        if (!draftBoard) return { graded: false, reason: DRAFT_BOARD_UNAVAILABLE_REASON, basis: null }
        /*
         * 🛑 THE MARKET MOVES A BOARD PICK THROUGH ITS PLAYERS (owner-approved, 2026-11-26). Each expected
         * player takes exactly the trade-market and lineup moves his own line would take in this grade (same
         * gate: `useMarket && tradeMarketInGradesOn()`, same helper, same clamp), BEFORE the window mean and
         * the order rule — so the pick is the mean of moved values and an earlier pick still never prices
         * below a later one. The learned PICK market is not applied: it prices rookie slots, not players.
         */
        const marketOn = useMarket && tradeMarketInGradesOn()
        const moved = new Set<string>()
        const { quotes, order, chartTail } = await priceDraftBoardPicks({
          overalls: boardPicks.map((p) => p.liveBoardOverall),
          board: draftBoard,
          fcPlayers: chart.fcPlayers,
          valueOf: async (players) => {
            const base = await Promise.all(players.map((p) => boardPlayerValue(chart, p, baseOpts)))
            // A player priced on the AF market book is already at what managers paid: nothing to move, nothing to read.
            if (!marketOn || !base.some((b) => b.chartPriced && b.value != null)) return base
            const inputs = await loadBoardMarketInputs(prisma, {
              effectiveSport: sport,
              chartIsDynasty: chart.chartIsDynasty,
              isSuperFlex: chart.isSuperFlex,
              lineup: lineupProfile,
              sleeperIds: base.filter((b) => b.chartPriced && b.sleeperId).map((b) => b.sleeperId!),
            }).catch(() => null)
            if (!inputs) return base
            const out = moveBoardPlayerValues(base, inputs)
            out.moved.forEach((m, i) => m && moved.add(`${base[i]!.sleeperId ?? ''}|${players[i]!.name}`))
            return out.values
          },
        })
        for (const p of boardPicks) {
          const q = quotes.get(p.liveBoardOverall)
          if (!q || q.value == null) return { graded: false, reason: q && 'reason' in q ? q.reason : DRAFT_BOARD_UNAVAILABLE_REASON, basis: null }
        }
        // A keeper league's LATER draft (`redraftSeasonPickOverall`): the same slot, one discount a season.
        const seasonsAhead = (pick: PickInput) =>
          leagueRow.season != null && Number.isFinite(leagueRow.season) ? Math.max(0, pick.year - leagueRow.season) : 0
        draftBoardQuote = (pick) => {
          const q = pick.liveBoardOverall != null ? quotes.get(pick.liveBoardOverall) : null
          return q && q.value != null ? { value: Math.round(q.value * KEEPER_PICK_SEASON_SHARE ** seasonsAhead(pick)), source: q.source } : null
        }
        boardNote = draftBoardBasisNote(order, { chartTail, marketMovedPlayers: moved.size }) +
          (boardPicks.some((p) => seasonsAhead(p) > 0) ? ` A later draft’s pick counts at ${Math.round(KEEPER_PICK_SEASON_SHARE * 100)}% a season.` : '')
      }
      const opts = { ...baseOpts, ...(draftBoardQuote ? { draftBoardQuote } : {}) }
      let [g, t] = await Promise.all([resolveAssets(give, opts), resolveAssets(get, opts)])
      /*
       * A skill player missing from this league's chart but listed on another FantasyCalc chart is
       * BELOW this chart, not unknown — priced at 0 and said so (`lib/trade-value/belowChartFloor.ts`).
       * One extra read, and a second pricing pass, only for a deal that has such a player.
       */
      // `?? []`: a pricing double (or an older caller's shape) may not carry the floor fields.
      const candidates = [...(g.floorCandidates ?? []), ...(t.floorCandidates ?? [])]
      if (candidates.length > 0) {
        const onAnotherChart = await loadOnAnotherFantasyCalcChart(candidates, floorWindow())
        if (onAnotherChart.size > 0) {
          const floorOpts = { ...opts, onAnotherChart }
          ;[g, t] = await Promise.all([resolveAssets(give, floorOpts), resolveAssets(get, floorOpts)])
        }
      }
      const floorNote = belowChartFloorNote([...(g.belowFloor ?? []), ...(t.belowFloor ?? [])])
      const yahooZeros = [...new Set([...(g.yahooRedraftZeros ?? []), ...(t.yahooRedraftZeros ?? [])])]
      const yahooZeroNote = yahooZeros.length ? `FantasyCalc reports zero redraft value for ${yahooZeros.join(', ')} on this market snapshot.` : null
      const pickNote = projectedPicksNote([...(g.pickProjections ?? []), ...(t.pickProjections ?? [])])
      const pickRounds = [...(g.pickRounds ?? []), ...(t.pickRounds ?? [])]
      const pickSizeNote = pickRounds.length ? leagueSizePickNote(chart.leagueSize, pickRounds) : null
      const unresolved = [...g.unresolved, ...t.unresolved]
      if (unresolved.length > 0) {
        return {
          graded: false,
          valuationGap: 'unresolved_player',
          reason: `${unresolved.slice(0, 4).join(', ')} could not be found in the ${sport} player database, so this deal is not graded.`,
          basis: null,
        }
      }
      const [gd, td] = await Promise.all([
        assets.priceDevy({ inputs: give, lines: g.lines, priced: g.priced, chart }),
        assets.priceDevy({ inputs: get, lines: t.lines, priced: t.priced, chart }),
      ])
      const givePriced = applyChartTePremium(chart, gd.priced)
      const getPriced = applyChartTePremium(chart, td.priced)
      const marketOverlay = useMarket && tradeMarketInGradesOn()
        ? await loadTradeMarketOverlay(prisma, {
            effectiveSport: sport,
            chartIsDynasty: chart.chartIsDynasty,
            isSuperFlex: chart.isSuperFlex,
            lineup: lineupProfile,
            giveLines: gd.lines,
            getLines: td.lines,
            givePriced,
            getPriced,
            teams: chart.leagueSize ?? null,
          }).catch(() => null)
        : null
      const zeroSide = (input: TradeAssetInput[], side: typeof g) => input.length > 0
        && input.every(asset => asset.kind === 'player' && asset.providerIdentity?.provider === 'yahoo')
        && side.priced.length === input.length && side.yahooRedraftZeros?.length === input.length
      const marketZeroSide = chart.nflCtx.yahooRedraftCompanion
        ? zeroSide(give, g) ? 'give' : zeroSide(get, t) ? 'get' : undefined
        : undefined
      const { grade } = await gradePricedSides({
        chart,
        teams,
        giveLines: gd.lines,
        getLines: td.lines,
        givePriced,
        getPriced,
        marketZeroSide,
        tradeMarket: marketOverlay?.tradeMarket ?? null,
        lineup: marketOverlay?.lineup ?? null,
        lineupNote: marketOverlay?.lineupNote ?? null,
        learnedPicks: marketOverlay?.learnedPicks ?? null,
        basisNotes: [
          ...(gd.pickNotes ?? []), ...(td.pickNotes ?? []),
          ...devyBasisNotes(gd, td),
          ...(floorNote ? [floorNote] : []),
          ...(yahooZeroNote ? [yahooZeroNote] : []),
          ...(pickSizeNote ? [pickSizeNote] : []),
          ...(pickNote ? [pickNote] : []),
          ...(boardNote ? [boardNote] : []),
        ],
        need: needRoster
          ? { leagueId: args.leagueId, userId: args.userId ?? '', sport, starters: needStarters, playerData: needRoster.playerData }
          : viewerSide && args.userId
            ? { leagueId: args.leagueId, userId: args.userId, sport, starters: needStarters }
            : null,
      })
      return grade
    } catch {
      return { graded: false, reason: 'This deal could not be priced just now.', basis: null }
    }
  }

  const dealTeams = createDealTeams({ leagueId: args.leagueId, userId: args.userId ?? null })
  const pirateLeague = isPirateLeague({ name: leagueRow.name, settings: leagueRow.settings })
  /*
   * Only an NFL league with a market context prices on the stored FantasyCalc books. A college league
   * grades on its own model (`ncaafLeagueGrader`) and has no dated book to be priced on.
   */
  const book = baseChart.marketCtx && sport === 'NFL' && rule.grader !== 'zombie' ? marketBookFor(baseChart) : null
  // From the BASE chart's settings, which a `marketless` chart resolves too — the same profile today's
  // chart is (or would be) fetched with.
  const profile = book ? fantasyCalcSettingsForChart(baseChart) : null
  const graderOn = (chart: LeagueTradeChart, floorWindow: () => FloorWindow, asOf: string | null): LeagueTradeGrader => {
    const dated = asOf != null
    return {
    leagueId: args.leagueId,
    chart,
    leagueType,
    pirateLeague,
    pricesDraftBoard: rule.grader === 'market_chart' && sport === 'NFL' && !dated,
    book,
    profile,
    async grade(deal) {
      const campus = await campusDraft?.(deal.give, deal.get, dated, chart)
      if (campus) return withType(campus)
      // A dated grade is never priced for roster need: the roster it would read is today's.
      // Today's learned market only on today's chart: never on a dated grade, never on a marketless grader.
      const useMarket = !dated && !args.marketless && !useYahooArchive
      const own = !dated && deal.ownTeam && !deal.viewerSide && !deal.needRoster ? await dealTeams({ ownTeam: deal.ownTeam, partner: deal.partner ?? null }) : null
      const teams = own ?? (!dated && (deal.needRoster || deal.viewerSide)
        ? await dealTeams({ needRoster: deal.needRoster ?? null, partner: deal.partner ?? null }) : null)
      const needRoster = own?.you ? { playerData: own.you.playerData, rosterId: own.you.rosterId } : deal.needRoster
      const view = await gradeOnce(chart, floorWindow, useMarket, dated ? { ...deal, viewerSide: false, needRoster: undefined } : { ...deal, needRoster, teams })
      const typed = withType(footballFormat ? await footballFormat(view, chart, [...deal.give, ...deal.get], asOf) : view)
      return own?.you ? asOtherTeam(typed, own.you) : typed
    },
    ...(book
      ? {
          atMarket(market: DatedMarket) {
            // "Below this chart" evidence from the SAME capture day, never from the week before today.
            const day = new Date(`${market.capturedOn}T00:00:00.000Z`)
            const window = { gte: day, lt: new Date(day.getTime() + 24 * 60 * 60 * 1000) }
            return graderOn(withDatedMarket(baseChart, market), () => window, day.toISOString())
          },
        }
      : {}),
    }
  }
  return graderOn(baseChart, recentFloorWindow, null)
}

/**
 * Which of these Sleeper ids FantasyCalc lists on ANY of its charts in the last week — the evidence
 * `lib/trade-value/belowChartFloor.ts` needs before it prices a player missing from THIS league's chart
 * at 0. Never throws: an unreadable table means no evidence, and the player stays unpriced (the grade
 * withholds, exactly as before).
 */
async function loadOnAnotherFantasyCalcChart(sleeperIds: readonly string[], window: FloorWindow): Promise<Set<string>> {
  const ids = [...new Set(sleeperIds)].filter(Boolean)
  if (ids.length === 0) return new Set()
  const rows = await prisma.playerValueSnapshot
    .findMany({
      where: { sleeperId: { in: ids }, source: 'FANTASYCALC', capturedAt: { gte: window.gte, ...(window.lt ? { lt: window.lt } : {}) } },
      select: { sleeperId: true },
      distinct: ['sleeperId'],
    })
    .catch(() => [] as Array<{ sleeperId: string }>)
  return new Set(rows.map((r) => r.sleeperId))
}

/** PURE. A side's assets with its conditional drops added to what it gives up. */
export function withDrops(give: GradeInputs, drops: GradeInputs): GradeInputs {
  const valuationGap = give.valuationGap ?? drops.valuationGap
  return {
    assets: [...give.assets, ...drops.assets],
    unpriceable: [...give.unpriceable, ...drops.unpriceable],
    ...(valuationGap ? { valuationGap } : {}),
  }
}

/**
 * Grade one deal from a surface's own asset shape (see `./tradeGradeInputs.ts`). A null grader —
 * the league could not be read — and an asset that cannot be priced both come back as a withheld
 * view with the reason, never as a letter drawn from part of the deal.
 */
export async function gradeDeal(
  grader: LeagueTradeGrader | null,
  args: {
    give: GradeInputs
    get: GradeInputs
    viewerSide: boolean
    /** The other team, by roster id or team id, when the surface knows it (`LeagueTradeGrader.grade`). */
    partner?: string | null
    /** Whose side this is when it is not the viewer's (`LeagueTradeGrader.grade`): that team's own letter. */
    ownTeam?: string | null
    draftBoard?: LiveDraftBoard | null
    /**
     * Players the GIVE side releases when the deal executes — an ESPN conditional drop. They leave
     * that roster for nothing, so they are priced as part of what it gives up; nobody receives them.
     * Only the dropping side's own grade moves: a partner's drop arrives nowhere, so it is never added
     * to `get` (that would credit the viewer with a player they do not receive).
     */
    giveDrops?: GradeInputs
  },
  /** Injected in tests; defaults to the DB-backed resolver (`./redraftPickBoard.ts`). */
  deps: { resolveRedraftPicks?: RedraftPickResolver } = {},
): Promise<TradeGradeView> {
  if (!grader) return { graded: false, reason: 'This league’s values could not be loaded just now.', basis: null }
  if (args.giveDrops && (args.giveDrops.assets.length || args.giveDrops.unpriceable.length)) {
    const { giveDrops, ...rest } = args
    return gradeDeal(grader, { ...rest, give: withDrops(args.give, giveDrops) }, deps)
  }
  const why = unpriceableReason(args.give, args.get)
  if (why) {
    const valuationGap = args.give.valuationGap ?? args.get.valuationGap
    return { graded: false, reason: why, basis: null, ...(valuationGap ? { valuationGap } : {}) }
  }
  /*
   * A redraft league's current-draft pick (`rdp:` id, 2026-12-02): its exact slot and the draft's own board,
   * so a trade screen grades it as the draft room does. Read only for a deal that carries one.
   */
  let { assets: give } = args.give
  let { assets: get } = args.get
  let draftBoard = args.draftBoard ?? null
  if ([...give, ...get].some((a) => a.kind === 'pick' && a.redraftPickId)) {
    const resolved = await (deps.resolveRedraftPicks ?? defaultResolveRedraftPicks)({
      leagueId: grader.leagueId, give, get, boardPriced: Boolean(grader.pricesDraftBoard),
    }).catch(() => null)
    if (resolved && 'refusal' in resolved) return { graded: false, reason: resolved.refusal, basis: null }
    if (resolved) {
      give = resolved.give
      get = resolved.get
      draftBoard ??= resolved.draftBoard
    }
  }
  return grader.grade({
    give,
    get,
    viewerSide: args.viewerSide,
    ...(args.partner ? { partner: args.partner } : {}),
    ...(args.ownTeam ? { ownTeam: args.ownTeam } : {}),
    ...(draftBoard ? { draftBoard } : {}),
  })
}

type RedraftPickResolver = typeof import('./redraftPickBoard').resolveRedraftBoardPicks
/** Dynamic: keeps the draft-room stack off every importer that never grades a redraft pick. */
const defaultResolveRedraftPicks: RedraftPickResolver = async (a) => (await import('./redraftPickBoard')).resolveRedraftBoardPicks(a)

/**
 * Names for native trade items that carry only a Sleeper id (a Trade Center proposal stores no
 * metadata). One query for the whole batch, one row per id — `SportsPlayer` holds several for many
 * players. Never throws: an unreadable table means "no names", and the grade withholds on its own.
 */
export async function loadNativePlayerNames(
  items: ReadonlyArray<{ itemType: string | null | undefined; itemReference: string | null; metadata?: unknown }>,
  /**
   * The league the items belong to. Pass it: a Fantrax, ESPN, Fleaflicker or MFL league stores THAT
   * platform's player ids, which no Sleeper lookup can name — so every trade in an imported Fantrax
   * league fell back to Fantrax's "Last, First" metadata name, matched no value on any chart, and was
   * never graded (Fantrax-scale simulation, 2026-11-07). Without it, ids are read as Sleeper ids.
   */
  leagueId?: string | null,
): Promise<NativeNameLookup> {
  const playerItems = items.filter((i) => {
    const type = String(i.itemType ?? 'player').toLowerCase()
    return !(type.includes('pick') || type.includes('faab'))
  })
  const ids = [
    ...new Set(playerItems.map((i) => i.itemReference).filter((id): id is string => typeof id === 'string' && id.length > 0)),
  ]
  const league = leagueId
    ? await Promise.resolve()
        .then(() => prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, sport: true } }))
        .catch(() => null)
    : null
  const sport = String(league?.sport ?? 'NFL').toUpperCase()
  const space = playerIdSpaceFor({ platform: league?.platform ?? null, sport })
  const found = await resolveTradePlayers(ids, { space, sport })
  const storedName = new Map<string, string>()
  if (typeof space === 'object') {
    for (const item of playerItems) {
      const meta = item.metadata as { playerName?: unknown; name?: unknown } | null
      const raw = typeof meta?.playerName === 'string' ? meta.playerName : meta?.name
      if (item.itemReference && typeof raw === 'string') {
        storedName.set(item.itemReference, providerNameInChartOrder(space.provider, raw))
      }
    }
  }
  const lookup: NativeNameLookup = (id) => {
    const identity = found.get(id)
    return identity?.ok ? identity.name : storedName.get(id) ?? null
  }
  lookup.space = space
  lookup.sport = sport
  lookup.identityFor = (id) => found.get(id)
  lookup.sleeperIdFor = (id) => {
    const identity = found.get(id)
    return identity?.ok ? identity.sleeperId ?? (space === 'sleeper' ? id : null) : null
  }
  return lookup
}
