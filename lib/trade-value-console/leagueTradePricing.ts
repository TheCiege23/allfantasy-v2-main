import { valueBookFor } from '@/lib/core-app/valueBook'
import { loadAfNflMarketQuote } from './afLeaguePlayerPrice'
import 'server-only'

import type { SportsPlayerRecord } from '@prisma/client'
import { getPlayer, searchPlayers } from '@/lib/data/players'
import { resolvePlayer } from '@/lib/shared-services/player-identity/PlayerIdentityResolver'
import { findPlayerByName, type FantasyCalcPlayer } from '@/lib/fantasycalc'
import { fantasyCalcSettingsForChart, LARGE_LEAGUE_PICK_THRESHOLD } from '@/lib/fantasycalc-profile-capture'
import { pickShareByOverall, REFERENCE_TEAMS } from '@/lib/pick-curve'
import { leagueValueForPlayer, valuePositionsAgree } from '@/lib/league-values/playerValueIdentity'
import { getFantasyCalcChartDbFirst, readFantasyCalcValuesFromDb } from '@/lib/fantasycalc-db'
import { pricePlayer, pricePick, compositeScore, type ValuationContext, type PricedAsset } from '@/lib/hybrid-valuation'
import type { SupportedSport } from '@/lib/sport-scope'
import { collapseSamePersonRows } from '@/lib/data/samePersonRows'
import {
  providerIdentityColumn,
  resolveProviderRosterPlayers,
  type ResolvedProviderPlayer,
} from '@/lib/player-identity/resolveProviderRosterPlayers'
import { declaredRollingInsightsId } from '@/lib/player-identity/declaredRollingInsightsId'
import { yahooProSport } from '@/lib/league-import/yahoo/yahooProSports'
import { prisma } from '@/lib/prisma'
import { isDefensePositionLoose, loadLeagueTradeValues } from '@/lib/league-values/leagueTradeValues'
import { resolveLeagueDefenseValue } from '@/lib/defense-values/leagueDefenseValue'
import { expandProviderRosterPositions } from '@/lib/league/importedLineupTemplate'
import { getTeamInfo, normalizePlayerName, normalizeTeamAbbrev } from '@/lib/team-abbrev'
import type { NormalizedLeagueContext } from '@/lib/league-context-engine/types'
import { budgetShareFaabValue, leagueFaabValue, waiverWire, type LeagueFaabState } from '@/lib/trade-value/faabValue'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import { resolveSportWeek } from '@/lib/season-week/seasonWeekService'
import { isTeamEliminated } from '@/lib/core-app/teamElimination'
import {
  analysisUnpricedReason,
  noPickMarketUnpricedReason,
  noSportPickMarketUnpricedReason,
  sportHasPickMarket,
  type UnpricedReason,
} from '@/lib/trade-value/unpricedReason'
import { belowChartFloorAsset, isFloorEligible } from '@/lib/trade-value/belowChartFloor'
import { AF_BASE_CHART_SOURCE } from '@/lib/trade-value/baseChartPrice'
import { marketContextFor } from '@/lib/trade-intel/marketContext'
import { pricesOnDynastyChart } from '@/lib/core-app/valueBook'
import type { LoadedTradeLeague } from './league-loader'
import { tradeFormatCoverage } from './formatCoverage'
import { rosterSpotsFromSettings } from '@/lib/trade-value/rosterSpotCharge'
import type { TradeAssetInput, TradeConsoleLeagueSnapshot, TradeConsolePlayerLine } from './types'
import {
  describeOdds,
  describeTierOdds,
  gamesPerWeekFrom,
  projectedPickPrice,
  projectionFromOrder,
  projectPickSlots,
  RULE_UNCERTAINTY,
  weeklyRecords,
  type PickSlotProjection,
} from '@/lib/trade-value/pickSlotProjection'
import { playoffSpots, regularSeasonWeeks } from '@/lib/core-app/seasonTimeline'
import { finishedSeasonOrder, loadSetDraftOrder, previousSeasonRecords } from './knownDraftOrder'

/**
 * How a trade is PRICED for one league — the chart it is priced on and the pricer that reads it.
 *
 * 🛑 MOVED OUT OF `runTradeConsoleAnalysis.ts` (2026-09-24) SO THERE IS ONE OF IT. The Trade Center
 * priced deals here and nowhere else could; every other surface (pending-offer cards, the /core
 * Trades list, Chimmy) ran its own pricer on its own chart and printed its own letter. Now the
 * console and `lib/decision-os/trade/leagueTradeGrader.ts` both call these functions, so a deal priced on
 * any surface is priced by the same code on the same chart. The function bodies are unchanged; only
 * `resolveAssets` gained `resolveEnrichmentIds`, which the grader turns off (the Decision OS shadow
 * id is a console concern and costs a resolver call per player).
 *
 * ⚠ THE CHART AND THE PRICER STAY IN ONE FILE ON PURPOSE. `__tests__/values/leagueValueWiring.test.ts`
 * requires every surface that prices players for a league to also load that league's IDP/kicker
 * board, and checks it per file. Splitting them would satisfy neither half of that guard.
 */

const STANDARD_NFL_REGULAR_SEASON = 14

/**
 * This league's FAAB state for `leagueFaabValue`, or null when it cannot be told — and FAAB then prices on
 * the linear formula exactly as before. NFL only: the season length is the league's own
 * `playoff_start_week − 1`, or the standard 14 weeks when none is on file (ESPN and manual leagues, 38 of them on
 * 2026-12-22: their FAAB kept its full September price in December), and the week FAAB bought now first helps
 * is the schedule's (`resolveSportWeek`), never a stored `current_week`. With no balances on file the state still
 * says how much season and how much waiver wire is left. Never throws.
 */
export async function loadLeagueFaabState(league: LoadedTradeLeague | null, dynastyBook = false): Promise<LeagueFaabState | null> {
  try {
    if (!league?.id || String(league.sport ?? '').toUpperCase() !== 'NFL' || !league.season) return null
    const psw = Number((league.settings ?? {})['playoff_start_week'])
    const seasonWeeks = Number.isFinite(psw) && psw >= 2 ? psw - 1 : STANDARD_NFL_REGULAR_SEASON
    const [rosters, week] = await Promise.all([
      prisma.roster.findMany({ where: { leagueId: league.id }, select: { playerData: true, faabRemaining: true } }),
      resolveSportWeek('NFL', league.season),
    ])
    if (!week.ok) return null
    // FAAB bought now first helps this week while its games have not started, else the next one.
    const firstWeek = week.state === 'upcoming' ? week.sportWeek : week.nextSportWeek ?? week.sportWeek + 1
    const balances = rosters
      .filter((r) => !isTeamEliminated({ playerData: r.playerData, league: { leagueVariant: league.leagueVariant }, eliminationRecorded: false }))
      .map((r) => r.faabRemaining)
      .filter((b): b is number => typeof b === 'number' && Number.isFinite(b) && b >= 0)
    const held = rosters.reduce((n, r) => n + getRosterPlayerIds(r.playerData).length, 0)
    return { balances, weeksLeft: Math.max(0, seasonWeeks - firstWeek + 1), seasonWeeks, wire: waiverWire(held, 'NFL', dynastyBook) }
  } catch {
    return null
  }
}

function priceFaabAsset(amount: number, budget: number, state?: LeagueFaabState | null): PricedAsset {
  /*
   * 🛑 WAS `round(clamp(amount / budget, 0, 1) * 2800)` — this console's OWN conversion, and
   * the last of the three the app used to carry. Measured 2026-09-11, $10 of FAAB out of a
   * $100 budget priced as 10 in /api/trade-evaluator, 280 here, and 180 in the canonical
   * engine: a 28x spread on one asset, across three surfaces feeding the same 0–10000 scale.
   *
   * The other two now route through `normalizedFaabValue`; this closes it. The SHAPE is
   * unchanged — it was already budget-relative, which is the part this file had right — so
   * only the constant moves: a full budget prices at 1800 rather than 2800, matching what the
   * canonical engine has always paid for FAAB at the default $100 budget.
   *
   * ⚠ THAT IS A REAL GRADE CHANGE ON THIS SURFACE, and deliberately so. A console trade
   * carrying a full budget loses ~1000 points of one side's total; one carrying $25 of a $100
   * budget goes from 700 to 450. Nothing else in the trade moves. The alternative — keeping
   * 2800 here and raising the other two — would have re-priced every canonical snapshot ever
   * written, which is evidence, not a display value.
   */
  // The league's own state when the chart carries it (`leagueFaabValue`); the linear formula otherwise.
  const mv = leagueFaabValue(amount, state) ?? budgetShareFaabValue(amount, budget, state)
  return {
    name: `FAAB $${amount}`,
    type: 'player',
    value: mv,
    assetValue: {
      marketValue: mv,
      impactValue: Math.round(mv * 0.55),
      vorpValue: Math.round(mv * 0.2),
      volatility: 0.12,
    },
    source: 'unknown',
    position: 'FAAB',
  }
}

/**
 * The SLEEPER provider id for a player, or null — the key the trade enrichment tables use.
 *
 * 🛑 WHY THIS EXISTS AT ALL. `analyze/route.ts` builds `enrichIds` from the console's player id and
 * hands them to `resolveTradeEnrichment`; with no usable key the canonical engine is fed the
 * console's own numbers and `independentInputs` is false. Measured on production 2026-09-08: all
 * nine trade parity rows ever recorded sit in the `console` bucket and ZERO in
 * `console_independent` — the two-engine comparison the shadow exists to run has never happened.
 *
 * The cause was NOT a missing lookup, which is what it looked like. `SportsPlayerRecord.id` (what
 * the console carries), `SportsPlayer.id` and `canonicalPlayerId` were each tested against
 * `resolveTradeEnrichment` and none of them resolve anything; `providerIds.sleeper` returns
 * `adp 2.8` for the same player, and `PlayerValueSnapshot.sleeperId` matches it. The console simply
 * carries a different id space from the one the enrichment port reads.
 *
 * ⚠ AMBIGUOUS IS REFUSED, NOT GUESSED. This repo carries 178 NFL duplicate-name groups it must not
 * merge, and `consoleShadowCompare` already declines `name_match_ambiguous` for exactly this reason
 * — a wrong id here would price one player's trade with another's market value and never surface as
 * an error. `searchPlayers(name)[0]`, which the non-NFL branch uses for its own purposes, is
 * first-hit-wins and is deliberately NOT reused here.
 *
 * ⚠ NEVER THROWS. A resolver failure returns null and the caller behaves exactly as it did before
 * this function existed.
 */
async function resolveEnrichmentPlayerId(
  nameHint: string,
  sport: string,
  positionHint?: string | null,
): Promise<string | null> {
  if (!nameHint.trim()) return null
  try {
    const res = await resolvePlayer({
      provider: 'sleeper',
      nameHint,
      positionHint: positionHint ?? null,
      sport,
    })
    if (res.confidence !== 'direct' && res.confidence !== 'name_match_confident') return null
    return res.player?.providerIds?.sleeper ?? null
  } catch {
    return null
  }
}

