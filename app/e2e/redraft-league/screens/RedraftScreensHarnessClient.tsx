'use client'

import { buildWeeklyStoryline } from '@/lib/redraft/weeklyStorylineBuild'
import { useEffect, useState, type ReactNode } from 'react'
import type { LeagueTeam } from '@prisma/client'
import type { LeagueTeamSlot, UserLeague } from '@/app/dashboard/types'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { NativeLineupScreen } from '@/components/league/native/screens/NativeLineupScreen'
import { NativeMatchupScreen } from '@/components/league/native/screens/NativeMatchupScreen'
import { NativeWaiversScreen } from '@/components/league/native/screens/NativeWaiversScreen'
import { NativeTradesScreen } from '@/components/league/native/screens/NativeTradesScreen'
import { NativeLeaguePageScreen } from '@/components/league/native/screens/NativeLeaguePageScreen'
import { PlayersTab } from '@/app/league/[leagueId]/tabs/PlayersTab'
// LeagueShell loads /core's palette itself (the workspace does not), so the harness must too.
import '@/components/core-app/af-core.css'
import { guillotineSummaryResponse,
  MANAGERS,
  SPORTS,
  forecastResponse,
  matchupResponse,
  futurePicksResponse,
  playoffRuntimeResponse,
  rosterResponse,
  scoreboardResponse,
  seedsResponse,
  sideContestsResponse,
  standingsResponse,
  weekCardsResponse,
  activityResponse,
  teamPlayers,
  tradesResponse,
  tradeRostersResponse,
  waiverClaimsResponse,
  waiverHistoryResponse,
  waiverPlayersResponse,
  waiverSettingsResponse,
  waiverStateResponse,
  managerContactsResponse,
  weekPlannerResponse,
  goalieStartsResponse,
  type HarnessSport,
  type HarnessStage,
} from './fixtures'
import { matchupCenterFromMatchupData } from '@/lib/matchup-center/importedMatchupCenter'
import { sampleMatchup } from '@/app/e2e/dynasty-review/samples'
import { harnessGameLog, harnessWindowRanks } from '@/app/e2e/_shared/gameLogFixture'

export type HarnessTab = 'roster' | 'matchups' | 'waivers' | 'trades' | 'standings' | 'players'

const TABS = [
  { id: 'native_home', label: 'League home' }, { id: 'roster', label: 'My Team' }, { id: 'matchups', label: 'Matchups' },
  { id: 'players', label: 'Players' }, { id: 'waivers', label: 'Waivers' }, { id: 'trades', label: 'Trades' },
  { id: 'standings', label: 'Standings' }, { id: 'league_chat', label: 'League Chat' }, { id: 'settings', label: '⚙ Settings' },
]

/**
 * Answers the screens' own fetches from the fixtures, so the real components run with no database and no
 * provider. Installed during the first render — before any child effect — and only on this harness page.
 * Anything not listed answers 404, which every optional card already treats as "nothing to show".
 */
