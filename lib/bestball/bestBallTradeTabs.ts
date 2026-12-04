/**
 * The league page's trade tabs in a league that cannot trade (2026-12-03, best ball audit item A).
 *
 * A native Classic Best Ball league never trades: the trade engine refuses every one (owner's decision
 * 2026-11-07, lib/league-trade-engine/tradeSettingsResolver.ts), and the best ball read model says so
 * (`transactions.trades === false`, ./bestBallLeagueState.ts). The league page still showed "Trades" and
 * "Trade ideas", which open onto a screen where nothing can be done.
 *
 * The question is asked of the read model, not of `bestBallMode`, so it follows the rule wherever the rule
 * lives: an imported best ball league (null — its platform decides), Guilly + Best Ball (null — the
 * Guilly trade rule decides) and any league whose lineups set themselves but which trades keep their tabs.
 * Pure and client-safe.
 */

import { resolveBestBallLeagueState } from './bestBallLeagueState'

type LeagueRow = Parameters<typeof resolveBestBallLeagueState>[0]

/** Tabs that only make sense in a league that trades. */
export const TRADE_TAB_IDS: readonly string[] = ['trades', 'trade_ideas']

/** True only when best ball rules forbid trades in this league. Unknown or not best ball = false. */
export function bestBallTradesClosed(league: LeagueRow): boolean {
  return resolveBestBallLeagueState(league).transactions.trades === false
}

/** The tabs without the trade tabs when best ball rules forbid trades; otherwise the same array. */
export function withoutClosedTradeTabs<T extends { id: string }>(tabs: T[], tradesClosed: boolean): T[] {
  return tradesClosed ? tabs.filter((tab) => !TRADE_TAB_IDS.includes(tab.id)) : tabs
}
