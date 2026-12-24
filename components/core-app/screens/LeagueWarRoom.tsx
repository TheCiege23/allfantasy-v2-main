'use client'

import type { ScoutProps } from './Scout'
import type { loadWarLeagueStrategy } from '@/lib/core-app/warRoomLeagueLoader'
import type { loadGameDayTriage } from '@/lib/core-app/gameDayTriageLoader'
import { Scout, GamePlan, WarTradeIdeas, WarStrategyBrief, WarCampaign, WarChest, WarPlayoffReady, WarRace } from './LazyScreens'

export type LeagueRoomData = {
  scout: ScoutProps['data']
  scoutEdge: ScoutProps['edge']
  scoutEdgeAccess: ScoutProps['edgeAccess']
  warTradesAccess: NonNullable<ScoutProps['edgeAccess']> | null
  warStrategy: Awaited<ReturnType<typeof loadWarLeagueStrategy>> | null
  leagueGamePlan: Awaited<ReturnType<typeof loadGameDayTriage>> | null
  eliminationStanding?: ScoutProps['eliminationStanding']
  nowIso: string
}

export function LeagueWarRoom({
  scout, scoutEdge, scoutEdgeAccess, warTradesAccess, warStrategy, leagueGamePlan, eliminationStanding, nowIso, native = false,
}: LeagueRoomData & { native?: boolean }) {
  const warTrades = warStrategy?.trades ?? null
  const id = encodeURIComponent(scout.league.id)
  const href = (tab: string) => native ? '/league/' + id + '?tab=' + tab : '/core/' + tab + '?league=' + id
  return (
    <Scout
      data={scout}
      native={native}
      gamePlanHref={'/core/war-room?view=plan&league=' + id}
      /* Matchup opens the last synced week by itself. When that is behind, the link names the week shown here. */
      matchupHref={scout.matchupWeek != null ? `/core/matchup?league=${id}&week=${scout.matchupWeek}` : href('matchup')}
      standingsHref={href('standings')}
      tradesHref={href('trades')}
      edge={scoutEdge}
      edgeAccess={scoutEdgeAccess}
      /* War Room phase 5: the road ahead — each game you have left priced both ways, and the tiebreak. Free. */
      road={warStrategy?.campaign ? <WarCampaign view={warStrategy.campaign} /> : null}
      /* War Room phase 6: the war chest — FAAB left against every team's. Free; nothing for a non-FAAB league. */
      chest={warStrategy?.warChest ? <WarChest view={warStrategy.warChest} /> : null}
      /* War Room phase 7: playoff readiness — byes, injuries, depth for the playoff weeks. Free; contenders and bubble teams. */
      ready={warStrategy?.playoffReady ? <WarPlayoffReady view={warStrategy.playoffReady} /> : null}
      /* War Room phase 8: the race — the teams around the cut, their odds and schedules left. Free. */
      race={warStrategy?.race ? <WarRace view={warStrategy.race} /> : null}
      /*
        War Room phase 2: trades that move your odds here. Drawn when there is something to say —
        the ideas, or the lock for a viewer whose plan does not include them.
      */
      tradeIdeas={
        warTrades || (warTradesAccess && !warTradesAccess.unlocked) ? (
          <WarTradeIdeas view={warTrades} access={warTradesAccess} />
        ) : null
      }
      /* War Room phase 3: how this league is won, and next season. Free; each half drawn when read. */
      brief={
        warStrategy && (warStrategy.format || warStrategy.nextSeason || warStrategy.card) ? (
          <WarStrategyBrief
            format={warStrategy.format}
            nextSeason={warStrategy.nextSeason}
            /*
              War Room phase 4: "Plan with Chimmy", prefilled with everything this view computed.
              `trades` is null for a viewer without trade_depth, so a paid idea never reaches their prompt.
            */
            plan={{
              leagueId: scout.league.id,
              input: {
                leagueName: scout.league.name,
                card: warStrategy.card,
                trades: warStrategy.trades?.trades ?? null,
                format: warStrategy.format,
                nextSeason: warStrategy.nextSeason,
                campaign: warStrategy.campaign,
                warChest: warStrategy.warChest,
                playoffReady: warStrategy.playoffReady,
                race: warStrategy.race,
              },
            }}
          />
        ) : null
      }
      eliminationStanding={eliminationStanding}
      leaguePlan={
        /* Best ball has no lineup to set; Scout's format note says so, and the plan would only repeat it. */
        leagueGamePlan?.available && !scout.format.bestBall ? (
          <GamePlan
            data={leagueGamePlan.data}
            nowIso={nowIso}
            teamHref={native ? href('team') : undefined}
            weekHref={`/core/week?league=${encodeURIComponent(scout.league.id)}`}
            waiversHref={href('waivers')}
            showHead={false}
            scope="league"
          />
        ) : scout.format.dynasty && !scout.format.bestBall && scout.you ? (
          <p role="status">{leagueGamePlan?.available === false ? leagueGamePlan.reason : 'Injury reports are unavailable right now. Check your team before kickoff.'}</p>
        ) : null
      }
    />
  )
}