/**
 * One priced asset as a console line. Exported for its test only.
 *
 * `pa.unpriced` is the pricer's own "found nothing" flag, and its marketValue is then a placeholder
 * 0; the line carries the flag and the reason so no surface prints that 0 as a price.
 * `reasonPosition` is the player ROW's position when there is one — an unmatched player's
 * `pa.position` is the literal 'UNKNOWN', which would hide that he is, say, a team defense.
 */
export function lineFromPriced(
  pa: PricedAsset,
  meta: Partial<TradeConsolePlayerLine>,
  opts?: { reasonPosition?: string | null; unpricedReason?: UnpricedReason | null },
): TradeConsolePlayerLine {
  return {
    name: pa.name,
    playerId: meta.playerId ?? null,
    enrichmentPlayerId: meta.enrichmentPlayerId ?? null,
    sport: meta.sport ?? 'NFL',
    position: pa.position ?? meta.position ?? '—',
    team: meta.team ?? '—',
    headshotUrl: meta.headshotUrl ?? null,
    logoUrl: meta.logoUrl ?? null,
    injuryStatus: meta.injuryStatus ?? null,
    dataSource: meta.dataSource ?? 'deterministic',
    composite: compositeScore(pa.assetValue),
    marketValue: pa.assetValue.marketValue,
    pricedSource: meta.pricedSource ?? 'unknown',
    ...(meta.projectionSource ? {
      effectiveProjection: meta.effectiveProjection,
      projectionSource: meta.projectionSource,
      projectionScope: meta.projectionScope,
      projectionNotes: meta.projectionNotes,
    } : {}),
    ...(pa.unpriced
      ? {
          unpriced: true,
          unpricedReason: opts?.unpricedReason ?? pa.unpricedReason ?? analysisUnpricedReason({
            position: opts?.reasonPosition ?? pa.position ?? meta.position,
            sport: meta.sport ?? 'NFL',
          }),
        }
      : {}),
  }
}

/*
 * ── Draft picks on the LIVE chart ────────────────────────────────────────────────────────────────
 *
 * 🛑 `pricePick` READS THE HISTORICAL PICK FILE FIRST, AND ITS NEWEST SNAPSHOT IS 2026-02-05. There
 * is no recency guard, so every pick in every graded deal was priced off a board months older than
 * the players beside it — an offseason of rookie hype and draft-order changes invisible to the
 * grade (trade audit, 2026-09-24). The player half of `pricePlayer` was fixed for exactly this; the
 * pick half never was.
 *
 * FantasyCalc's DYNASTY chart carries picks as rows of their own ("2026 Pick 1.01", "2027 Round 2",
 * "2027 1st"), and the chart this module already fetched for the players is that chart. So a pick
 * is priced from it when it is there: the round average for that season, the slots of its third of
 * the round when the tier is known — the rule `marketValueService.pickValue` uses. A redraft chart
 * has no pick rows, and then the old pricer answers as before.
 */
/*
 * 🛑 THE TIER ROWS WERE NEVER READ (2026-10-11). FantasyCalc names the next draft's picks by tier —
 * "2027 1st (Early)" 4,565, "(Mid)" 3,006, "(Late)" 2,328 beside a plain "2027 1st" 2,764 on the 12-team
 * 1-QB board — and the round pattern ended at "1st", so every tiered row was skipped: a 2027 1st priced
 * 2,764 whether it was asked for early or late, and the analyzer's "Expected range" did nothing.
 */
type ChartPickName = { season: number; round: number; slot: number | null; tier: 'early' | 'mid' | 'late' | null }

function parseChartPickName(name: string): ChartPickName | null {
  const exact = name.match(/^(\d{4})\s+Pick\s+(\d+)\.(\d+)$/i)
  if (exact) return { season: Number(exact[1]), round: Number(exact[2]), slot: Number(exact[3]), tier: null }
  const roundWord = name.match(/^(\d{4})\s+(?:Round\s+(\d+)|(\d)(?:st|nd|rd|th))(?:\s*\((Early|Mid|Late)\))?$/i)
  if (roundWord) {
    const round = Number(roundWord[2] ?? roundWord[3])
    const tier = roundWord[4] ? (roundWord[4].toLowerCase() as 'early' | 'mid' | 'late') : null
    return Number.isFinite(round) ? { season: Number(roundWord[1]), round, slot: null, tier } : null
  }
  return null
}

/**
 * The live chart's price for a pick — the chart's own row, or, for a round PAST the last one the
 * chart prices, a decay from that last round. Null when the chart carries nothing for the season.
 *
 * 🛑 ROUNDS 5+ WERE INVENTED, AND OUT OF ORDER (field test, 2026-09-25). FantasyCalc's chart stops
 * at round 4, so a 5th-or-later fell through to the historical file or the generic curve — sources
 * that disagree with the chart and with each other — and a 2027 8th priced 560 against a 5th at 515.
 * A later round is worth less than an earlier one by construction, so it is priced FROM the chart's
 * last round, shrinking each round by the ratio the chart itself shows between its last two rounds
 * (clamped below 1, so the order can never invert). The ratio is read off the chart, not a constant
 * calibrated somewhere else.
 */
export function livePickValue(
  fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  year: number,
  round: number,
  tier: 'early' | 'mid' | 'late' | null,
): number | null {
  const exact = chartRoundValue(fcPlayers, year, round, tier)
  if (exact != null) return exact
  return extrapolatedLateRound(fcPlayers, year, round, tier)
}

/*
 * ── A pick is an OVERALL spot, not a round (trade engine audit step 3, 2026-12-23) ───────────────
 *
 * 🛑 A 32-TEAM 4TH PRICED AS A 12-TEAM 4TH. FantasyCalc is asked for each league's own size, and answers with the same
 * pick rows whatever it is told: a 2027 4th was 765 at 12 teams, 770 at 24 and 767 at 32. A 32-team 4th is one of picks
 * 97-128, a 9th-to-11th-round pick in the 12-team league those rows describe. 33 of our 32-team leagues hold 2,149
 * trades with picks in them; every one read its picks this way. In a 10-team league the error ran the other way.
 *
 * So the rows are read as what they are, a 12-team board: a round, or a third of one, is the average of the overall
 * spots it covers. At 12 teams that is the row itself. (Over 32 teams `largeLeaguePickValue` already did this.)
 */
type PickRows = ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>
type PickTier = 'early' | 'mid' | 'late'

const tierOfShare = (share: number): PickTier => (share < 1 / 3 ? 'early' : share < 2 / 3 ? 'mid' : 'late')

function overallPickValue(fcPlayers: PickRows, year: number, overall: number, tierKnown: boolean): number | null {
  const round = Math.ceil(overall / REFERENCE_TEAMS)
  const slot = (overall - 1) % REFERENCE_TEAMS + 1
  const spot = (s: number) => chartSlotValue(fcPlayers, year, round, s) ?? livePickValue(fcPlayers, year, round, tierOfShare((s - 0.5) / REFERENCE_TEAMS))
  const value = spot(slot)
  if (tierKnown || value == null) return value
  // Where in the round is unknown: the board's plain row is below the average of its thirds, so each spot is scaled to it.
  const plain = livePickValue(fcPlayers, year, round, null)
  let sum = 0
  for (let s = 1; s <= REFERENCE_TEAMS; s++) sum += spot(s) ?? 0
  return plain == null || !(sum > 0) ? plain : value * plain * REFERENCE_TEAMS / sum
}

/** This league's price for a pick, off the 12-team board: its round, or the third of it when that is known. */
export function leaguePickValue(fcPlayers: PickRows, year: number, round: number, tier: PickTier | null, teams: number): number | null {
  if (teams === REFERENCE_TEAMS || !Number.isInteger(teams) || teams < 2) return livePickValue(fcPlayers, year, round, tier)
  let sum = 0
  let spots = 0
  for (let slot = 1; slot <= teams; slot++) {
    if (tier && tierOfShare((slot - 0.5) / teams) !== tier) continue
    const value = overallPickValue(fcPlayers, year, (round - 1) * teams + slot, tier != null)
    if (value == null) return null
    sum += value
    spots++
  }
  return spots > 0 ? Math.round(sum / spots) : null
}

/** One exact spot in this league's draft. Null when the 12-team board prices no exact spots. */
function leagueSlotValue(fcPlayers: PickRows, year: number, round: number, slot: number, teams: number): number | null {
  const overall = (round - 1) * teams + slot
  return chartSlotValue(fcPlayers, year, Math.ceil(overall / REFERENCE_TEAMS), (overall - 1) % REFERENCE_TEAMS + 1)
}

/** Why a round is not worth what the same round is in a 12-team league. Null at 12 teams, or with no pick in the deal. */
export function leagueSizePickNote(teams: number, rounds: readonly number[]): string | null {
  const list = [...new Set(rounds)].filter((r) => Number.isInteger(r) && r >= 1).sort((a, b) => a - b)
  if (teams === REFERENCE_TEAMS || !Number.isInteger(teams) || teams < 2 || list.length === 0) return null
  const spans = list.map((r) => `round ${r} is picks ${(r - 1) * teams + 1}–${r * teams}`)
  return `Picks are priced by their overall spot: with ${teams} teams, ${spans.join('; ')}.`
}

/** The rounds the chart prices for one season, highest first. */
function chartRounds(fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>, year: number): number[] {
  const rounds = new Set<number>()
  for (const r of fcPlayers) {
    if (r.player?.position?.toUpperCase() !== 'PICK' || typeof r.value !== 'number') continue
    const parsed = parseChartPickName(r.player.name ?? '')
    if (parsed && parsed.season === year) rounds.add(parsed.round)
  }
  return [...rounds].sort((a, b) => b - a)
}

/*
 * Bounds on the per-round shrink. The ceiling keeps every later round strictly below the one before
 * it; the floor is also the shrink used when the chart prices only ONE round of a season, so there
 * is no observed ratio to read.
 */
const LATE_ROUND_RATIO_FLOOR = 0.25
const LATE_ROUND_RATIO_CEILING = 0.85

/** The per-round shrink of the earliest season on the chart, when that is before `year` and it shows one. */
function nearestSeasonRatio(fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>, year: number): number | null {
  let nearest = year
  for (const r of fcPlayers) {
    if (r.player?.position?.toUpperCase() !== 'PICK') continue
    const parsed = parseChartPickName(r.player.name ?? '')
    if (parsed && parsed.season < nearest) nearest = parsed.season
  }
  if (nearest === year) return null
  const [last, prev] = chartRounds(fcPlayers, nearest)
  const a = prev != null ? chartRoundValue(fcPlayers, nearest, prev, null) : null
  const b = last != null ? chartRoundValue(fcPlayers, nearest, last, null) : null
  if (a == null || b == null || !(a > 0) || last == null || prev == null) return null
  return Math.min(LATE_ROUND_RATIO_CEILING, Math.max(LATE_ROUND_RATIO_FLOOR, (b / a) ** (1 / (last - prev))))
}

