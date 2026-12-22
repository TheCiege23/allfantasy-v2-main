import 'server-only'

import type { TradeAssetInput } from '@/lib/trade-value-console/types'
import type { TradeGradeView } from './tradeGrade'
import { loadGuillotineContext, type GuillotineContextResult, type GuillotineLeague } from './guillotineContext'
import { gradeGuillotineDeal, isGuillotineTradeLeague } from './guillotineValue'
import { withBoardTeams } from './boardTeamNeed'
import { guillotineNeedBoard } from './needBoards'
import type { DealTeams } from './teamGrade'

/**
 * The guillotine half of the one grade (`createLeagueTradeGrader`): a guillotine league (NFL, NBA, NHL, MLB, NCAAB, soccer) is graded on
 * points over the free agent for the same lineup slot and FAAB's purchasing power (`./guillotineValue.ts`),
 * never on the market chart. Null for every other league.
 *
 * Every view it returns is final for that deal — a letter, or withheld with the reason. It never falls
 * through to the market chart, whose 2-QB board and linear FAAB are what Guap measured as wrong here.
 *
 * Not `survivor_guillotine`: that format allows no trades.
 */
type GuillotineGrader = {
  grade(give: readonly TradeAssetInput[], get: readonly TradeAssetInput[], teams?: DealTeams | null): Promise<TradeGradeView>
}

type GuillotineGraderDeps = { loadContext: typeof loadGuillotineContext }

export function createGuillotineGrader(
  args: {
    sport: string | null | undefined
    leagueType: string | null | undefined
    leagueVariant?: string | null
    league: GuillotineLeague
  },
  deps: GuillotineGraderDeps = { loadContext: loadGuillotineContext },
): GuillotineGrader | null {
  if (!isGuillotineTradeLeague(args)) return null
  let ctx: Promise<GuillotineContextResult> | null = null
  const ctxOnce = () =>
    (ctx ??= deps
      .loadContext({ ...args.league, sport: args.sport ?? null })
      .catch((): GuillotineContextResult => ({ ok: false, reason: 'This Guilly league’s values could not be loaded just now.' })))

  return {
    async grade(give, get, teams) {
      const loaded = await ctxOnce()
      if (!loaded.ok) return { graded: false, reason: loaded.reason, basis: null }
      const view = gradeGuillotineDeal({ give, get, ctx: loaded.ctx })
      return teams ? withBoardTeams(view, { give, get, teams, board: guillotineNeedBoard(loaded.ctx) }) : view
    },
  }
}
