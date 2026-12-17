'use client'

import AfCoreShell from '@/components/core-app/AfCoreShell'
import Matchup from '@/components/core-app/screens/Matchup'
import LeagueSchedule from '@/components/core-app/screens/LeagueSchedule'
import { Scout } from '@/components/core-app/screens/Scout'
import { WarStrategyBrief } from '@/components/core-app/screens/WarStrategyBrief'
import type { LeagueHomeData } from '@/lib/core-app/leagueHome'
import type { LeagueScoreboard, ScoreboardTeam } from '@/lib/core-app/leagueScoreboard'
import type { ScoutData, ScoutStanding } from '@/lib/core-app/scout'
import type { WarFrontCard } from '@/lib/core-app/warRoomFront'
import type { NextSeasonView } from '@/lib/core-app/warRoomNextSeason'
import { buildWarPlan } from '@/lib/core-app/warPlanModel'
import type { PlayoffBoard } from '@/lib/core-app/playoffBoardModel'
import { sampleMatchup, samplePlayoffBoard, type SampleStage } from './samples'

/** Harness only (app/e2e is 404 in production). SAMPLE data throughout: see samples.ts. */
export type ReviewView = 'matchup' | 'schedule' | 'war-room'

function scheduleData(board: PlayoffBoard, stage: SampleStage): LeagueHomeData {
  const week = board.currentWeek ?? 15
  const teams = [...new Map([...board.championship.rounds, ...(board.consolation?.rounds ?? [])].flatMap((r) => [...r.games.flatMap((g) => [g.a.team, g.b.team]), ...r.byes]).filter((t) => t != null).map((t) => [t!.id, t!])).values()]
  const row = (t: (typeof teams)[number]): ScoreboardTeam => ({ rosterId: t.id, teamName: t.name, managerName: null, avatarUrl: null, points: null, projected: 100 + Number(t.id), projectedFrom: 9, starterCount: 9, isYou: t.isYou }) as ScoreboardTeam
  const games = [...board.championship.rounds[0]!.games, ...(board.consolation?.rounds[0]?.games ?? [])]
  const playing = new Set(games.flatMap((g) => [g.a.team?.id, g.b.team?.id]))
  const scoreboard = {
    seasonYear: 2026, week, allUnplayed: true, projectionBasis: null, unpricedReason: null,
    games: games.map((g, i) => ({ matchupId: i + 1, teams: [row(g.a.team!), row(g.b.team!)], winProbability: null, unplayed: true, margin: null })),
    unpaired: teams.filter((t) => !playing.has(t.id)).map(row),
  } as unknown as LeagueScoreboard
  return {
    league: { id: 'L-dynasty', variant: null, name: 'Sample Dynasty', platform: 'sleeper', format: 'dynasty', sport: 'NFL', season: 2026, currentWeek: week },
    calendar: [],
    timeline: {
      available: true,
      data: [
        { key: 'regular', label: 'Regular season', when: 'WK 1-14', state: stage === 'season' ? 'now' : 'past' },
        { key: 'playoffs', label: 'Playoffs', when: 'WK 15-16', state: stage === 'season' ? 'future' : 'now', detail: '6 teams' },
        { key: 'championship', label: 'Championship', when: 'WK 17', state: 'future' },
        { key: 'offseason-next', label: 'Offseason', when: null, state: 'future', detail: 'Rookie draft order, keepers and taxi decisions' },
      ],
    },
    matchup: { available: false, reason: 'sample' },
    weekPicker: { weeks: Array.from({ length: Math.max(14, week) }, (_, i) => i + 1), selected: week, current: week, isFuture: false },
    scoreboard: { available: true, data: scoreboard },
  } as unknown as LeagueHomeData
}

const standing = (seed: number): ScoutStanding => ({
  seed, record: { wins: 13 - seed, losses: 1 + seed, ties: 0 }, pointsFor: 1900 - seed * 31, pointsAgainst: 1700,
  form: seed < 6 ? ['W', 'W', 'L', 'W', 'W'] : ['L', 'L', 'W', 'L', 'L'], zone: seed <= 6 ? 'playoff' : 'out', gamesBack: seed <= 6 ? -1 : seed - 6, powerRank: seed,
}) as ScoutStanding