function extrapolatedLateRound(
  fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  year: number,
  round: number,
  tier: 'early' | 'mid' | 'late' | null,
): number | null {
  const rounds = chartRounds(fcPlayers, year)
  const last = rounds[0]
  // Only PAST the chart's last round: a gap below it is a chart hole, not a late round.
  if (last == null || round <= last) return null
  const lastValue = chartRoundValue(fcPlayers, year, last, tier)
  if (lastValue == null || lastValue <= 0) return null
  const prev = rounds[1]
  const lastAvg = chartRoundValue(fcPlayers, year, last, null)
  const prevAvg = prev != null ? chartRoundValue(fcPlayers, year, prev, null) : null
  const observed = lastAvg != null && prevAvg != null && prevAvg > 0 ? (lastAvg / prevAvg) ** (1 / (last - prev!)) : null
  const own = Math.min(LATE_ROUND_RATIO_CEILING, Math.max(LATE_ROUND_RATIO_FLOOR, observed ?? LATE_ROUND_RATIO_FLOOR))
  /*
   * A later draft never shrinks slower than the nearest one on the chart (2026-12-23). The 2028 rows fall 19% from the
   * 3rd to the 4th and the 2027 rows 28%, so ten rounds down a 2028 pick came out worth twice the same 2027 pick.
   */
  const ratio = Math.min(own, nearestSeasonRatio(fcPlayers, year) ?? own)
  return Math.max(1, Math.round(lastValue * ratio ** (round - last)))
}

/** Canton prospect proxy for a combined draft, using only rounds present on the stored chart. */
export function storedRookieSlotValues(chart: LeagueTradeChart, year: number): number[] {
  const { fcPlayers } = chart
  // The board's rows are 12-team rounds whatever size was asked for (`leaguePickValue`).
  const teams = REFERENCE_TEAMS
  const rounds = new Set(chartRounds(fcPlayers, year))
  const board: number[] = []
  for (let round = 1; rounds.has(round); round++) {
    for (let slot = 1; slot <= teams; slot++) {
      const share = (slot - 0.5) / teams
      const tier = share < 1 / 3 ? 'early' : share < 2 / 3 ? 'mid' : 'late'
      const quote = chartSlotValue(fcPlayers, year, round, slot) ?? chartRoundValue(fcPlayers, year, round, tier)
      if (quote == null || !Number.isFinite(quote) || quote <= 0) return board
      board.push(quote)
    }
  }
  return board
}

/** The chart's own price for exactly this season and round, or null when it carries no such row. */
function chartRoundValue(
  fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  year: number,
  round: number,
  tier: 'early' | 'mid' | 'late' | null,
): number | null {
  const all: number[] = []
  const bySlot: Array<{ slot: number; value: number }> = []
  const byTier: Record<'early' | 'mid' | 'late', number[]> = { early: [], mid: [], late: [] }
  for (const r of fcPlayers) {
    if (r.player?.position?.toUpperCase() !== 'PICK' || typeof r.value !== 'number') continue
    const parsed = parseChartPickName(r.player.name ?? '')
    if (!parsed || parsed.season !== year || parsed.round !== round) continue
    // A tier row prices that tier only; an untiered pick keeps the chart's own generic row.
    if (parsed.tier) {
      byTier[parsed.tier].push(r.value)
      continue
    }
    all.push(r.value)
    if (parsed.slot != null) bySlot.push({ slot: parsed.slot, value: r.value })
  }
  const mean = (xs: number[]) => Math.round(xs.reduce((s, v) => s + v, 0) / xs.length)
  if (tier && byTier[tier].length > 0) return mean(byTier[tier])
  if (all.length === 0) {
    // Only tier rows: an untiered pick is their average.
    const tiered = [...byTier.early, ...byTier.mid, ...byTier.late]
    return tiered.length > 0 ? mean(tiered) : null
  }
  if (tier && bySlot.length >= 3) {
    const slots = [...bySlot].sort((a, b) => a.slot - b.slot)
    const third = Math.ceil(slots.length / 3)
    const band = tier === 'early' ? slots.slice(0, third) : tier === 'mid' ? slots.slice(third, 2 * third) : slots.slice(2 * third)
    if (band.length > 0) return Math.round(band.reduce((s, b) => s + b.value, 0) / band.length)
  }
  if (all.length === 0) return null
  return Math.round(all.reduce((s, v) => s + v, 0) / all.length)
}

/**
 * The same priced asset at a different market value. Impact and VORP scale with it so the driver
 * model's secondary numbers stay proportionate; volatility is about the years out, not the price.
 */
function repricedAsset(p: PricedAsset, marketValue: number, source: PricedAsset['source']): PricedAsset {
  const ratio = p.assetValue.marketValue > 0 ? marketValue / p.assetValue.marketValue : 1
  return {
    ...p,
    value: marketValue,
    source,
    assetValue: {
      ...p.assetValue,
      marketValue,
      impactValue: Math.round(p.assetValue.impactValue * ratio),
      vorpValue: Math.round(p.assetValue.vorpValue * ratio),
    },
  }
}

/**
 * The same pick price for roster previews and the full evaluator.
 *
 * 🛑 NO MARKET, NO PRICE (2026-09-28). When the league's chart carries no row for the pick — the
 * redraft chart used by guillotine, survivor and zombie leagues has none at all, and a dynasty chart
 * can lack a far season — this used to fall back to `pricePick`: the February historical file, else a
 * formula curve. The trade price coverage audit measured that curve at 7,360 for a 2027 1st where
 * FantasyCalc says 2,850–3,043, and 72 of the sampled picks were GRADED on it. A pick with no market
 * row is now unpriced with a reason, so any deal containing it is withheld — the rule players already
 * follow when no evidenced value exists. Nothing is priced as zero: `unpriced` is the signal.
 */
export async function priceLeagueTradePick(
  pick: {
    year: number
    round: number
    tier?: 'early' | 'mid' | 'late' | null
    originalRosterId?: string | null
    overall?: number
    roundPick?: number
  },
  args: { nflCtx: ValuationContext; fcPlayers: FantasyCalcPlayer[]; pickSlots?: PickSlotProjection | null },
): Promise<{ priced: PricedAsset; dataSource: string; projection?: string }> {
  const curve = await pricePick({ year: pick.year, round: pick.round, tier: pick.tier ?? null }, args.nflCtx)
  const teams = args.nflCtx.numTeams ?? REFERENCE_TEAMS
  const large = args.nflCtx.largeLeagueRookiePicks
  /*
   * AN EXACT SLOT IN A DRAFT BEING RUN NOW (2026-11-26). The live draft room trades 1.04 for 1.09 —
   * picks whose slot is known, not "a 2026 early 1st". The market prices exactly those once the order
   * is known ("2026 Pick 1.04"), on this league's own board, so such a pick is that row. Only a caller
   * that knows the slot sets `roundPick`; without the row the pick falls through to the tier/round
   * rule below — the market's own coarser price, never an invented curve. A large league already
   * prices from `overall` on the 12-team board (`largeLeaguePickValue`), so it is left to that path.
   */
  if (!large && pick.roundPick != null && Number.isInteger(pick.roundPick) && pick.roundPick >= 1 && pick.roundPick <= teams) {
    const exact = leagueSlotValue(args.fcPlayers, pick.year, pick.round, pick.roundPick, teams)
    if (exact != null && exact > 0) {
      return {
        priced: { ...repricedAsset(curve, exact, 'fantasycalc'), name: `${pick.year} Pick ${pick.round}.${String(pick.roundPick).padStart(2, '0')}` },
        dataSource: 'fantasycalc_pick_slot',
      }
    }
  }
  const projected = large || pick.tier ? null : projectedLivePick(args.fcPlayers, pick, args.pickSlots ?? null, teams)
  if (projected) {
    return {
      priced: repricedAsset(curve, projected.value, 'fantasycalc'),
      dataSource: 'fantasycalc_pick_projected',
      projection: projected.projection,
    }
  }
  const live = large
    ? largeLeaguePickValue(args.fcPlayers, pick, teams, args.pickSlots ?? null)
    : leaguePickValue(args.fcPlayers, pick.year, pick.round, pick.tier ?? null, teams)
  if (live != null) {
    return {
      priced: repricedAsset(curve, live, 'fantasycalc'),
      dataSource: large ? 'fantasycalc_pick_overall_estimate' : 'fantasycalc_pick',
    }
  }
  return {
    priced: {
      ...curve,
      value: 0,
      assetValue: { marketValue: 0, impactValue: 0, vorpValue: 0, volatility: curve.assetValue.volatility },
      source: 'unknown',
      unpriced: true,
      unpricedReason: noPickMarketUnpricedReason(pick.year, pick.round),
    },
    dataSource: 'no_pick_market',
  }
}

/** Estimate a large-league pick from its overall position on the same season’s 12-team chart. */
function largeLeaguePickValue(
  players: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  pick: { year: number; round: number; tier?: 'early' | 'mid' | 'late' | null; originalRosterId?: string | null; overall?: number },
  teams: number,
  slots: PickSlotProjection | null,
): number | null {
  if (pick.overall != null && !Number.isInteger(pick.overall)) return null
  const before = (pick.round - 1) * teams
  const projectedSlot = !pick.tier && slots?.draftYear === pick.year && pick.originalRosterId
    ? slots.slotByTeam?.get(pick.originalRosterId)
    : undefined
  const tierFraction = pick.tier === 'early' ? 1 / 6 : pick.tier === 'late' ? 5 / 6 : 1 / 2
  const overall = pick.overall ?? (before + (projectedSlot ?? (teams * tierFraction + 0.5)))
  if (!Number.isFinite(overall) || overall <= before || overall > before + teams) return null
  if (Number.isInteger(overall)) {
    const round = Math.ceil(overall / REFERENCE_TEAMS)
    const slot = (overall - 1) % REFERENCE_TEAMS + 1
    const exact = chartSlotValue(players, pick.year, round, slot)
    if (exact != null && exact > 0) return exact
  }

  // Round-average rows describe the midpoint of a 12-team round. Between rows, interpolate
  // geometrically. Beyond the board, extend the last observed slope in log-rank space. Using rank
  // keeps the tail decreasing across a 150-pick round instead of giving every late pick a flat floor.
  const midpoint = (round: number) => (round - 1) * REFERENCE_TEAMS + (REFERENCE_TEAMS + 1) / 2
  const equivalentRound = (overall - midpoint(1)) / REFERENCE_TEAMS + 1
  const roundPrice = (round: number) => chartRoundValue(players, pick.year, round, null)
  if (equivalentRound < 1) {
    const first = roundPrice(1)
    return first != null && first > 0 ? first * pickShareByOverall(overall) : null
  }
  const [lastRound, previousRound] = chartRounds(players, pick.year)
  if (lastRound != null && equivalentRound > lastRound) {
    const last = roundPrice(lastRound)
    const previous = previousRound == null ? null : roundPrice(previousRound)
    if (last == null || previous == null || !(previous > last && last > 0) || previousRound == null) return null
    const rankRatio = midpoint(lastRound) / midpoint(previousRound)
    const slope = Math.log(last / previous) / Math.log(rankRatio)
    const estimate = last * (overall / midpoint(lastRound)) ** slope
    return estimate >= 0.5 ? estimate : null
  }
  const lo = Math.floor(equivalentRound)
  const hi = Math.ceil(equivalentRound)
  const a = roundPrice(lo)
  const b = hi === lo ? a : roundPrice(hi)
  if (a == null || a <= 0 || b == null || b <= 0) return null
  return a * (Math.min(a, b) / a) ** (equivalentRound - lo)
}