function installFixtureFetch(sport: HarnessSport, stage: HarnessStage, leagueType: string) {
  const w = window as unknown as { __rdHarnessFetch?: boolean; __rdHarnessKey?: string; fetch: typeof fetch }
  w.__rdHarnessKey = `${sport}:${stage}:${leagueType}`
  // The workspace restores each league's last-open section from localStorage (NativeLeagueWorkspace), which
  // would replace the tab a capture asked for with whatever the previous frame left there. Forget it.
  try {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith('af:league-section:e2e-redraft-')) window.localStorage.removeItem(k)
  } catch {
    /* storage is optional */
  }
  if (w.__rdHarnessFetch) return
  w.__rdHarnessFetch = true
  const real = w.fetch.bind(window)
  const isFixtureApi = (url: URL) => url.origin === window.location.origin && url.pathname.startsWith('/api/')
  const NativeEventSource = window.EventSource
  if (NativeEventSource) {
    class FixtureEventSource extends EventTarget {
      static CONNECTING = NativeEventSource.CONNECTING
      static OPEN = NativeEventSource.OPEN
      static CLOSED = NativeEventSource.CLOSED
      readonly readyState = NativeEventSource.CLOSED
      readonly url: string = ''
      readonly withCredentials = false
      onerror = null
      onmessage = null
      onopen = null

      constructor(input: string | URL, options?: EventSourceInit) {
        super()
        const url = new URL(input, window.location.href)
        if (!isFixtureApi(url)) return new NativeEventSource(input, options) as unknown as FixtureEventSource
        this.url = url.href
      }

      close() {}
    }
    window.EventSource = FixtureEventSource as unknown as typeof NativeEventSource
  }
  const sendBeacon = window.navigator.sendBeacon?.bind(window.navigator)
  if (sendBeacon) {
    window.navigator.sendBeacon = (input, data) =>
      isFixtureApi(new URL(input, window.location.href)) || sendBeacon(input, data)
  }
  w.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const target = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href)
    if (!isFixtureApi(target)) return real(input, init)
    const url = target.pathname + target.search
    const [s, st, type] = String(w.__rdHarnessKey).split(':') as [HarnessSport, HarnessStage, string]
    const media = type === 'dynasty'
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    const method = String(init?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && !url.includes('rolling-insights/batch') && !url.includes('/trades/grade-preview')) return json({ error: 'Harness: writes are disabled.' }, 409)
    const path = url.split('?')[0]
    // The trade builder's grade preview is a read that happens to POST.
    if (path.endsWith('/trades/grade-preview')) return json({ grade: { graded: true, letter: 'B+', partnerLetter: 'B', label: 'Fair for both', giveValue: 1200, getValue: 1300 } })
    if (path.endsWith('/trades/rosters')) return json(tradeRostersResponse(s, media))
    if (path === '/api/league/roster') return json(rosterResponse(s, st, media))
    if (path.endsWith('/guillotine/summary')) return json(guillotineSummaryResponse())
    // ?review=1: the same sample week /e2e/dynasty-review draws, through the real imported-league mapper.
    if (path.endsWith('/matchup-center') && media && window.location.search.includes('review=1')) {
      const payload = matchupCenterFromMatchupData(sampleMatchup(), { leagueId: 'e2e', sport: 'NFL', season: 2026, conceptOverlay: null })
      return json({ payload: { ...payload, refreshIntervalMs: 0, insights: { matchupEdge: '', startSit: '', weather: '' } } })
    }
    if (path.endsWith('/matchup-center')) return json(matchupResponse(s, media))
    if (path.endsWith('/future-picks')) return json(futurePicksResponse())
    if (path.endsWith('/scoring/matchups')) return json(scoreboardResponse(s))
    if (path.endsWith('/scoring/standings')) return json(standingsResponse(s))
    if (path.endsWith('/side-contests')) return json(sideContestsResponse())
    if (path.endsWith('/week-cards')) return json(weekCardsResponse(s))
    // The League page's story section: a real build from SAMPLE results (lib/redraft/weeklyStoryline.ts).
    if (path.endsWith('/stories')) {
      const story = buildWeeklyStoryline({
        leagueName: 'Sunday Night Redraft',
        week: SPORTS[s].week - 1,
        games: [
          { home: MANAGERS[1], away: MANAGERS[2], homeScore: SPORTS[s].pts * 9.1, awayScore: SPORTS[s].pts * 7.4, homeWinsBefore: 1, awayWinsBefore: 4 },
          { home: MANAGERS[0], away: MANAGERS[3], homeScore: SPORTS[s].pts * 11.6, awayScore: SPORTS[s].pts * 6.2, homeWinsBefore: 4, awayWinsBefore: 2 },
        ],
        standings: [
          { team: MANAGERS[0], wins: 5, losses: 3, ties: 0, pointsFor: 1042.6, streak: 'W3' },
          { team: MANAGERS[3], wins: 3, losses: 5, ties: 0, pointsFor: 880.1, streak: 'L3' },
        ],
      })
      return json({
        weekly: story ? { week: SPORTS[s].week - 1, season: 2026, ...story, updatedAt: new Date().toISOString() } : null,
        draftRecap: { title: 'Sunday Night Redraft draft recap', summary: `Sunday Night Redraft completed a 15-round ${s} draft. Best value: a mid-round pick returned 12.0 value points vs ADP.`, updatedAt: new Date().toISOString() },
      })
    }
    if (path.endsWith('/chat/moves')) return json(activityResponse(s))
    if (path.endsWith('/season-forecast')) return json(forecastResponse())
    if (path.endsWith('/scoring/playoff-seeds')) return json(seedsResponse())
    if (path === '/api/redraft/playoff-runtime') return json(playoffRuntimeResponse(s, st))
    if (path.endsWith('/claims') && url.includes('type=history')) return json(waiverHistoryResponse(s))
    if (path.endsWith('/claims')) return json(waiverClaimsResponse(s))
    if (path.endsWith('/settings') && path.includes('/waiver-wire/')) return json(waiverSettingsResponse(s))
    if (path.endsWith('/players') && path.includes('/waiver-wire/')) return json(waiverPlayersResponse(s, media))
    if (path.endsWith('/state') && path.includes('/waiver-wire/')) return json(waiverStateResponse())
    if (path.endsWith('/watchlist')) return json({ playerIds: [`${s.toLowerCase()}-fa-1`] })
    if (path === '/api/league/trades-panel') return json(tradesResponse(s, media))
    if (path === '/api/redraft/season') return json({ season: { id: 'harness-season' } })
    if (path === '/api/redraft/players') return json({ players: waiverPlayersResponse(s).players })
    if (path === '/api/sleeper/players') {
      const q = new URL(url, window.location.origin).searchParams.get('sport') === 'nba' ? 'NBA' : 'NFL'
      const map: Record<string, unknown> = {}
      for (const p of waiverPlayersResponse(q).players) map[p.id] = { id: p.id, name: p.name, position: p.position, team: p.team }
      return json(map)
    }
    if (path === '/api/players/rolling-insights/batch') return json({ bySleeperId: {} })
    // The 2026-11-27/28 additions: every one answered from the fixtures, so the screens draw them.
    if (path.endsWith('/manager-contacts')) return json(managerContactsResponse())
    if (path.endsWith('/week-planner')) return json(weekPlannerResponse(s, new URL(url, window.location.origin).searchParams.get('offset') === '1' ? 1 : 0))
    if (path === '/api/nhl/goalie-starts') return json(goalieStartsResponse())
    if (path === '/api/user/table-layout') return json({ error: 'Unauthorized' }, 401)
    if (path === '/api/players/window-ranks') return json(harnessWindowRanks(s, { kind: 'league', leagueName: 'Sunday Night Redraft' }))
    if (path === '/api/players/game-log') return json(harnessGameLog(s, undefined, 12, { kind: 'league', leagueName: 'Sunday Night Redraft' }))
    return json({ error: 'not in harness' }, 404)
  }
}

