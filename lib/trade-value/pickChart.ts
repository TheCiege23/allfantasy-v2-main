import type { FantasyCalcPlayer } from '@/lib/fantasycalc'
import { REFERENCE_TEAMS } from '@/lib/pick-curve'

/**
 * WHAT THE CHART SAYS A DRAFT PICK IS WORTH, FOR ONE LEAGUE SIZE. PURE.
 *
 * Moved out of `leagueTradePricing.ts` (2026-12-24, same prices) so the grade and the trade learners read ONE price for a
 * pick. The learners kept a price list of their own (`lib/pick-curve.ts`, a 1st = 950) after the grade had moved to the
 * chart's (a 1st = about 2,900): see `lib/trade-market/pickListPrice.ts` for what that did.
 */
export type PickRows = ReadonlyArray<Pick<FantasyCalcPlayer, 'player' | 'value'>>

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

/** A chart carries a few dozen pick names and the trade learners read them thousands of times: each is parsed once. */
const parsedNames = new Map<string, ChartPickName | null>()

function parseChartPickName(name: string): ChartPickName | null {
  const known = parsedNames.get(name)
  if (known !== undefined) return known
  const parsed = readChartPickName(name)
  if (parsedNames.size < 2000) parsedNames.set(name, parsed)
  return parsed
}

function readChartPickName(name: string): ChartPickName | null {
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
 * A chart's pick rows, read out of it once, with the prices already worked out from them.
 *
 * 🛑 EVERY LOOKUP USED TO WALK THE WHOLE CHART (2026-12-25). One pick in a 32-team league is 32 spots, each scaled by
 * the 12 of its round, each read by several lookups, over about 460 rows that are nearly all players: 26 ms for one
 * pick on a GitHub Linux machine, 0.01 ms at 12 teams. Grading a page of trades held the only thread of the web server.
 *
 * Kept for as long as the chart itself is. A chart is never edited in place: a new one is a new array.
 */
type ChartPicks = { rows: Array<ChartPickName & { value: number | null }>; prices: Map<string, number | null> }
const picksByChart = new WeakMap<PickRows, ChartPicks>()

function chartPicks(fcPlayers: PickRows): ChartPicks {
  const known = picksByChart.get(fcPlayers)
  if (known) return known
  const rows: ChartPicks['rows'] = []
  for (const r of fcPlayers) {
    if (r.player?.position?.toUpperCase() !== 'PICK') continue
    const parsed = parseChartPickName(r.player.name ?? '')
    if (parsed) rows.push({ ...parsed, value: typeof r.value === 'number' ? r.value : null })
  }
  const picks = { rows, prices: new Map() }
  picksByChart.set(fcPlayers, picks)
  return picks
}

function remembered(fcPlayers: PickRows, key: string, work: () => number | null): number | null {
  const { prices } = chartPicks(fcPlayers)
  let price = prices.get(key)
  if (price === undefined) prices.set(key, (price = work()))
  return price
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
  fcPlayers: PickRows,
  year: number,
  round: number,
  tier: 'early' | 'mid' | 'late' | null,
): number | null {
  return remembered(fcPlayers, `${year}|${round}|${tier}`, () =>
    chartRoundValue(fcPlayers, year, round, tier) ?? extrapolatedLateRound(fcPlayers, year, round, tier))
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
export type PickTier = 'early' | 'mid' | 'late'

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
  return remembered(fcPlayers, `${year}|${round}|${tier}|${teams}`, () => averageOfSpots(fcPlayers, year, round, tier, teams))
}

function averageOfSpots(fcPlayers: PickRows, year: number, round: number, tier: PickTier | null, teams: number): number | null {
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
export function leagueSlotValue(fcPlayers: PickRows, year: number, round: number, slot: number, teams: number): number | null {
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
export function chartRounds(fcPlayers: PickRows, year: number): number[] {
  const rounds = new Set<number>()
  for (const r of chartPicks(fcPlayers).rows) if (r.value != null && r.season === year) rounds.add(r.round)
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
function nearestSeasonRatio(fcPlayers: PickRows, year: number): number | null {
  let nearest = year
  for (const r of chartPicks(fcPlayers).rows) if (r.season < nearest) nearest = r.season
  if (nearest === year) return null
  const [last, prev] = chartRounds(fcPlayers, nearest)
  const a = prev != null ? chartRoundValue(fcPlayers, nearest, prev, null) : null
  const b = last != null ? chartRoundValue(fcPlayers, nearest, last, null) : null
  if (a == null || b == null || !(a > 0) || last == null || prev == null) return null
  return Math.min(LATE_ROUND_RATIO_CEILING, Math.max(LATE_ROUND_RATIO_FLOOR, (b / a) ** (1 / (last - prev))))
}

function extrapolatedLateRound(
  fcPlayers: PickRows,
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

/** The chart's own price for exactly this season and round, or null when it carries no such row. */
export function chartRoundValue(
  fcPlayers: PickRows,
  year: number,
  round: number,
  tier: 'early' | 'mid' | 'late' | null,
): number | null {
  const all: number[] = []
  const bySlot: Array<{ slot: number; value: number }> = []
  const byTier: Record<'early' | 'mid' | 'late', number[]> = { early: [], mid: [], late: [] }
  for (const r of chartPicks(fcPlayers).rows) {
    if (r.value == null || r.season !== year || r.round !== round) continue
    // A tier row prices that tier only; an untiered pick keeps the chart's own generic row.
    if (r.tier) {
      byTier[r.tier].push(r.value)
      continue
    }
    all.push(r.value)
    if (r.slot != null) bySlot.push({ slot: r.slot, value: r.value })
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

/** The chart's row for exactly this slot ("2027 Pick 1.04"), or null. */
export function chartSlotValue(
  fcPlayers: PickRows,
  year: number,
  round: number,
  slot: number,
): number | null {
  return chartPicks(fcPlayers).rows.find((r) => r.value != null && r.season === year && r.round === round && r.slot === slot)?.value ?? null
}