/*
 * ── A dynasty pick priced by where it is projected to land ───────────────────────────────────────
 *
 * Guap, 2026-10-11 ("go ahead with dynasty pick slots"): every grade priced a 2027 1st at FantasyCalc's
 * generic 2,764 whether its original owner was 0-5 or 5-0, while the same board prices that pick 4,565
 * early and 2,328 late. A pick whose original owner is known, for the draft after the season being
 * played, is now priced from that owner's projected finish (`lib/trade-value/pickSlotProjection.ts`) —
 * only when the chart carries all three tier rows and the generic row, and only when nobody named a tier.
 * Any other pick is priced exactly as before.
 */
function projectedLivePick(
  fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  pick: { year: number; round: number; originalRosterId?: string | null },
  slots: PickSlotProjection | null,
  teams: number,
): { value: number; projection: string } | null {
  const owner = pick.originalRosterId?.trim()
  if (!slots || !owner || pick.year !== slots.draftYear) return null
  const odds = slots.oddsByTeam.get(owner)
  if (!odds) return null
  const ord = `${pick.year} ${ordinalRound(pick.round)}`
  const slot = slots.slotByTeam?.get(owner) ?? null
  const leagueRound = (tier: PickTier | null) => teams === REFERENCE_TEAMS
    ? chartRoundValue(fcPlayers, pick.year, pick.round, tier) : leaguePickValue(fcPlayers, pick.year, pick.round, tier, teams)
  const known = slot != null
    ? `pick ${pick.round}.${String(slot).padStart(2, '0')}${slots.orderSource === 'draft_order_set' ? ', the draft order the league set' : ', by last season’s finish and playoffs'}`
    : null
  /*
   * A KNOWN slot on a board that prices slots ("2027 Pick 1.04", which FantasyCalc carries for the next
   * draft once its order can be known) is that slot's row. One read off last season's finish keeps
   * `RULE_UNCERTAINTY` of its weight on the round's own price: the rule fits about seven drafts in eight.
   */
  if (slot != null) {
    const exact = leagueSlotValue(fcPlayers, pick.year, pick.round, slot, teams)
    const round = leagueRound(null)
    if (exact != null && round != null) {
      const e = slots.orderSource === 'draft_order_set' ? 0 : RULE_UNCERTAINTY
      return { value: Math.round((1 - e) * exact + e * round), projection: `${ord} ${known}` }
    }
  }
  const early = leagueRound('early')
  const mid = leagueRound('mid')
  const late = leagueRound('late')
  const generic = leagueRound(null)
  // Three distinct tier prices, or the chart has no tiers for this round (each lookup fell back to the
  // round average) and there is nothing to project onto.
  if (early == null || mid == null || late == null || generic == null) return null
  // Under 12 teams a third can sit inside one row of the board (a 6-team 1st is picks 1-6), so two may tie.
  if (!(teams < REFERENCE_TEAMS ? early >= mid && mid >= late && early > late : early > mid && mid > late)) return null
  return {
    value: projectedPickPrice(odds, { early, mid, late, generic }),
    projection: slots.basis ? [ord, known, describeTierOdds(odds), slots.basis].filter(Boolean).join(' · ')
      : known ? `${ord} ${known} (${describeOdds(odds).replace('projected ', '')})` : `${ord} ${describeOdds(odds)}`,
  }
}

/** The chart's row for exactly this slot ("2027 Pick 1.04"), or null. */
function chartSlotValue(
  fcPlayers: ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>,
  year: number,
  round: number,
  slot: number,
): number | null {
  for (const r of fcPlayers) {
    if (r.player?.position?.toUpperCase() !== 'PICK' || typeof r.value !== 'number') continue
    const parsed = parseChartPickName(r.player.name ?? '')
    if (parsed && parsed.season === year && parsed.round === round && parsed.slot === slot) return r.value
  }
  return null
}

/**
 * Where each team's next-draft picks land: KNOWN when the order is (`./knownDraftOrder.ts`), else
 * projected from the league's standings today. Null outside a dynasty or keeper chart, without a
 * regular-season length, or with fewer than three teams.
 *
 *   - A league BETWEEN seasons (Sleeper `pre_draft` / `drafting`): its coming rookie draft is THIS
 *     season's. Its order is the one the commissioner set, else last season's finish; with neither, null —
 *     0-0 standings say nothing about a draft that is ordered by last season.
 *   - A league whose regular season is OVER: the finished season and its decided bracket, once the
 *     playoffs are decided; until then the bracket is simulated as before.
 *   - Otherwise the season and its playoffs are simulated.
 *
 * Teams are the league's CURRENT franchises (`lifecycleState` not ARCHIVED), keyed by `externalId` — the
 * provider roster id that a ledger pick's `originalRosterId` and a pending offer's
 * `pickOriginalRosterExternalId` both carry.
 */
export async function loadPickSlotProjection(args: {
  leagueId: string
  settings: unknown
  season: number | null | undefined
  /** The provider's own league status (`pre_draft`, `drafting`, `in_season`, `complete`). */
  status?: string | null
  /** The league's sport, for its weeks. NFL when omitted; the others come through `sportPickSlots.ts`. */
  sport?: string
}): Promise<PickSlotProjection | null> {
  if (!args.season) return null
  const status = String(args.status ?? '').toLowerCase()
  const { isWeightedRookieLottery } = await import('@/lib/draft-lottery/rookieOrderMethod')
  const method = await (async () => prisma.dynastyLeagueConfig.findUnique({ where: { leagueId: args.leagueId },
    select: { rookiePickOrderMethod: true } }))().catch(() => null)
  if (isWeightedRookieLottery(method?.rookiePickOrderMethod)) {
    const draftYear = status === 'pre_draft' || status === 'drafting' ? args.season : args.season + 1
    const configured = await import('@/lib/draft-lottery/lotteryConfigStorage').then(({ readDraftOrderModeAndLotteryConfig }) =>
      readDraftOrderModeAndLotteryConfig(args.settings))
    const stored = configured.lotteryLastResult
    const nativeSeed = `${args.leagueId}:rookie-draft:${draftYear}`
    if (stored?.seed === nativeSeed) {
      const sorted = [...stored.slotOrder].sort((a, b) => a.slot - b.slot)
      if (sorted.every((row, i) => row.slot === i + 1) && new Set(sorted.map(({ rosterId }) => rosterId)).size === sorted.length) {
        const exact = projectionFromOrder({ draftYear, source: 'draft_order_set', order: sorted.map(({ rosterId }) => rosterId) })
        if (exact) return { ...exact, basis: 'Recorded weighted lottery draw' }
      }
    }
    if (status === 'pre_draft' || status === 'drafting') {
      const actual = await loadSetDraftOrder(args.leagueId).catch(() => null)
      if (actual) return projectionFromOrder({ ...actual, draftYear })
      return null
    }
    const oddsByTeam = await import('@/lib/draft-lottery/WeightedDraftLotteryEngine')
      .then(({ projectLotteryTiers }) => projectLotteryTiers(args.leagueId, draftYear, configured.lotteryConfig)).catch(() => null)
    return oddsByTeam ? { draftYear, oddsByTeam, weeksLeft: 0, basis: 'Weighted lottery using the current standings' } : null
  }
  if (status === 'pre_draft' || status === 'drafting') {
    // A failed read is "not known", never a lost projection: the caller drops the whole chart's slots on a throw.
    const lastSeason = args.season - 1
    const known =
      (await loadSetDraftOrder(args.leagueId).catch(() => null)) ??
      (await previousSeasonRecords(args.leagueId, lastSeason)
        .then((records) => finishedSeasonOrder(args.leagueId, lastSeason, records))
        .catch(() => null))
    return known ? projectionFromOrder({ ...known, draftYear: args.season }) : null
  }
  const seasonWeeks = regularSeasonWeeks(args.settings)
  if (!seasonWeeks) return null
  const [rows, week] = await Promise.all([
    prisma.leagueTeam.findMany({
      where: { leagueId: args.leagueId, lifecycleState: { not: 'ARCHIVED' } },
      select: { externalId: true, wins: true, losses: true, ties: true, pointsFor: true },
    }),
    resolveSportWeek(args.sport ?? 'NFL', args.season).catch(() => null),
  ])
  const standings = rows.map((r) => ({ id: r.externalId, wins: r.wins, losses: r.losses, ties: r.ties, pointsFor: r.pointsFor }))
  // Weeks the schedule says are over: the median-game test needs it (`gamesPerWeekFrom`).
  const weeksDone = week?.ok
    ? week.seasonType === 'post' ? seasonWeeks : week.state === 'played' ? week.sportWeek : week.sportWeek - 1
    : null
  // Only outside the NFL can one week hold nine decisions (each-category leagues).
  const teams = !args.sport || args.sport === 'NFL' ? standings : weeklyRecords(standings, weeksDone, seasonWeeks)
  // The regular season is over: once its playoffs are decided, the order is no longer a projection.
  if (status === 'complete' || (weeksDone != null && weeksDone >= seasonWeeks)) {
    const known = await finishedSeasonOrder(args.leagueId, args.season, standings).catch(() => null)
    if (known) return projectionFromOrder({ ...known, draftYear: args.season + 1 })
  }
  if (!teams) return null
  return projectPickSlots({
    teams,
    seasonWeeks,
    gamesPerWeek: gamesPerWeekFrom(Math.max(0, ...teams.map((t) => t.wins + t.losses + t.ties)), weeksDone, seasonWeeks),
    playoffTeams: playoffSpots(args.settings),
    season: args.season,
  })
}

function ordinalRound(round: number): string {
  return round === 1 ? '1st' : round === 2 ? '2nd' : round === 3 ? '3rd' : `${round}th`
}

/**
 * An asset found but priced by nothing: a placeholder 0 carrying `unpriced` and the reason, which
 * `gradeTrade` turns into a withheld grade and every line renders as "Unpriced", never as a 0.
 */
export function unpricedAsset(args: {
  name: string
  type: PricedAsset['type']
  position?: string | null
  reason: UnpricedReason
}): PricedAsset {
  return {
    name: args.name,
    type: args.type,
    value: 0,
    assetValue: { marketValue: 0, impactValue: 0, vorpValue: 0, volatility: 0 },
    source: 'unknown',
    unpriced: true,
    unpricedReason: args.reason,
    ...(args.position ? { position: args.position } : {}),
  }
}

/**
 * A typed name with several exact `sports_players` rows, when they are ONE person — or null.
 *
 * 🛑 THOSE ROWS ARE USUALLY COPIES, NOT NAMESAKES. The table holds a player once per source: Juan Soto is
 * `MLB:2354` (Rolling Insights), `MLB:tsdb_34166384` (TheSportsDB) and `MLB:juan-soto:NEW YORK METS`. So
 * "exactly one exact match" refused almost every real player typed by name — "Tarik Skubal" and "Juan
 * Soto" both came back "could not resolve … fix spelling" in the open analyzer (2026-10-11), while the
 * same players picked from the search graded. Measured in production that day: of the names carried by
 * more than one row, ONE identity holds 1,517 of 1,562 in MLB, 1,621 of 1,629 in the NBA and 1,782 of
 * 1,798 in the NHL. Namesakes (Will Smith, four Luis Garcias) stay unresolved for the search to settle.
 *
 * `collapseSamePersonRows` decides, from `PlayerIdentityMap` — the same rule the player search shows its
 * rows by, so a name the search lists once is a name that resolves when typed.
 */
