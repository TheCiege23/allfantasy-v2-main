/**
 * Resolves trade review / veto / delay from `League` row + `SettingsSnapshot` JSON.
 */

import { isPirateLeague, readPirateRules } from '@/lib/pirate/rules'
import type { League } from '@prisma/client'
import { parseSettingsSnapshot } from '@/lib/league-contract/types'
import type { TradeReviewType } from '@/lib/league-trade-engine/types'
import { deadlinePassed, readDeadlineAt } from '@/lib/trade-deadline/tradeDeadlineTime'
import { tradeReviewMode as chosenTradeReviewMode } from '@/lib/league-rules-explainer/snapshot'
import { readVetoRule, type VetoRule } from './vetoRule'

export type ResolvedLeagueTradeSettings = {
  tradeReviewMode: TradeReviewType
  tradeDeadlineWeek: number | null
  tradeReviewHours: number
  /** The league's veto rule (./vetoRule.ts): a vote count by default, or a percent of the teams. */
  vetoRule: VetoRule
  /** The percent, when the rule is a percent; null for a vote count. Stored on each new trade. */
  vetoThresholdPercent: number | null
  processingDelayHours: number
  tradesAllowed: boolean
  faabTradingAllowed: boolean
  draftPickTradingAllowed: boolean
  devyTradingAllowed: boolean
  c2cTradingAllowed: boolean
}