type Props = { tab: HarnessTab; sport: HarnessSport; stage: HarnessStage; leagueType: string; leagueVariant: string | null }

/** Harness only (app/e2e is 404 in production): the real workspace chrome around one real native screen. */
export default function RedraftScreensHarnessClient(props: Props) {
  // The capture script switches tab / sport / stage in place (window.__rdHarnessGo) rather than reloading
  // the page for every frame: a dev-mode reload costs far more than the render being photographed.
  const [view, setView] = useState({ tab: props.tab, sport: props.sport, stage: props.stage })
  const { sport, stage } = view
  const { leagueType, leagueVariant } = props
  useState(() => {
    if (typeof window !== 'undefined') installFixtureFetch(sport, stage, leagueType)
    return true
  })
  if (typeof window !== 'undefined') installFixtureFetch(sport, stage, leagueType)
  const [activeTab, setActiveTab] = useState<string>(props.tab)
  useEffect(() => {
    const w = window as unknown as { __rdHarnessGo?: (next: { tab: HarnessTab; sport: HarnessSport; stage?: HarnessStage }) => void }
    w.__rdHarnessGo = next => {
      installFixtureFetch(next.sport, next.stage ?? 'season', leagueType)
      setView({ tab: next.tab, sport: next.sport, stage: next.stage ?? 'season' })
      setActiveTab(next.tab)
    }
    return () => {
      delete w.__rdHarnessGo
    }
  }, [leagueType])
  const cfg = SPORTS[sport]
  const league: UserLeague = {
    id: `e2e-redraft-${sport.toLowerCase()}`,
    name: 'Sunday Night Redraft',
    platform: 'allfantasy',
    sport,
    format: 'redraft',
    scoring: 'Half PPR',
    teamCount: 12,
    season: 2026,
    lifecycleState: stage === 'playoffs' ? 'playoffs' : stage === 'predraft' ? 'setup' : 'in_season',
    currentWeek: stage === 'playoffs' ? cfg.playoffStart : cfg.week,
    leagueType,
    leagueVariant,
    tradeDeadlineWeek: cfg.deadline,
    playoffStartWeek: cfg.playoffStart,
    isCommissioner: true,
    settings: { playoff_team_count: 6, playoff_byes: 2, playoff_start_week: cfg.playoffStart, playoff_weeks: 3, playoff_reseed: false, playoff_lower_bracket: 'consolation', lineupLockMode: cfg.daily ? 'daily' : 'weekly' },
  } as UserLeague
  const userTeam = { id: 'team-0', leagueId: league.id, teamName: MANAGERS[0], wins: 5, losses: 3, ties: 0, pointsFor: 1042.6, currentRank: 3 } as unknown as LeagueTeam
  const teams = MANAGERS.map((teamName, i) => ({ id: `team-${i}`, rosterId: `r-${i}`, teamName, ownerName: teamName, players: teamPlayers(sport, i).starters.map(p => p.id) })) as unknown as LeagueTeamSlot[]
  const go = (id: string) => setActiveTab(id === 'roster' ? 'roster' : id)
  let body: ReactNode = <p data-testid="redraft-screens-harness-empty">Pick a tab.</p>
  if (activeTab === 'roster') body = <NativeLineupScreen league={league} userTeam={userTeam} onSelectTab={go} />
  else if (activeTab === 'matchups') body = <NativeMatchupScreen league={league} onSelectTab={go} />
  else if (activeTab === 'waivers') body = <NativeWaiversScreen league={league} />
  else if (activeTab === 'trades') body = <NativeTradesScreen league={league} teams={teams} />
  else if (activeTab === 'standings') body = <NativeLeaguePageScreen league={league} isCommissioner onSelectTab={go} />
  else if (activeTab === 'players') body = <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6"><PlayersTab league={league} onPlayerClick={() => {}} sport={sport} /></div>
  return (
    <NativeLeagueWorkspace
      native
      league={league}
      leagues={[league]}
      tabs={TABS}
      activeTab={activeTab}
      selectInitialTab={false}
      isCommissioner
      onSelectTab={setActiveTab}
      onOpenSettings={() => setActiveTab('settings')}
      seasonFacts={{ totalWeeks: cfg.totalWeeks, playoffStartWeek: cfg.playoffStart, draftComplete: true }}
      leftPanel={null}
      rightPanel={null}
    >
      <div key={`${activeTab}-${sport}-${stage}`} data-testid="redraft-screens-harness" data-harness-tab={activeTab} data-harness-sport={sport}>{body}</div>
    </NativeLeagueWorkspace>
  )
}