async function onePersonNamed(
  rows: readonly SportsPlayerRecord[],
  sport: SupportedSport,
): Promise<SportsPlayerRecord | null> {
  if (rows.length < 2) return null
  const kept = await collapseSamePersonRows(rows, sport)
  return kept.length === 1 ? kept[0]! : null
}

/**
 * A non-Sleeper league's roster id (Fantrax, ESPN, Fleaflicker, MFL) as the identity it names, or null.
 * A Yahoo basketball, baseball or hockey roster writes our own id, `rolling_insights:<id>`.
 * Sleeper is not handled here: its ids are the records' own keys. Never throws — an identity read that
 * fails leaves the name search to settle the player, as it did for a typed name.
 */
export async function identifyProviderRosterId(
  id: string,
  platform: string,
  sport: string,
  resolve: typeof resolveProviderRosterPlayers = resolveProviderRosterPlayers,
): Promise<ResolvedProviderPlayer | null> {
  if (!providerIdentityColumn(platform) && !declaredRollingInsightsId(id)) return null
  const hits = await resolve(platform, [id], sport).catch(() => null)
  return hits?.get(id) ?? null
}

/** One athlete's name in two sources: case, accents, punctuation and spacing aside. */
function sameAthleteName(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (s: string | null | undefined) =>
    String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const x = norm(a)
  return x.length > 0 && x === norm(b)
}

/**
 * A provider identity standing in for a missing `sports_players` row: enough for the unpriced line
 * (name, position, team), keyed by the league's own id so the sport grader still reads it.
 */
function identityAsRecord(identity: ResolvedProviderPlayer, leagueId: string, sport: SupportedSport): SportsPlayerRecord {
  return {
    id: leagueId,
    sport: identity.sport || sport,
    name: identity.name,
    position: identity.position ?? '—',
    team: identity.team ?? '—',
    headshotUrl: identity.imageUrl ?? null,
    headshotUrlLg: null,
    headshotUrlSm: null,
    logoUrl: null,
    injuryStatus: null,
    dataSource: 'provider_identity',
  } as unknown as SportsPlayerRecord
}

/**
 * A Yahoo transaction names a player independently of our crosswalk. Bind to an exact, unique
 * market row only when the recorded position and club also agree.
 */
function yahooNflMarketMatch(
  board: readonly FantasyCalcPlayer[], name: string, position: string | null, team: string | null,
): FantasyCalcPlayer | null {
  const key = normalizePlayerName(name)
  const club = getTeamInfo(team)?.canonical
  if (!key || !position || !club) return null
  const matches = board.filter(({ player }) => player.sleeperId && player.position
    && valuePositionsAgree(position, player.position) && normalizePlayerName(player.name) === key)
  return matches.length === 1 && normalizeTeamAbbrev(matches[0]!.player.maybeTeam) === club ? matches[0]! : null
}

