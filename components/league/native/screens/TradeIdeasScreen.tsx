'use client'

import type { UserLeague } from '@/app/dashboard/types'
import { TradeFinder } from '@/components/decide/TradeFinder'
import { noScheduleYet } from '@/lib/league/scheduleState'
import { ScreenHead } from './NativeScreenParts'

/**
 * "Trade ideas" — the Trade tab's second page in a league hosted here (owner, 2026-11-28: "make decision os tab
 * more straight forward, simple and show what its for … rename it cause Decision OS is an OS system, not a
 * feature"). Decision OS is the engine underneath; what a manager gets here is one thing: trades the other team is
 * likely to accept, each with its reasons. The old page (`decide`, DecideHome) mixed league KPIs, pulse, matchup
 * and waiver panels into the Trade tab. It still opens by its id, and is still an imported league's overview.
 */
export function TradeIdeasScreen({ league, onOpenTab }: { league: UserLeague; onOpenTab: (tabId: string) => void }) {
  const predraft = noScheduleYet(league)
  return (
    <div className="nls" data-testid="trade-ideas-screen">
      <ScreenHead eyebrow="Trades" title="Trade ideas" />
      <p className="nls-muted" data-testid="trade-ideas-what">
        Trades the other manager is likely to say yes to, built from both rosters: a position you need, a player they
        can spare, and how close the two sides are in this league&apos;s trade values. Tap one to send it as an offer.
      </p>
      {predraft ? (
        <p className="nls-empty" data-testid="trade-ideas-predraft">
          Trade ideas start once teams are drafted. Before the draft you can trade this year&apos;s draft picks from Trades.
        </p>
      ) : (
        <TradeFinder leagueId={league.id} onOpenTab={onOpenTab} />
      )}
    </div>
  )
}