function warData(board: PlayoffBoard): { data: ScoutData; opponent: string | null } {
  const teams = [...new Map([...board.championship.rounds, ...(board.consolation?.rounds ?? [])].flatMap((r) => [...r.games.flatMap((g) => [g.a.team, g.b.team]), ...r.byes]).filter((t) => t != null).map((t) => [t!.id, t!])).values()].sort((a, b) => a.seed! - b.seed!)
  const you = teams.find((t) => t.isYou)!
  const game = [...board.championship.rounds[0]!.games, ...(board.consolation?.rounds[0]?.games ?? [])].find((g) => g.isYours)
  const opp = game ? (game.a.team?.isYou ? game.b.team : game.a.team) : null
  return {
    opponent: opp?.name ?? null,
    data: {
      league: { id: 'L-dynasty', name: 'Sample Dynasty', sport: 'NFL' },
      you: { managerId: you.id, teamName: you.name, standing: standing(you.seed!) },
      week: { seasonYear: 2026, week: board.currentWeek ?? 15 },
      opponent: opp ? { managerId: opp.id, teamName: opp.name, headToHead: { wins: 5, losses: 4, ties: 0 } } : null,
      managers: {
        available: true,
        data: teams.map((t) => ({ managerId: t.id, teamName: t.name, ownerName: `Owner ${t.id}`, avatarUrl: null, isYou: t.isYou, isNextOpponent: t.id === opp?.id, standing: standing(t.seed!), eliminated: null, picks: { count: 12, early: 4 } })),
      },
      basis: { available: true, data: { season: 2026, throughWeek: 14, seasonComplete: false, orderBasis: 'Order is winning percentage, then points for.' } },
      format: { kind: 'dynasty', elimination: false, bestBall: false, dynasty: true, picks: null },
    } as unknown as ScoutData,
  }
}

export default function DynastyReviewHarnessClient({ view, stage }: { view: ReviewView; stage: SampleStage }) {
  const board = samplePlayoffBoard(stage)
  const war = warData(board)
  const nextSeason = {
    kind: 'dynasty', window: 'rebuild', posture: stage === 'missed' ? 'sell_for_youth' : 'buy_win_now', contendScore: 41, avgStarterAge: 27.1, earlyPickCount: 2,
    facts: ['Average starter age 27.1 is the second-oldest in the league.'], missing: [],
  } as NextSeasonView
  const card = {
    leagueId: 'L-dynasty', leagueName: 'Sample Dynasty', posture: 'bubble', horizon: 'carries_over', format: 'dynasty',
    odds: { playoff: 54, bye: 8, title: 7 }, record: { wins: 6, losses: 5, ties: 0 }, seed: 6, teams: 12, weeksRemaining: 4,
    orders: [
      { kind: 'swing_game', week: 11, opponent: war.opponent, ifWin: 71, ifLose: 33, clinchOnWin: false, href: '#' },
      { kind: 'trade_deadline', week: 13, weeksLeft: 2, intent: 'buy', href: '#' },
    ],
    scoutHref: '#',
  } as WarFrontCard
  const plan = buildWarPlan({
    board, card, nextSeason, horizon: 'carries_over', week: board.currentWeek, opponent: war.opponent, tradeDeadlineWeek: 13,
    hrefs: { matchup: '/core/matchup', myTeam: '/core/my-team', trades: '/core/trades', standings: '/core/standings' },
  })
  return (
    <AfCoreShell
      active={view === 'schedule' ? 'home' : view}
      leagues={[]}
      selectedLeagueId={null}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
      comms={{ leagues: [], chimmyTokenCost: null, dockable: false, supportEmail: null }}
    >
      <div data-testid="dynasty-review-harness">
        {view === 'matchup' ? <Matchup data={sampleMatchup()} /> : null}
        {view === 'schedule' ? <LeagueSchedule data={scheduleData(board, stage)} gamesLeft={null} playoffs={board} /> : null}
        {view === 'war-room' ? (
          <Scout
            data={war.data}
            gamePlanHref="/core/war-room?view=plan"
            matchupHref="/core/matchup"
            standingsHref="/core/standings"
            tradesHref="/core/trades"
            plan={plan}
            playoffs={board}
            brief={<WarStrategyBrief format={null} nextSeason={nextSeason} />}
          />
        ) : null}
      </div>
    </AfCoreShell>
  )
}