export async function resolveAssets(
  items: TradeAssetInput[],
  args: {
    effectiveSport: SupportedSport
    nflCtx: ValuationContext
    waiverBudget: number
    /** The league's FAAB state (`loadLeagueFaabState`): FAAB at its purchasing power. Absent: the linear formula. */
    faabState?: LeagueFaabState | null
    dataGaps: string[]
    fcPlayers: FantasyCalcPlayer[]
    /** Resolve the Decision OS enrichment id per player. Default true; the grader turns it off. */
    resolveEnrichmentIds?: boolean
    /**
     * Sleeper ids FantasyCalc lists on ANOTHER of its charts today. Such a player missing from THIS
     * league's chart is below its floor, and is priced at 0 rather than left unpriced — see
     * `lib/trade-value/belowChartFloor.ts`. Only the grader passes it.
     */
    onAnotherChart?: ReadonlySet<string>
    /** Where each team's next-draft picks are projected to land — see `loadPickSlotProjection`. */
    pickSlots?: PickSlotProjection | null
    combinedPickQuote?: (pick: Extract<TradeAssetInput, { kind: 'pick' }>) => Promise<number | null>
    /**
     * The price of a pick in a startup/redraft draft being run now (`liveBoardOverall`), read from that
     * draft's remaining board by the grader (`draftBoardPickPricing.ts`). A board pick with no quote is unpriced.
     */
    draftBoardQuote?: (pick: Extract<TradeAssetInput, { kind: 'pick' }>) => { value: number; source?: string | null } | null
    /**
     * The league's platform (`fantrax`, `espn`, …). A roster player's `playerId` from such a league is
     * that platform's own id, read through its `PlayerIdentityMap` column — see `identifyProviderRosterId`.
     */
    platform?: string | null
    /** Injectable for tests; defaults to the real `PlayerIdentityMap` read. */
    resolveProviderIds?: typeof resolveProviderRosterPlayers
  },
): Promise<{
  /** One line per pick priced by its original owner's projected finish ("2027 1st projected early (62%)"). */
  pickProjections: string[]
  /** Rounds priced off the 12-team board by overall spot, for `leagueSizePickNote`. */
  pickRounds: number[]
  priced: PricedAsset[]
  lines: TradeConsolePlayerLine[]
  unresolved: string[]
  /** Unpriced skill players with a Sleeper id — the ones `onAnotherChart` could price at the floor. */
  floorCandidates: string[]
  /** Names priced at 0 because they sit below this league's chart. */
  belowFloor: string[]
  yahooRedraftZeros: string[]
}> {
  const priced: PricedAsset[] = []
  const lines: TradeConsolePlayerLine[] = []
  const unresolved: string[] = []
  const floorCandidates: string[] = []
  const belowFloor: string[] = []
  const yahooRedraftZeros: string[] = []
  const pickProjections: string[] = []
  const pickRounds: number[] = []

  for (const item of items) {
    /* The crosswalk below is football's. Yahoo's other sports carry the league's own id, read like any roster id. */
    const raw = item.kind === 'player' && item.providerIdentity?.provider === 'yahoo' && yahooProSport(args.effectiveSport)
      ? { ...item, playerId: item.providerIdentity.id, providerIdentity: undefined } : item
    const platform = raw === item ? args.platform : 'yahoo'
    if (raw.kind === 'pick' && !sportHasPickMarket(args.effectiveSport)) {
      /*
       * 🛑 THE PICK BRANCH HAD NO SPORT CHECK (trade grade audit, 2026-10-09). Every pick went to the
       * FantasyCalc chart, which is the NFL's, so in the open analyzer — where no league asset policy
       * runs — an NBA "2027 1st" was graded at an NFL first-round price. Inside a league,
       * `pickPolicyRefusal` already withheld it; this is the same rule for every caller.
       */
      const p = unpricedAsset({
        name: `${raw.year} ${ordinalRound(raw.round)}`,
        type: 'pick',
        reason: noSportPickMarketUnpricedReason(args.effectiveSport),
      })
      priced.push(p)
      lines.push(
        lineFromPriced(p, {
          sport: args.effectiveSport,
          position: 'PICK',
          team: `${raw.year}`,
          pricedSource: 'pick',
          playerId: null,
          dataSource: 'no_pick_market',
        }),
      )
      continue
    }
    if (raw.kind === 'pick' && raw.liveBoardOverall != null) {
      /*
       * A pick in a startup/redraft draft being run now: worth the players this draft expects at that slot,
       * priced on this chart by the grader (`draftBoardPickPricing.ts`). Never the rookie-pick market, which
       * has no row for it, and never a curve: no quote, no price.
       */
      const name = `${raw.year} Pick ${raw.round}${raw.roundPick != null ? `.${String(raw.roundPick).padStart(2, '0')}` : ''} (#${raw.liveBoardOverall})`
      const quote = args.draftBoardQuote?.(raw) ?? null
      const p: PricedAsset = quote && Number.isFinite(quote.value) && quote.value >= 0
        ? {
            ...repricedAsset(await pricePick({ year: raw.year, round: raw.round, tier: raw.tier ?? null }, args.nflCtx), quote.value,
              quote.source === 'allfantasy' ? 'allfantasy' : 'fantasycalc'),
            name,
          }
        : unpricedAsset({ name, type: 'pick', reason: noPickMarketUnpricedReason(raw.year, raw.round) })
      priced.push(p)
      lines.push(
        lineFromPriced(p, {
          sport: args.effectiveSport,
          position: 'PICK',
          team: `${raw.year}`,
          pricedSource: 'pick',
          playerId: null,
          dataSource: quote ? 'draft_board' : 'no_pick_market',
        }),
      )
      continue
    }
    if (raw.kind === 'pick') {
      const combined = raw.draftSide === 'combined'
      const quote = combined ? await args.combinedPickQuote?.(raw) : null
      const combinedName = `Combined ${raw.year} ${ordinalRound(raw.round)}`
      const { priced: p, dataSource, projection } = combined
        ? {
            priced: quote != null && Number.isFinite(quote) && quote > 0
              ? { ...repricedAsset(await pricePick({ year: raw.year, round: raw.round, tier: raw.tier ?? null }, args.nflCtx), quote, 'curve'), name: combinedName }
              : unpricedAsset({ name: combinedName, type: 'pick', reason: noPickMarketUnpricedReason(raw.year, raw.round) }),
            dataSource: quote != null ? 'c2c_combined_pick' : 'no_pick_market', projection: undefined,
          }
        : await priceLeagueTradePick(raw, args)
      if (projection) pickProjections.push(projection)
      if (dataSource.startsWith('fantasycalc_pick') && !args.nflCtx.largeLeagueRookiePicks) pickRounds.push(raw.round)
      priced.push(p)
      lines.push(
        lineFromPriced(p, {
          sport: args.effectiveSport,
          position: 'PICK',
          team: `${raw.year}`,
          pricedSource: 'pick',
          playerId: null,
          dataSource,
        }),
      )
      continue
    }

    if (raw.kind === 'faab') {
      const p = priceFaabAsset(raw.amount, args.waiverBudget, args.faabState)
      priced.push(p)
      lines.push(
        lineFromPriced(p, {
          sport: args.effectiveSport,
          position: 'FAAB',
          team: '—',
          pricedSource: 'faab',
          playerId: null,
          dataSource: 'league_waiver_budget',
        }),
      )
      continue
    }

    let row: SportsPlayerRecord | null = null
    let displayName = raw.name?.trim() ?? ''
    let providerSleeperId: string | null = null
    let providerPosition = raw.providerIdentity?.position ?? null
    let providerTeam = raw.providerIdentity?.team ?? null
    let yahooDefenseId: string | null = null
    let yahooAtRedraftFloor = false

    if (raw.providerIdentity?.provider === 'sleeper') {
      providerSleeperId = raw.providerIdentity.id.trim() || null
    } else if (raw.providerIdentity?.provider === 'yahoo') {
      const isNfl = args.effectiveSport === 'NFL'
      const defense = isNfl && isDefensePositionLoose(providerPosition) ? getTeamInfo(providerTeam) : null
      const defenseName = displayName.toLowerCase()
      if (defense && [defense.canonical, defense.mascot, defense.fullName].some((name) => name.toLowerCase() === defenseName)) {
        yahooDefenseId = defense.canonical
        providerSleeperId = defense.canonical
        displayName = defense.fullName
      } else {
        const chartMatch = isNfl ? yahooNflMarketMatch(args.fcPlayers, displayName, providerPosition, providerTeam) : null
        // The companion supplies FantasyCalc's explicit redraftValue field, never its dynasty price.
        const companion = !chartMatch && isNfl && args.fcPlayers.length && args.nflCtx.yahooRedraftCompanion && providerTeam
          ? yahooNflMarketMatch(await args.nflCtx.yahooRedraftCompanion(), displayName, providerPosition, providerTeam)
          : null
        if (chartMatch || companion) {
          const player = (chartMatch ?? companion)!.player
          providerSleeperId = player.sleeperId
          displayName = player.name
          yahooAtRedraftFloor = !chartMatch && companion?.redraftValue === 0
        } else {
          const identity = await resolvePlayer({ provider: 'yahoo', sourceId: raw.providerIdentity.id,
            nameHint: displayName, positionHint: providerPosition, teamHint: providerTeam, sport: args.effectiveSport,
          }).catch(() => null)
          if (!identity?.player || !['direct', 'name_match_confident'].includes(identity.confidence)
            || identity.player.sport !== args.effectiveSport
            || !valuePositionsAgree(providerPosition, identity.player.position)
            || !identity.player.providerIds.sleeper) {
            unresolved.push(displayName || 'a Yahoo player without a verified cross-provider identity')
            continue
          }
          providerSleeperId = identity.player.providerIds.sleeper
          displayName = identity.player.canonicalName
          providerPosition = identity.player.position
          providerTeam = identity.player.team
        }
      }
    }

    const lookupId = providerSleeperId ?? (declaredRollingInsightsId(raw.playerId) ? null : raw.playerId?.trim())
    const yahooMarketOnly = args.effectiveSport === 'NFL' && raw.providerIdentity?.provider === 'yahoo'
      && args.resolveEnrichmentIds === false
    if (lookupId && !yahooMarketOnly) {
      row = (await getPlayer(lookupId, { sport: args.effectiveSport })) as SportsPlayerRecord | null
      if (row && providerSleeperId && (!valuePositionsAgree(providerPosition, row.position)
        || (row.dataSource === 'sleeper' && row.id !== `${args.effectiveSport}:${providerSleeperId}`))) row = null
      if (row && raw.providerIdentity?.provider === 'yahoo' && normalizePlayerName(row.name) !== normalizePlayerName(displayName)) row = null
      if (row) displayName = row.name
    }

    if (args.effectiveSport === 'NFL') {
      if (!displayName && row) displayName = row.name
      if (!displayName) {
        args.dataGaps.push('Unnamed NFL player — skipped')
        continue
      }
      const rawId = raw.playerId?.trim()
      const rowSleeperId = row?.dataSource === 'sleeper' && row.id.startsWith('NFL:') ? row.id.slice(4) : null
      const knownSleeperId = providerSleeperId ?? rowSleeperId ?? (rawId && (
        args.nflCtx.leagueValueBySleeperId?.has(rawId) || args.nflCtx.leagueUnpricedReasonBySleeperId?.has(rawId)
        || args.fcPlayers.some(p => p.player.sleeperId === rawId)
      ) ? rawId : null)
      const candidate = knownSleeperId ? args.fcPlayers.find(p => p.player.sleeperId === knownSleeperId) : findPlayerByName(args.fcPlayers, displayName)
      const position = providerPosition ?? row?.position
      const yahooNameMatches = raw.providerIdentity?.provider !== 'yahoo' || !candidate
        || normalizePlayerName(displayName) === normalizePlayerName(candidate.player.name)
      if (!yahooNameMatches) {
        unresolved.push(displayName)
        continue
      }
      const matched = candidate && valuePositionsAgree(position, candidate.player.position) ? candidate : null
      if (!row && knownSleeperId) {
        displayName = matched?.player.name ?? args.nflCtx.leagueValueBySleeperId?.get(knownSleeperId)?.name ?? displayName
      }
      const defenseValue = args.nflCtx.yahooDefenseValue
      const valuationContext = yahooDefenseId && defenseValue != null ? {
        ...args.nflCtx,
        leagueValueBySleeperId: new Map([[yahooDefenseId, {
          value: defenseValue, name: displayName, position: 'DEF', basis: 'dst-flat' as const, sleeperId: yahooDefenseId,
        }]]),
      } : args.nflCtx
      let pa: PricedAsset | null = null
      const afBook = args.nflCtx.afLeagueMarketBook
      // An id nobody could match is never priced by a name that looks the same.
      const knownPlayer = Boolean(knownSleeperId) || (!raw.playerId && !raw.providerIdentity)
      if (afBook) {
        const id = knownSleeperId
        const market = await loadAfNflMarketQuote({ book: afBook, sleeperId: id, name: displayName, position,
          allowNameLookup: !raw.playerId && !raw.providerIdentity }).catch(() => null)
        const specialty = knownPlayer ? leagueValueForPlayer({
          name: displayName, identity: { sleeperId: id, position },
          bySleeperId: valuationContext.leagueValueBySleeperId, byNameLower: valuationContext.leagueValueByNameLower,
        }) : null
        const price = market?.marketValue ?? specialty?.value
        if (price != null) {
          pa = { name: displayName, type: 'player', position: position ?? market?.position ?? specialty?.position ?? undefined, value: price,
            source: market ? 'allfantasy' : specialty?.basis ?? 'allfantasy',
            ...(market ? { valueAsOf: market.generatedAt.toISOString() } : {}),
            assetValue: { marketValue: price, impactValue: price, vorpValue: price, volatility: 0 } }
        } else if (!knownPlayer) {
          pa = unpricedAsset({ name: displayName, type: 'player', position,
            reason: { code: 'priced_on_analysis', label: 'AF has no verified league trade price for this player.' } })
        }
      }
      // No AllFantasy price (too few recent trades): this league's own chart, unadjusted (`baseChartPrice.ts`).
      const onBaseChart = Boolean(afBook) && pa == null
      if (pa == null) {
        pa = await pricePlayer(displayName, valuationContext, { sleeperId: knownSleeperId, position })
        if (
          pa.unpriced && knownSleeperId && args.fcPlayers.length > 0 &&
          isFloorEligible(pa, position, args.nflCtx.leagueUnpricedReasonBySleeperId?.get(knownSleeperId))
        ) {
          // General cross-chart evidence cannot establish Yahoo redraft value when the provider's
          // own redraft coverage is partial. For a known Yahoo redraft player require explicit zero.
          const allowCrossChartFloor = !args.nflCtx.yahooRedraftCompanion || raw.providerIdentity?.provider !== 'yahoo'
          if (allowCrossChartFloor) floorCandidates.push(knownSleeperId)
          if (yahooAtRedraftFloor || (allowCrossChartFloor && args.onAnotherChart?.has(knownSleeperId))) {
            pa = belowChartFloorAsset(displayName, pa.position ?? position ?? undefined)
            if (yahooAtRedraftFloor) yahooRedraftZeros.push(displayName)
            else belowFloor.push(displayName)
          }
        }
        // The driver model reads one shape for every player in a saved league, whichever price he carries.
        if (onBaseChart && !pa.unpriced) {
          const price = pa.assetValue.marketValue
          pa = { ...pa, assetValue: { marketValue: price, impactValue: price, vorpValue: price, volatility: 0 } }
        }
      }
      const defenderProjection = pa.source === 'idp-vorp' ? leagueValueForPlayer({
        name: displayName, identity: { sleeperId: knownSleeperId, position },
        bySleeperId: args.nflCtx.leagueValueBySleeperId,
        byNameLower: args.nflCtx.leagueValueByNameLower,
      })?.projection : null
      const unpricedReason = pa.unpriced
        ? pa.unpricedReason ?? (knownSleeperId ? args.nflCtx.leagueUnpricedReasonBySleeperId?.get(knownSleeperId) : null)
          ?? args.nflCtx.leagueUnpricedReasonByNameLower?.get(displayName.trim().toLowerCase())
        : null
      if (unpricedReason) args.dataGaps.push(`${displayName}: ${unpricedReason.label}.`)
      else if ((!afBook || onBaseChart) && !matched && row && pa.source !== 'idp-vorp' && pa.source !== 'kicker-flat' && pa.source !== 'dst-flat') {
        args.dataGaps.push(`No market-feed match for "${displayName}"; ${pa.unpriced ? 'no value available' : 'using fallback pricing'}.`)
      }
      priced.push(pa)
      const headshot = row?.headshotUrl ?? row?.headshotUrlLg ?? row?.headshotUrlSm ?? null
      const src: TradeConsolePlayerLine['pricedSource'] =
        pa.source === 'allfantasy' ? 'allfantasy' : pa.source === 'fantasycalc' || pa.source === 'excel'
          ? 'fantasycalc'
          : pa.source === 'idp-vorp' || pa.source === 'kicker-flat' || pa.source === 'dst-flat'
            ? 'idp_league'
            : 'unknown'
      lines.push(
        lineFromPriced(pa, {
          playerId: row?.id ?? raw.playerId ?? null,
          enrichmentPlayerId:
            args.resolveEnrichmentIds === false
              ? null
              : knownSleeperId ?? await resolveEnrichmentPlayerId(displayName, 'NFL', pa.position ?? row?.position ?? null),
          sport: 'NFL',
          team: row?.team ?? providerTeam ?? matched?.player.maybeTeam ?? '—',
          headshotUrl: headshot,
          logoUrl: row?.logoUrl ?? null,
          injuryStatus: row?.injuryStatus ?? null,
          pricedSource: src,
          dataSource: onBaseChart && src === 'fantasycalc' ? AF_BASE_CHART_SOURCE
            : afBook ? 'allfantasy' : row?.dataSource ?? 'fantasycalc+rolling',
          position: pa.position ?? row?.position ?? '—',
          ...(defenderProjection ? {
            effectiveProjection: defenderProjection.points,
            projectionSource: 'league_idp_history' as const,
            projectionScope: { season: defenderProjection.season, week: defenderProjection.week },
            projectionNotes: [`${defenderProjection.season} week ${defenderProjection.week}: league-scored defensive history estimate. Live injury and weather adjustments are not included in this estimate.`],
          } : {}),
        }, { reasonPosition: position ?? null, unpricedReason }),
      )
      continue
    }

    /*
     * 🛑 A NON-SLEEPER ROSTER ID USED TO END HERE AS "COULD NOT RESOLVE" (2026-11-19). The Trade Center
     * sends a roster player's `playerId` as the league's own id — a Fantrax id in a Fantrax league — and
     * `getPlayer` keys records by Sleeper-shaped ids, so it missed. The name search below was then
     * skipped because a `playerId` was present, and an NHL Fantrax trade (Hughes for Montour + Hintz)
     * was refused before the NHL points grader, which reads Fantrax ids itself, ever ran. The id is
     * now read through the platform's `PlayerIdentityMap` column (the rule the roster list already
     * uses to show the names), in this order:
     *   1. the identity's Rolling Insights (then Sleeper) id → the record keyed by it. Measured on
     *      production the same day, outside the NFL NO Fantrax-linked identity carries a Sleeper id,
     *      but the Rolling Insights id reaches a record for NHL 186/196, NBA 298/307, NCAAB 2819/2909.
     *      The record must carry the identity's NAME: `sports_players` keys Sleeper- and RI-seeded
     *      rows the same way (`NHL:<number>`), so a bare number is not proof of the person;
     *   2. the name, narrowed by the identity's position — "Jack Hughes" is two NHL centres (NJD and
     *      LA), which only step 1 tells apart, and is why it comes first;
     *   3. the identity itself. It proves the player exists, and every sport grader reads the league's
     *      own ids, so an unrecordable player is an unpriced line, never "could not resolve".
     */
    let identityPosition: string | null = null
    let identity: ResolvedProviderPlayer | null = null
    if (!row && !providerSleeperId && !raw.providerIdentity && raw.playerId?.trim() && platform) {
      identity = await identifyProviderRosterId(raw.playerId.trim(), platform, args.effectiveSport, args.resolveProviderIds)
      if (identity) {
        identityPosition = identity.position
        displayName = identity.name || displayName
        for (const key of [identity.rollingInsightsId, identity.sleeperId]) {
          if (!key || row) continue
          const keyed = (await getPlayer(key, { sport: args.effectiveSport })) as SportsPlayerRecord | null
          if (keyed && sameAthleteName(keyed.name, identity.name) && valuePositionsAgree(identity.position, keyed.position)) row = keyed
        }
      }
    }
    /*
     * ⚠ A SELECTED ID THAT MISSES IS NEVER REPLACED BY A NAME HIT (`__tests__/values/player-value-identity.test.ts`):
     * a typed or search-picked id that resolves to nothing must not turn into whichever namesake the name
     * search returns. The one exception is an id the platform's identity map has already identified —
     * then the name searched is the IDENTITY's, proven by that id, not a guess.
     */
    if (!row && !raw.providerIdentity && (!raw.playerId?.trim() || identity) && displayName.length >= 2) {
      const found = await searchPlayers(displayName, args.effectiveSport)
      const named = found.filter(p => p.name.trim().toLowerCase() === displayName.toLowerCase())
      /*
       * The identity's position separates namesakes (two Sebastian Ahos: a C and a D). It only ever
       * narrows: sources label hockey forwards differently (C / LW / RW / F), so a filter that empties
       * the list is a labelling disagreement, not evidence, and the unfiltered rows stand.
       */
      const byPosition = identityPosition ? named.filter(p => valuePositionsAgree(identityPosition, p.position)) : named
      const exact = byPosition.length > 0 ? byPosition : named
      row = (exact.length === 1 ? exact[0] : await onePersonNamed(exact, args.effectiveSport)) as SportsPlayerRecord | null
    }
    if (!row && identity && raw.playerId?.trim()) row = identityAsRecord(identity, raw.playerId.trim(), args.effectiveSport)
    if (!row) {
      unresolved.push(displayName || raw.playerId || 'unknown')
      continue
    }

    /*
     * 🛑 FOUND IS NOT PRICED, AND OUTSIDE THE NFL NOTHING ON FILE IS A TRADE VALUE (trade grade audit,
     * 2026-10-09). This used to price the row with `sportsRecordToPricedAsset`: `dynasty_value × 75`,
     * else `projections.points × 45`. Measured in production, neither is a value —
     *   - `dynasty_value` is the row's POSITION in a provider list squeezed to 1–100
     *     (`sports-data-importer.ts` `buildDynastyValueRows`), so 800 soccer players were graded on
     *     their list order;
     *   - no row in any sport carries a projection key the fallback reads, so every NBA, NHL and
     *     NCAAB player fell through — and was then reported as "Could not resolve … fix spelling".
     * The player was found; he is unpriced, with the sport's reason. The deal is withheld by the grade
     * like any other unpriced asset, and a college redraft league still reaches its own
     * points-over-replacement grade, which the "not found" exit used to block.
     */
    const pa = unpricedAsset({
      name: row.name,
      type: 'player',
      position: row.position,
      reason: analysisUnpricedReason({ position: row.position, sport: row.sport ?? args.effectiveSport }),
    })
    priced.push(pa)
    lines.push(
      lineFromPriced(pa, {
        playerId: row.id,
        // Same seam for every other sport: `row.id` is the slug id, which the enrichment port
        // cannot read either. Resolving from the resolved row's own name keeps the two branches
        // honest about the same distinction.
        enrichmentPlayerId:
          args.resolveEnrichmentIds === false ? null : await resolveEnrichmentPlayerId(row.name, row.sport, row.position),
        sport: row.sport,
        team: row.team,
        headshotUrl: row.headshotUrl ?? row.headshotUrlLg ?? row.headshotUrlSm,
        logoUrl: row.logoUrl,
        injuryStatus: row.injuryStatus,
        pricedSource: 'unknown',
        dataSource: row.dataSource,
        position: row.position,
      }, { reasonPosition: row.position, unpricedReason: pa.unpricedReason }),
    )
  }

  return { priced, lines, unresolved, floorCandidates, belowFloor, yahooRedraftZeros, pickProjections, pickRounds }
}

