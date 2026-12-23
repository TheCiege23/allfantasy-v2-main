import type { PricedAsset } from '@/lib/hybrid-valuation'
import { scoringFit } from '@/lib/trade-value/scoringFit'
import {
  applyLeagueAdjustments,
  describeValueBasis,
  leagueTradeTotals,
  type LeagueTradeTotals,
  type LeagueValueAdjustment,
  type LeagueValuedLine,
} from '@/lib/trade-value/leagueTradeValue'
import type { NeedFactors } from '@/lib/trade-value/viewerNeedFactors'
import type { TradeConsoleAnalyzeResult, TradeConsolePlayerLine } from './types'

/** A pick or FAAB line: priced on its own curve, never by position rules or roster need. */
export function isNonPlayerLine(l: Pick<TradeConsolePlayerLine, 'pricedSource'>): boolean {
  return l.pricedSource === 'pick' || l.pricedSource === 'faab'
}

/** The market value a line is graded from, or null when the pricer found nothing. */
export function gradeBaseOf(l: TradeConsolePlayerLine, pa: PricedAsset | undefined): number | null {
  return l.unpriced || !pa ? null : pa.assetValue.marketValue
}

export type LeagueGradeInput = {
  giveLines: TradeConsolePlayerLine[]
  getLines: TradeConsolePlayerLine[]
  /** Priced assets, index-aligned with the lines (the console pushes them in pairs). */
  givePriced: PricedAsset[]
  getPriced: PricedAsset[]
  /** The league, when there is one. Null = global mode: graded on the chart alone, and labelled so. */
  league: {
    /** The league's `scoring_settings`, numeric (see `marketContextFor`). */
    scoringSettings: Record<string, number> | null
  } | null
  /** What the chart was fetched as. `ppr` MUST be the weight the chart was requested with. */
  chart: { dynasty: boolean; superflex: boolean; teams: number | null; ppr: number }
  needFactors: NeedFactors | null
  /**
   * The AllFantasy trade market's move per line (`lib/trade-market/afTradeMarketReads.ts`), index-aligned
   * with the lines like `needFactors`. Null entries and an absent field mean "no trade evidence" and leave
   * the line exactly as before.
   */
  tradeMarket?: {
    give: ReadonlyArray<LeagueValueAdjustment | null>
    get: ReadonlyArray<LeagueValueAdjustment | null>
  } | null
  /**
   * The measured lineup adjustment per line (4-QB, 2-TE, 3-WR … — `afTradeMarketReads.lineupAdjustment`),
   * index-aligned with the lines. Same contract as `tradeMarket`.
   */
  lineup?: {
    give: ReadonlyArray<LeagueValueAdjustment | null>
    get: ReadonlyArray<LeagueValueAdjustment | null>
  } | null
  /** Sentence(s) the basis must carry about the lineup — e.g. "unusual for TEs, not enough evidence". */
  lineupNote?: string | null
  /**
   * The learned pick market's move per PICK line (`lib/trade-market/learnedInGrades.ts`, `TRADE_LEARNED_PICKS=on`),
   * index-aligned with the lines. Only pick lines read it — the player market above never touches a pick.
   */
  learnedPicks?: {
    give: ReadonlyArray<LeagueValueAdjustment | null>
    get: ReadonlyArray<LeagueValueAdjustment | null>
  } | null
}

export type LeagueGrade = {
  giveLines: TradeConsolePlayerLine[]
  getLines: TradeConsolePlayerLine[]
  totals: LeagueTradeTotals
  valueBasis: TradeConsoleAnalyzeResult['valueBasis']
}

/**
 * Price both sides of a deal for this league and total them — the numbers the verdict is graded on.
 * PURE. See `lib/trade-value/leagueTradeValue.ts` for the decision this implements.
 */
