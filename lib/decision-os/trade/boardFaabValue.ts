/**
 * FAAB on a points-over-replacement board: NBA, MLB, NHL, college basketball, soccer and college football,
 * in every league type those sports are graded in (owner, 2026-12-02: "fix the trade value with FAAB for the
 * other sports"). PURE.
 *
 * Before this, FAAB had a price only on the NFL chart and in a guillotine league; everywhere else one dollar
 * of FAAB withheld the whole deal ("FAAB has no price on the over-replacement scale").
 *
 * 🛑 NOT A SECOND IDEA. This IS the NFL rule (`lib/trade-value/faabValue.ts`, `leagueFaabValue`), called as
 * it stands, then moved onto this board's unit:
 *
 *   NFL      value = 1800 × (amount ÷ the FAAB the league still holds) × teams × (season left ÷ season)
 *            on a chart whose best player is 10,000, so a whole budget is 18% of the best player
 *   here     the same number × (the best player's full-season points over replacement ÷ 10,000)
 *
 * So a whole untouched budget is 18% of the best player on THIS league's board, a dollar is its share of the
 * dollars the league can still spend, and unspent FAAB loses value as the season runs out, exactly as in the
 * NFL. Because the players on a one-season board also shrink with the games left, FAAB and players shrink
 * together there; on a five-season board FAAB shrinks alone, which is right: it buys this season only.
 *
 * Balances not on file (most imported leagues): the NFL fallback, the amount's share of ONE budget
 * (`normalizedFaabValue`), scaled by the season left. No budget on file: the standard $100.
 *
 * Both are scaled by the league's waiver wire (`waiverWire`): a 32-team league that holds every NBA player worth
 * having has nobody left to spend it on.
 */
import { leagueFaabValue, normalizedFaabValue, waiverWireNote, type WaiverWire } from '@/lib/trade-value/faabValue'

/** The top of the NFL trade chart, which `FAAB_FULL_BUDGET_VALUE` (1800) is measured against. */
const NFL_CHART_TOP = 10000

/** What a league's FAAB looks like today, read by the loaders (`./leagueFaabBalances.ts`). */
export type LeagueFaab = {
  /** The league's full season budget; null when not on file. */
  budget: number | null
  /** Each team's remaining FAAB. Empty when the platform does not say. */
  balances: readonly number[]
  /** How good this league's free agents are, or null when that is not known. */
  wire?: WaiverWire | null
}

export function boardFaabValue(args: {
  amount: number
  faab?: LeagueFaab | null
  /** The best board player's FULL-season value over replacement, in the board's own unit. */
  topSeasonValue: number
  gamesRemaining: number
  fullSeasonGames: number
}): number {
  const top = Number.isFinite(args.topSeasonValue) ? Math.max(0, args.topSeasonValue) : 0
  if (!(args.amount > 0) || top === 0) return 0
  const full = args.fullSeasonGames > 0 ? args.fullSeasonGames : 1
  const left = Math.max(0, Math.min(full, args.gamesRemaining))
  const onNflScale =
    leagueFaabValue(args.amount, args.faab?.balances.length ? { balances: args.faab.balances, weeksLeft: left, seasonWeeks: full, wire: args.faab.wire } : null) ??
    normalizedFaabValue(args.amount, args.faab?.budget ?? null) * (left / full) * (args.faab?.wire?.strength ?? 1)
  return (onNflScale / NFL_CHART_TOP) * top
}

/** The sentence a grade's basis carries when the deal holds FAAB. */
export function boardFaabBasis(faab: LeagueFaab | null | undefined): string {
  return (faab?.balances.length
    ? ' FAAB is worth its share of the FAAB this league still holds, for the season left: a whole untouched budget is worth 18% of the best player on this board.'
    : ' FAAB is worth its share of one season budget, for the season left: a whole budget is worth 18% of the best player on this board.') + waiverWireNote(faab?.wire)
}

export const faabLineName = (amount: number) => `$${amount} FAAB`