export function pprForNflFromLeagueContext(
  norm: NormalizedLeagueContext | null,
  leagueRow: LoadedTradeLeague | null,
): 0 | 0.5 | 1 {
  const fmt = norm?.scoring?.labels?.receptionFormat
  if (fmt === 'ppr') return 1
  if (fmt === 'half_ppr') return 0.5
  if (fmt === 'standard') return 0
  const s = (leagueRow?.scoring ?? '').toLowerCase()
  if (s.includes('half') || s.includes('0.5')) return 0.5
  if (s.includes('standard') && !s.includes('half')) return 0
  if (s.includes('ppr') || s.includes('full')) return 1
  return 1
}

/** The chart a trade is priced on for one league, and the valuation context that reads it. */
export type LeagueTradeChart = {
  proposalRules?: import('./tradeEligibility').ProposalTradeRules
  leagueSize: number
  /** Null in global mode (no league): graded on the chart alone, and labelled so. */
  marketCtx: ReturnType<typeof marketContextFor> | null
  chartIsDynasty: boolean
  tePremium: boolean
  isSuperFlex: boolean
  waiverBudget: number
  /**
   * True only when `waiverBudget` is the league's OWN (an override or the saved league budget), not the $100
   * stand-in. A completed trade's budget money is priced only then: $5000 of a Fantrax budget read against $100
   * is "a whole budget" on any league whose real budget is larger, which is a confident wrong letter.
   */
  waiverBudgetFromLeague?: boolean
  /**
   * This league's FAAB state (`loadLeagueFaabState`), or null: FAAB then prices on the linear formula. TODAY's
   * balances and week — so a dated chart (`withDatedMarket`) drops it rather than price a past trade on them.
   */
  faabState?: LeagueFaabState | null
  /** The reception weight the chart was REQUESTED with — `scoringFit` measures against this. */
  pprNfl: 0 | 0.5 | 1
  fcPlayers: FantasyCalcPlayer[]
  /** When `fcPlayers` was synced from FantasyCalc (ISO) — the age of every market value on the chart. */
  fcSyncedAt?: string | null
  nflCtx: ValuationContext
  /**
   * Where each team's next-draft picks are projected to land, from today's standings (dynasty and keeper
   * charts with a league). Null on a dated chart: a past trade is not priced on today's standings.
   */
  pickSlots?: PickSlotProjection | null
  valuationGaps?: string[]
  /** Active roster spots per team (starters + bench) the league states, or null — see `rosterSpotCharge.ts`. */
  rosterSpots?: number | null
}

/**
 * Resolve the chart for a league and fetch it. Moved verbatim from the console; the console's
 * request overrides (`leagueSize`, `tePremium`, `isSuperFlex`, `waiverBudget`) ride in `overrides`.
 */
/** Read the league chart from the current stored market without refreshing a provider. */
export function readStoredLeagueTradeChart(profile: ReturnType<typeof fantasyCalcSettingsForChart>) {
  return readFantasyCalcValuesFromDb(profile, { allowStale: false })
}

