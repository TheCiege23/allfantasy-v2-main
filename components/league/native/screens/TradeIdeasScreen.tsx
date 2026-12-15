'use client'

import { useState } from 'react'
import { ProposeTradeModal } from '@/app/league/[leagueId]/tabs/ProposeTradeModal'
import { PirateTradeBlock } from '@/components/pirate/PirateTradeBlock'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { isPirateLeague } from '@/lib/pirate/rules'
import type { LeagueTeamSlot, UserLeague } from '@/app/dashboard/types'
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
type Props = { league: UserLeague; teams?: LeagueTeamSlot[]; onOpenTab: (tabId: string) => void }

export function TradeIdeasScreen({ league, teams, onOpenTab }: Props) {
  const predraft = noScheduleYet(league)
  if (!predraft && isNativePlatform(league.platform) && isPirateLeague(league)) {
    return <PirateIdeas key={league.id} league={league} teams={teams} onOpenTab={onOpenTab} />
  }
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

// The general finder is Sleeper-only. Hosted leagues can use actual listings.
function PirateIdeas({ league, teams = [], onOpenTab }: Props) {
  const [target, setTarget] = useState<{ playerId: string; rosterId: string | null } | null>(null)
  return (
    <div className="nls" data-testid="trade-ideas-screen">
      <ScreenHead eyebrow="Trades" title="Trade ideas">
        <button className="nls-btn" type="button" onClick={() => onOpenTab('trades')}>Trade center</button>
      </ScreenHead>
      <p className="nls-muted" data-testid="trade-ideas-what">
        See players other managers listed. Requests for positions on your roster appear first.
        The trade builder checks which players you can offer this week.
      </p>
      <PirateTradeBlock ideas leagueId={league.id} sport={league.sport}
        onPropose={(playerId, rosterId) => setTarget({ playerId, rosterId })} />
      {target && <ProposeTradeModal open leagueId={league.id} teams={teams} platform={league.platform}
        sport={league.sport} leagueSettings={league.settings} initialGetPlayerId={target.playerId}
        initialPartnerRosterId={target.rosterId} onClose={() => setTarget(null)}
        onSubmitted={() => { setTarget(null); onOpenTab('trades') }} />}
    </div>
  )
}