export function gradeOnLeagueValue(input: LeagueGradeInput): LeagueGrade {
  const { league, chart } = input
  const scoringAdjustment = (l: TradeConsolePlayerLine): LeagueValueAdjustment | null => {
    if (!league || isNonPlayerLine(l)) return null
    const fit = scoringFit(league.scoringSettings, l.position, chart.ppr)
    return fit && fit.multiplier !== 1 ? { kind: 'scoring', factor: fit.multiplier, reason: fit.reason } : null
  }
  const value = (
    lines: TradeConsolePlayerLine[],
    priced: PricedAsset[],
    need: NeedFactors['give'] | undefined,
    market: ReadonlyArray<LeagueValueAdjustment | null> | undefined,
    lineup: ReadonlyArray<LeagueValueAdjustment | null> | undefined,
    picks?: ReadonlyArray<LeagueValueAdjustment | null>,
  ) =>
    lines.map((l, i) =>
      applyLeagueAdjustments(gradeBaseOf(l, priced[i]), [
        isNonPlayerLine(l) ? null : market?.[i] ?? null,
        isNonPlayerLine(l) ? null : lineup?.[i] ?? null,
        l.pricedSource === 'pick' ? picks?.[i] ?? null : null,
        scoringAdjustment(l),
        need?.[i] ?? null,
      ]),
    )
  const giveValued: LeagueValuedLine[] = value(input.giveLines, input.givePriced, input.needFactors?.give, input.tradeMarket?.give, input.lineup?.give, input.learnedPicks?.give)
  const getValued: LeagueValuedLine[] = value(input.getLines, input.getPriced, input.needFactors?.get, input.tradeMarket?.get, input.lineup?.get, input.learnedPicks?.get)
  const withLeagueValue = (lines: TradeConsolePlayerLine[], valued: LeagueValuedLine[]) =>
    lines.map((l, i) => ({ ...l, leagueValue: valued[i]?.leagueValue ?? null, valueAdjustments: valued[i]?.adjustments ?? [] }))

  const kinds = new Set([...giveValued, ...getValued].flatMap((v) => v.adjustments.map((a) => a.kind)))
  const bonusTe = league?.scoringSettings?.bonus_rec_te
  const chartWords = describeValueBasis({
    ...chart,
    tePremium: league && typeof bonusTe === 'number' ? bonusTe : null,
  })

  // Players and picks are counted apart, so a pick is never called "a player" in the basis.
  const pickFlags = [...input.giveLines, ...input.getLines].map((l) => l.pricedSource === 'pick')
  const marketAdjusted = [...giveValued, ...getValued].map((v) => v.adjustments.some((a) => a.kind === 'tradeMarket'))
  const marketCount = marketAdjusted.filter((m, i) => m && !pickFlags[i]).length
  const pickCount = marketAdjusted.filter((m, i) => m && pickFlags[i]).length
  const marketWords = marketCount > 0
    ? ` · ${marketCount} player${marketCount === 1 ? '' : 's'} adjusted by the AllFantasy trade market (completed trades)`
    : ''
  const lineupCount = [...giveValued, ...getValued].filter((v) => v.adjustments.some((a) => a.kind === 'lineup')).length
  const lineupWords = lineupCount > 0
    ? ` · ${lineupCount} player${lineupCount === 1 ? '' : 's'} adjusted for this lineup (measured from completed trades)`
    : ''
  const noteWords = input.lineupNote ? `. ${input.lineupNote}` : ''
  const pickWords = pickCount > 0
    ? ` · ${pickCount} pick${pickCount === 1 ? '' : 's'} priced on the AllFantasy pick market (completed trades)`
    : ''
  const extra = `${marketWords}${pickWords}${lineupWords}`

  return {
    giveLines: withLeagueValue(input.giveLines, giveValued),
    getLines: withLeagueValue(input.getLines, getValued),
    totals: leagueTradeTotals(giveValued, getValued),
    valueBasis: {
      graded: league ? 'league' : 'market',
      label: league ? `${chartWords}${extra}${noteWords}` : `${chartWords}${extra} — no league selected, so no league rules apply${noteWords}`,
      // Present only when it happened, so a grade the market did not touch keeps its exact old shape.
      ...(marketCount + pickCount > 0 ? { tradeMarketAdjusted: true } : {}),
      ...(lineupCount > 0 ? { lineupAdjusted: true } : {}),
      scoringAdjusted: kinds.has('scoring'),
      needAdjusted: kinds.has('need'),
      needGap: input.needFactors?.gap ?? null,
    },
  }
}