export async function resolveLeagueTradeChart(args: {
  leagueRow: LoadedTradeLeague | null
  leagueSnapshot: TradeConsoleLeagueSnapshot | null
  leagueNormCtx: NormalizedLeagueContext | null
  /** `isDynasty` applies only with no league (the open analyzer's format picker); a league uses its own book. */
  overrides?: { leagueSize?: number; tePremium?: boolean; isSuperFlex?: boolean; waiverBudget?: number; isDynasty?: boolean }
  mark?: (name: string) => void
  /**
   * Resolve the league's chart SETTINGS without loading today's market or this league's defender
   * board: no players on it, so nothing prices until `withDatedMarket` puts a dated capture on it.
   * For a job that prices completed trades at the time of the trade and must not touch today's
   * values (or the FantasyCalc fetch behind them) at all — the re-price script.
   */
  marketless?: boolean
}): Promise<LeagueTradeChart> {
  const { leagueRow, leagueSnapshot, leagueNormCtx } = args
  const coverage = leagueRow ? tradeFormatCoverage(leagueRow) : { gaps: [], prohibitedReason: null }
  const input = args.overrides ?? {}
  const savedTeamCount = leagueSnapshot?.leagueSize ?? leagueRow?.leagueSize
  const hasSavedTeamCount = typeof savedTeamCount === 'number' && Number.isInteger(savedTeamCount) && savedTeamCount >= 2
  const leagueSize = input.leagueSize ?? (hasSavedTeamCount ? savedTeamCount : 12)
  const valuationGaps = leagueRow && !hasSavedTeamCount
    ? [...coverage.gaps, `This league has no verified team count. The grade uses ${leagueSize} teams.`]
    : coverage.gaps
  /*
   * 🛑 THE LEAGUE'S OWN CHART, BY THE SAME RULE EVERY OTHER SURFACE PRICES IT WITH.
   *
   * This requested `isDynasty: true` for EVERY league, so a redraft trade was priced on dynasty
   * values — a rookie's multi-year upside set against a veteran's one season, in a league where
   * only this season exists. `marketContextFor` is the rule the Player Finder, the value book and
   * the waiver pool already share (dynasty/keeper/superflex from `valueBook.leagueVariantFor`,
   * reception weight from the league's own `scoring_settings`); the verdict now asks for the chart
   * those surfaces show. Global mode (no league) keeps the old dynasty default, and says so.
   */
  const marketCtx = leagueRow ? marketContextFor(leagueRow.settings, leagueRow.leagueType, leagueSize) : null
  const chartIsDynasty = marketCtx ? pricesOnDynastyChart(marketCtx.variant) : input.isDynasty ?? true
  const tePremium =
    input.tePremium ??
    leagueSnapshot?.tePremiumHint ??
    (typeof leagueNormCtx?.scoring?.labels?.tePremiumExtra === 'number' &&
      leagueNormCtx.scoring.labels.tePremiumExtra > 0)
  const isSuperFlex =
    input.isSuperFlex ??
    marketCtx?.variant.superflex ??
    leagueNormCtx?.scoring?.labels?.isSuperflex ??
    leagueSnapshot?.isSuperFlexHint ??
    false
  const waiverBudget =
    input.waiverBudget ??
    leagueSnapshot?.waiverBudget ??
    100
  const waiverBudgetFromLeague = [input.waiverBudget, leagueSnapshot?.waiverBudget].some((b) => typeof b === 'number' && Number.isFinite(b) && b > 0)

  /*
   * The chart's reception weight is the league's, when the league states one: `scoringFit` measures
   * each position's rule AGAINST the weight the chart was fetched with, so the two must be the same
   * number or the adjustment is measured against a chart nobody requested.
   */
  const pprNfl: 0 | 0.5 | 1 = marketCtx
    ? marketCtx.scoring.format === 'ppr'
      ? 1
      : marketCtx.scoring.format === 'half_ppr'
        ? 0.5
        : 0
    : pprForNflFromLeagueContext(leagueNormCtx, leagueRow)
  const asOf = new Date().toISOString().slice(0, 10)
  /*
   * ⚠ TOLERANCE TIGHTENED FROM THE 6 h DEFAULT TO 2 h, WHICH MAKES VALUES FRESHER, NOT FASTER.
   * `/api/cron/fantasycalc-warm` refreshes every demanded profile hourly, so a served value is
   * normally under an hour old; 2 h absorbs one missed run. Beyond that this falls through to a
   * live fetch — slower for that one caller, but still correct and still fresh, which is the
   * degrade Guap asked for when choosing freshness over the ~2 s this phase used to cost.
   *
   * 🛑 DO NOT WIDEN THIS TO BUY LATENCY. That was the alternative fix and it was rejected on
   * purpose: it removes the same seconds by serving staler valuations. If the warm cron is ever
   * retired, this number has to come back DOWN to 6 h or lower, not up.
   */
  /*
   * 🛑 FANTASYCALC IS AN NFL CHART, AND ONLY THE NFL PATH READS IT (`effectiveSport === 'NFL'` in
   * `resolveAssets`; picks too — `sportHasPickMarket`). An NBA, NHL or MLB league fetched it anyway, and
   * because a cold profile rethrows when the vendor fails (`getFantasyCalcChartDbFirst`), an unreachable
   * FantasyCalc failed the whole grader for a sport that never uses it: "This league's values could not
   * be loaded just now" in place of the sport grader's own answer (Fantrax-scale simulation, 2026-11-07).
   * A league of unknown sport — the console's global mode — still gets the chart.
   */
  const leagueSport = String(leagueRow?.sport ?? leagueSnapshot?.sport ?? '').trim().toUpperCase()
  const readsNflChart = !leagueSport || leagueSport === 'NFL'
  const largeLeagueRookiePicks = readsNflChart && chartIsDynasty && leagueSize > LARGE_LEAGUE_PICK_THRESHOLD
  const marketProfile = fantasyCalcSettingsForChart({ chartIsDynasty, isSuperFlex, leagueSize, pprNfl })
  const { players: fcPlayers, syncedAt: fcSyncedAt } = args.marketless || !readsNflChart
    ? { players: [] as FantasyCalcPlayer[], syncedAt: null }
    : largeLeagueRookiePicks
      ? await readStoredLeagueTradeChart(marketProfile)
      : await getFantasyCalcChartDbFirst(marketProfile, { maxStaleMs: 1000 * 60 * 60 * 2 })
  args.mark?.('fantasycalc')

  /*
   * This league's defenders, priced by its own scoring rather than by the flat
   * per-position constant in lib/hybrid-valuation.ts. Keyed off `platformLeagueId`
   * because the console works in INTERNAL League.id space and Sleeper's roster and
   * settings endpoints do not answer to that id.
   */
  /*
   * Built from the SLEEPER league — its settings, rosters and player index, all read from Sleeper by
   * `platformLeagueId`. A Fantrax, ESPN or native league's id is not a Sleeper league id, so every grade
   * there spent a Sleeper call on a league that does not exist (Fantrax-scale simulation: 63 calls across
   * four leagues). Skipped only when the platform is KNOWN not to be Sleeper.
   */
  const platform = String(leagueRow?.platform ?? '').trim().toLowerCase()
  const sleeperBacked = !platform || platform === 'sleeper'
  const yahooNfl = platform === 'yahoo' && leagueSport === 'NFL' && !args.marketless
  const leagueValues = leagueRow?.platformLeagueId && !args.marketless && sleeperBacked && readsNflChart
    ? await loadLeagueTradeValues({
        prisma,
        platformLeagueId: leagueRow.platformLeagueId,
        isDynasty: chartIsDynasty,
      }).catch(() => null)
    : null

  const yahooDefenseValue = yahooNfl ? resolveLeagueDefenseValue({
    rosterPositions: expandProviderRosterPositions(leagueRow?.settings?.roster_positions),
    numTeams: leagueSize,
    isDynasty: chartIsDynasty,
  }).value : null
  let companionRequest: Promise<FantasyCalcPlayer[]> | undefined
  const yahooRedraftCompanion = yahooNfl && !chartIsDynasty
    ? () => companionRequest ??= getFantasyCalcChartDbFirst({ ...marketProfile, isDynasty: true }, { maxStaleMs: 1000 * 60 * 60 * 2 })
      .then(({ players }) => players).catch(() => [])
    : undefined

  // Today's balances and week: never for a marketless (dated re-pricing) chart.
  const faabState = args.marketless ? null : await loadLeagueFaabState(leagueRow, chartIsDynasty)

  const nflCtx: ValuationContext = {
    ...(leagueRow && leagueSport === 'NFL' && !args.marketless ? { afLeagueMarketBook: valueBookFor(leagueRow.settings, leagueRow.leagueType) } : {}),
    asOfDate: asOf,
    isSuperFlex,
    fantasyCalcPlayers: fcPlayers,
    numTeams: leagueSize,
    ...(yahooRedraftCompanion && { yahooRedraftCompanion }),
    ...(yahooDefenseValue != null && { yahooDefenseValue }),
    ...(largeLeagueRookiePicks ? { largeLeagueRookiePicks } : {}),
    ...(leagueValues && leagueValues.byNameLower.size > 0 && { leagueValueByNameLower: leagueValues.byNameLower }),
    leagueValueBySleeperId: leagueValues?.bySleeperId,
    leagueUnpricedReasonBySleeperId: leagueValues?.unpricedReasonBySleeperId,
    leagueUnpricedReasonByNameLower: leagueValues?.unpricedReasonByNameLower,
  }

  const pickSlots = leagueRow && chartIsDynasty && !args.marketless
    ? await loadPickSlotProjection({ leagueId: leagueRow.id, settings: leagueRow.settings, season: leagueRow.season, status: leagueRow.status }).catch(() => null)
    : null

  return {
    leagueSize,
    proposalRules: {
      tradesEnabled: leagueNormCtx?.lineupBehavior.bestBallSettings?.tradesEnabled ?? null,
      draftPickTrading: leagueNormCtx?.trade.draftPickTrading ?? null,
      formatProhibition: coverage.prohibitedReason,
    },
    marketCtx,
    chartIsDynasty,
    tePremium: Boolean(tePremium),
    isSuperFlex,
    waiverBudget,
    waiverBudgetFromLeague,
    faabState,
    pprNfl,
    fcPlayers,
    fcSyncedAt,
    nflCtx,
    pickSlots,
    valuationGaps: largeLeagueRookiePicks
      ? [...valuationGaps, 'Player market values use the stored 12-team chart. Rookie picks are estimated from overall position on that chart.']
      : valuationGaps,
    rosterSpots: leagueRow ? rosterSpotsFromSettings(leagueRow.settings) : null,
  }
}

/**
 * The same league chart, priced on ONE DAY'S stored market instead of today's — for grading a
 * completed trade at the time of the trade (`lib/decision-os/trade/completedTradeGrade.ts`).
 *
 * Everything that describes the LEAGUE is kept: its book (dynasty/redraft × SF/1QB), size, reception
 * weight (`pprNfl`, which `scoringFit` measures against), scoring settings, waiver budget and
 * proposal rules. Everything that describes TODAY is removed:
 *
 *   - the market rows → the dated capture's rows (players, and pick rows where the capture has them);
 *   - this league's defender/kicker board (`loadLeagueTradeValues`) → dropped. It is built from the
 *     CURRENT projection week and has no dated history, so a defender, kicker or team defense is
 *     unpriced here — and an unpriced asset sends the whole trade back to its first-graded original;
 *   - this league's FAAB state (today's balances and week) → dropped: FAAB in a past trade prices on
 *     the linear formula, never on balances and a week the trade did not happen in.
 *   - the projected pick slots (`pickSlots`) → dropped: they are today's standings, so a pick in a past
 *     trade prices on the dated board's generic round row.
 *
 * 🛑 `asOfDate` STAYS TODAY. It is NOT the trade date, on purpose: `pricePlayer` treats a past
 * `asOfDate` as a hindsight query and routes it to `data/historical-values/*.json` — name-joined,
 * clamped to 2026-02-05, on another scale, and falling through to today's FantasyCalc value for a
 * player it lacks. Supplying the dated rows as `fantasyCalcPlayers` is the whole of "on that date".
 */
export function withDatedMarket(
  chart: LeagueTradeChart,
  market: { capturedOn: string; players: FantasyCalcPlayer[] },
): LeagueTradeChart {
  return {
    ...chart,
    faabState: null,
    fcPlayers: market.players,
    fcSyncedAt: `${market.capturedOn}T00:00:00.000Z`,
    pickSlots: null,
    nflCtx: {
      asOfDate: chart.nflCtx.asOfDate,
      isSuperFlex: chart.nflCtx.isSuperFlex,
      fantasyCalcPlayers: market.players,
      numTeams: chart.nflCtx.numTeams,
      ...(chart.nflCtx.largeLeagueRookiePicks ? { largeLeagueRookiePicks: true } : {}),
    },
  }
}

/**
 * ⚠ ONLY WITHOUT A LEAGUE. A flat ×1.15 for "has any TE premium" priced a 0.25 bonus and a 1.0
 * bonus the same. In a league the premium is the league's actual reception rule, applied per
 * position by `scoringFit` as a visible adjustment; applying this too would count it twice.
 */
export function applyChartTePremium(chart: LeagueTradeChart, assets: PricedAsset[]): PricedAsset[] {
  if (!chart.tePremium || chart.marketCtx) return assets
  const mult = 1.15
  return assets.map((a) => {
    if (a.position?.toUpperCase() === 'TE') {
      const boosted = Math.round(a.value * mult)
      return {
        ...a,
        value: boosted,
        assetValue: {
          ...a.assetValue,
          marketValue: Math.round(a.assetValue.marketValue * mult),
          impactValue: Math.round(a.assetValue.impactValue * mult),
          vorpValue: Math.round(a.assetValue.vorpValue * mult),
          volatility: a.assetValue.volatility,
        },
      }
    }
    return a
  })
}