function num(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** Whether draft picks may be traded. One definition: the validator and the pick picker both read it. */
export function isDraftPickTradingAllowed(league: { draftPickTrading?: boolean | null; leagueType?: string | null; leagueVariant?: string | null }): boolean {
  return !isPirateLeague(league) && league.draftPickTrading !== false
}

export type LeagueTradeRuleSettings = Pick<League, 'settings' | 'platform' | 'tradeDeadlineWeek' | 'tradeReviewHours' |
  'bestBallMode' | 'lockAllMoves' | 'guillotineMode' | 'leagueVariant' | 'draftPickTrading' | 'leagueType'>

export function resolveLeagueTradeSettings(league: LeagueTradeRuleSettings): ResolvedLeagueTradeSettings {
  const snap = parseSettingsSnapshot(league.settings ?? null)
  const comm = (snap?.commissionerSettings ?? {}) as Record<string, unknown>
  const cr = (snap?.conceptRules ?? {}) as { extensions?: Record<string, unknown> }
  const ext = cr.extensions ?? {}

  /*
   * 🛑 THE TRADE REVIEW CHOSEN AT CREATION WAS IGNORED HERE. League creation stores the commissioner's
   * choice as `settings.trade_review_mode` (the key the rules popup reads), while
   * `commissionerSettings.tradeReviewMode` keeps the format's default — so a league created as
   * "League vote" or "Instant" got commissioner review on the main trades screen, whatever the popup
   * said. The chosen key wins now (owner's decision, 2026-10-29); every save since #2907 writes both
   * keys the same, so for those leagues nothing moves.
   */
  const rawMode = String(
    chosenTradeReviewMode((league.settings ?? {}) as Record<string, unknown>) ??
      comm.tradeReviewMode ??
      (league as { tradeReviewMode?: string }).tradeReviewMode ??
      'commissioner',
  ).toLowerCase()

  let tradeReviewMode: TradeReviewType = 'commissioner'
  if (rawMode === 'none' || rawMode === 'instant') tradeReviewMode = 'instant'
  else if (rawMode === 'league_vote') tradeReviewMode = 'league_vote'
  else if (rawMode === 'commissioner') tradeReviewMode = 'commissioner'

  const tradeDeadlineWeek =
    typeof comm.tradeDeadlineWeek === 'number'
      ? comm.tradeDeadlineWeek
      : league.tradeDeadlineWeek ?? null

  const tradeReviewHours = num(comm.tradeReviewHours ?? league.tradeReviewHours, 48)

  const vetoRule = readVetoRule(league.settings, ext.vetoThresholdPercent)
  const vetoThresholdPercent = vetoRule.mode === 'percent' ? vetoRule.value : null

  const processingDelayHours = Math.max(
    0,
    num(comm.tradeProcessingDelayHours ?? ext.tradeProcessingDelayHours, 0),
  )

  /*
   * ⚠ "BEST BALL = NO TRADES" IS ALLFANTASY'S NATIVE DEFAULT, NOT A FACT ABOUT BEST BALL. Sleeper
   * best-ball leagues trade. Since 2026-09-27 imports carry the provider's best-ball flag onto
   * `bestBallMode` (ImportedLeagueCommitService.buildTier0LeagueColumnPatch), so this rule applies
   * only to a league AllFantasy runs itself; an imported league's trades are the platform's call.
   */
  const platform = String((league as { platform?: string | null }).platform ?? '').trim().toLowerCase()
  const nativeBestBall = Boolean(league.bestBallMode) && (platform === '' || platform === 'manual' || platform === 'allfantasy')
  /*
   * 🛑 A NATIVE CLASSIC BEST BALL LEAGUE NEVER TRADES, WHATEVER `bbTradesEnabled` SAYS (owner's decision,
   * 2026-11-07). Best ball scoring does not split a traded player's week (audit 2026-11-06, "Ownership
   * history"). Deliberately NOT read from any switch, so no saved value can reopen it; the best ball read
   * model says the same (lib/bestball/bestBallLeagueState.ts: `transactions.trades` is false for
   * Classic), and every surface that used to offer a trade switch — /api/bestball/settings, the
   * commissioner panel, creation — now refuses or omits it. A league that
   * saved `bbTradesEnabled: true` earlier is still refused here. Guilly + Best Ball is not `bestBallMode`
   * and keeps the guillotine rule below.
   */
  const pirate = isPirateLeague(league)
  let tradesAllowed = !league.lockAllMoves && (pirate ? readPirateRules(league.settings).tradePolicy !== 'disabled' : !nativeBestBall)
  if (league.guillotineMode) {
    // The commissioner's switch, and the "closed once N teams are left" mark (lib/guillotine/guillotineTrades.ts).
    const g = ((snap ?? {}) as Record<string, unknown>).guillotineSettings as { tradesAllowed?: boolean; tradesClosed?: boolean } | undefined
    tradesAllowed = tradesAllowed && Boolean(g?.tradesAllowed ?? false) && g?.tradesClosed !== true
  }
  if (league.leagueVariant === 'survivor_guillotine') {
    const raw = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
      ? league.settings as Record<string, unknown> : {}
    const survivorGuillotine = raw.survivorGuillotine as { tradesEnabled?: boolean } | undefined
    tradesAllowed = tradesAllowed && survivorGuillotine?.tradesEnabled === true
  }
  /*
   * 🛑 THIS DEFAULTED TO THE DRAFT-PICK SETTING, WHICH DEFAULTS TO FALSE.
   *
   *   Boolean(ext.faabTradable ?? league.draftPickTrading !== false)
   *
   * `League.draftPickTrading` is `Boolean @default(false)` in the schema, so for every league that
   * never turned draft-pick trading ON — the default — this resolved FALSE and the validator refused
   * every FAAB asset with `FAAB_TRADE_BLOCKED`. Two unrelated settings wired to one switch, and the
   * one doing the wiring is off unless a commissioner goes looking for it.
   *
   * ⚠ IT WAS INVISIBLE TO THE TEST SUITE BY CONSTRUCTION. `buildEngineTestLeague` sets
   * `draftPickTrading: true`, so every existing suite that touches trade settings runs in the one
   * configuration where the defect cannot appear.
   *
   * `?? true` matches `devyTrading` and `c2cTrading` immediately below: tradable unless the league
   * says otherwise. The explicit `faabTradable: false` escape hatch is unchanged, and the sender's
   * `faabRemaining` sufficiency check in `validateTradeAssets` still bounds the amount — this
   * governs WHETHER FAAB may be traded, never HOW MUCH.
   */
  const faabTradingAllowed = Boolean((ext as { faabTradable?: boolean }).faabTradable ?? true)

  const draftPickTradingAllowed = isDraftPickTradingAllowed(league)

  const leagueType = String(league.leagueType ?? '').toLowerCase()
  const devyTradingAllowed = leagueType.includes('devy') || Boolean(ext.devyTrading ?? true)
  const c2cTradingAllowed = leagueType.includes('c2c') || Boolean(ext.c2cTrading ?? true)

  return {
    tradeReviewMode,
    tradeDeadlineWeek,
    tradeReviewHours,
    vetoRule,
    vetoThresholdPercent,
    processingDelayHours,
    tradesAllowed,
    faabTradingAllowed,
    draftPickTradingAllowed,
    devyTradingAllowed,
    c2cTradingAllowed,
  }
}

/**
 * `currentWeek` is the server's in-season week (`serverWeekForTradeDeadline`), null when no deadline
 * applies. In season, the commissioner's close time (`settings.trade_deadline_at`) closes trades too,
 * whichever comes first.
 */
export function isPastTradeDeadline(league: League, currentWeek: number | null, now: Date = new Date()): boolean {
  if (currentWeek == null) return false
  const s = resolveLeagueTradeSettings(league)
  return deadlinePassed({ inSeason: true, currentWeek, deadlineWeek: s.tradeDeadlineWeek, deadlineAt: readDeadlineAt(league.settings), now }).passed
}
