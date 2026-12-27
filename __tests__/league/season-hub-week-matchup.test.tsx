// @vitest-environment jsdom
/**
 * The Season Hub's "Week matchup" card in a league played on another platform (2026-12-26).
 *
 * The card read `/api/redraft/matchup`, which looks only in `RedraftMatchup`. An imported season has no rows there: its
 * games are in `WeeklyMatchup`. So the card said "No matchup scheduled for this week" and 0.00 to 0.00, above a schedule
 * on the same page listing that week's real game.
 *
 * The schedule answer here is the real one: the platform's rows go through `resolveNflRedraftScheduleRuntime`, so a card
 * that reads something else than the schedule beside it fails.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ season: vi.fn(), weekly: vi.fn(), links: vi.fn(), week: vi.fn(), nothing: () => null }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: h.season, findUnique: h.season },
    weeklyMatchup: { findMany: h.weekly },
    roster: { findMany: h.links },
    leagueTeam: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: vi.fn() }))
vi.mock('@/lib/redraft/fantraxNativePresentation', () => ({ loadFantraxNativePresentation: vi.fn(async () => null) }))
vi.mock('@/lib/roster-runtime/resolveNflRedraftRosterRuntime', () => ({ resolveNflRedraftRosterRuntime: vi.fn(async () => null) }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: vi.fn() }))
vi.mock('@/lib/playoff-runtime', () => ({ generateNflRedraftPlayoffRuntimeBracket: vi.fn() }))
vi.mock('@/lib/season-week/effectiveRedraftWeek', () => ({ resolveEffectiveRedraftWeek: h.week }))
vi.mock('@/lib/hooks/useRedraftStream', () => ({ useRedraftStream: () => undefined }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/RosterManager', () => ({ RosterManager: ({ week }: { week: number }) => `Roster, week ${week}.` }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/StandingsView', () => ({ StandingsView: h.nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/TradeCenter', () => ({ TradeCenter: h.nothing }))
vi.mock('@/app/league/[leagueId]/tabs/redraft/WaiverCenter', () => ({ WaiverCenter: h.nothing }))
vi.mock('@/components/idp/IDPWaiverSection', () => ({ IDPWaiverSection: h.nothing }))
vi.mock('@/components/league/PlayoffSeriesStrip', () => ({ PlayoffSeriesStrip: h.nothing }))

import { RedraftTab } from '@/app/league/[leagueId]/tabs/RedraftTab'
import { resolveNflRedraftScheduleRuntime } from '@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime'
import { scheduleRefusalMessage } from '@/lib/schedule-runtime/ownWeekSchedule'

const TEAMS = ['Brain Trust', 'Night Shift', 'Last Lunch', 'Slow Walkers']
const roster = (n: number) => ({ id: `r${n}`, ownerId: `o-${n}`, ownerName: TEAMS[n], teamName: TEAMS[n], wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0 })
const rosters = [0, 1, 2, 3].map(roster)
const row = (week: number, rosterId: string, matchupId: number | null, pointsFor = 0) => ({ week, rosterId, matchupId, game: 1, pointsFor })
/** Platform team ids 1..4 are r0..r3. Week 2 is being played; week 15 is the platform's first playoff week. */
const platformRows = [
  row(1, '1', 1, 101.2), row(1, '2', 1, 88), row(1, '3', 2, 77), row(1, '4', 2, 90.4),
  row(2, '1', 1, 12.5), row(2, '3', 1, 48.25), row(2, '2', 2, 0), row(2, '4', 2, 0),
  row(3, '1', 1), row(3, '4', 1), row(3, '2', null), row(3, '3', null),
]
const links = [1, 2, 3, 4].map((n) => ({ redraftRosterId: `r${n - 1}`, playerData: { source_team_id: String(n) } }))
const rules = (format = 'redraft') => ({
  leagueId: 'lg', version: 'v1',
  general: { sport: 'NBA', format, variant: null, season: 2026, status: 'active' },
  playoffs: { teamCount: 2, startWeek: null, standingsTiebreakers: [] },
  schedule: { regularSeasonLength: null },
}) as never

let league: { platform: string; platformLeagueId: string | null; season?: number; settings?: unknown }
let format: string
/** What `RedraftMatchup` holds, as the matchup route returns it. */
let storedMatchups: unknown[]
let viewerRosterId: string | null
let scheduleOverride: (() => Response | Promise<Response>) | null
let asked: string[]
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const storedSeason = (over: Record<string, unknown> = {}) => ({
  id: 'season-1', leagueId: 'lg', sport: 'NBA', season: 2026, status: 'in_season', currentWeek: 1, totalWeeks: 14, playoffStartWeek: 15,
  medianGame: false, rosters, schedule: [], league: { medianGame: false, settings: null, ...league }, ...over,
})

async function answerSchedule() {
  if (scheduleOverride) return scheduleOverride()
  const out = await resolveNflRedraftScheduleRuntime({ seasonId: 'season-1', includeOwnWeekFormats: true }, { loadRules: async () => rules(format) })
  return out.ok ? json({ schedule: out.state }) : json({ error: scheduleRefusalMessage(out), code: out.reason }, 409)
}

beforeEach(() => {
  vi.clearAllMocks()
  league = { platform: 'sleeper', platformLeagueId: '998877' }
  format = 'redraft'
  storedMatchups = []
  viewerRosterId = 'r2'
  scheduleOverride = null
  asked = []
  h.season.mockImplementation(async () => storedSeason())
  h.weekly.mockResolvedValue(platformRows)
  h.links.mockResolvedValue(links)
  h.week.mockResolvedValue(2)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    if (url.startsWith('/api/redraft/schedule')) return answerSchedule()
    if (url.startsWith('/api/redraft/matchup')) return json({ matchups: storedMatchups })
    if (url.startsWith('/api/redraft/standings')) return json({ rosters })
    if (url.startsWith('/api/redraft/season')) {
      const viewer = new URL(url, 'http://x').searchParams.get('viewer') === '1' ? { viewerRosterId } : {}
      return json({ season: { id: 'season-1', leagueId: 'lg', season: 2026, sport: 'NBA', status: 'in_season', currentWeek: await h.week(), rosters, ...viewer } })
    }
    return json({}, 404)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const card = () => screen.getByTestId('redraft-week-matchup')
const text = () => card().textContent!.replace(/\s+/g, ' ')
const open = (platform: string | null = league.platform, calendarWeek: number | null = null) =>
  render(<RedraftTab leagueId="lg" platform={platform} calendarWeek={calendarWeek} />)
const settled = () => waitFor(() => expect(text()).not.toContain('Getting'), { timeout: 5000 })

describe('Season Hub week matchup, league played on another platform', () => {
  it('🛑 shows the platform’s own game for the signed-in manager’s team, the one the schedule lists', async () => {
    open()
    await waitFor(() => expect(text()).toContain('Last Lunch'))
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('r2')
    expect(text()).toContain('Week 2 - in progress')
    expect(text()).toMatch(/Last Lunch48\.25.*Sleeper scores.*Brain Trust12\.50/)
    expect(text()).not.toContain('No matchup scheduled')
    const listed = screen.getAllByTestId('redraft-schedule-matchup').map((el) => el.textContent)
    expect(listed.some((game) => game!.includes('Brain Trust') && game!.includes('Last Lunch'))).toBe(true)
  })

  it('🛑 a game nobody has scored in yet has no score, not 0.00', async () => {
    viewerRosterId = 'r1'
    open()
    await waitFor(() => expect(text()).toContain('Slow Walkers'))
    expect(text()).toContain('Week 2 - scheduled')
    expect(within(card()).getAllByText('—')).toHaveLength(2)
    expect(text()).not.toContain('0.00')
  })

  it('follows the team picked in the list', async () => {
    open()
    await waitFor(() => expect(text()).toContain('Last Lunch'))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'r3' } })
    await waitFor(() => expect(text()).toContain('Slow Walkers'))
    expect(text()).toContain('Night Shift')
  })

  it('🛑 a team with no game this week is told so, and never shown somebody else’s', async () => {
    h.week.mockResolvedValue(3)
    open()
    await waitFor(() => expect(text()).toContain('Last Lunch has no game in week 3.'))
    expect(text()).not.toContain('Brain Trust')
    expect(text()).not.toContain('0.00')
  })

  it('🛑 says the game is not here, and names the platform, when the games are not stored', async () => {
    h.weekly.mockResolvedValue([])
    open()
    await waitFor(() => expect(text()).toContain("We do not have this week's game. You can see it on Sleeper."))
    expect(text()).not.toMatch(/0\.00|No matchup scheduled|\bAI\b/)
  })

  // An ESPN import carries a playoff week of 14 that nobody chose, so passing it is not proof the playoffs began.
  it('🛑 past the last week we have, it says how far the games go and does not claim the playoffs began', async () => {
    h.week.mockResolvedValue(16)
    open()
    await waitFor(() => expect(text()).toContain("We only have games through week 14. You can see this week's game on Sleeper."))
    expect(text()).not.toMatch(/0\.00|playoffs have started/)
  })

  it('a format with no opponents says what it is, in the schedule’s words', async () => {
    format = 'guillotine'
    open()
    await waitFor(() => expect(text()).toContain('A Guillotine league has no weekly opponents.'))
    expect(text()).not.toContain('0.00')
  })

  it('🛑 shows no score while it waits, and none when the schedule cannot be read', async () => {
    let answer: (r: Response) => void = () => {}
    // Made before the page opens: the card says it is waiting a moment before it asks, and a reply sent in between was lost.
    const reply = new Promise<Response>((resolve) => { answer = resolve })
    scheduleOverride = () => reply
    open()
    await waitFor(() => expect(text()).toContain("Getting this week's game"))
    expect(text()).not.toContain('0.00')
    answer(json({ error: 'connection refused at 10.0.0.1' }, 500))
    await settled()
    expect(text()).toContain("We could not load this week's game.")
    expect(text()).not.toMatch(/10\.0\.0\.1|0\.00/)
  })

  /*
   * A Fantrax league counts its own periods. Measured on production 2026-12-27, in NBA week 10: a league that started late
   * was in its period 9, so the hub named next week's opponent under a header that said week 9.
   */
  describe('a Fantrax league that started after its sport did', () => {
    const DAY = 86_400_000
    /** Period 2 is being played today. */
    const scoringPeriods = Array.from({ length: 14 }, (_, i) => {
      const start = Date.now() + ((i - 1) * 7 - 3) * DAY
      return { number: i + 1, startDate: new Date(start).toISOString(), endDate: new Date(start + 7 * DAY - 1000).toISOString() }
    })
    beforeEach(() => {
      league = { platform: 'fantrax', platformLeagueId: 'fx1', season: 2026, settings: { fantrax_settings: { scoringPeriods } } }
      h.week.mockResolvedValue(3) // the sport's week
    })

    it('🛑 shows the game of its own week, not next week’s', async () => {
      open('fantrax', 2)
      await waitFor(() => expect(text()).toContain('Week 2 - in progress'))
      expect(text()).toMatch(/Last Lunch48\.25.*Fantrax scores.*Brain Trust12\.50/)
      expect(document.body.textContent).toContain('Roster, week 2.')
      expect(document.body.textContent).not.toContain('Roster, week 3.')
    })

    it('🛑 says its own week when we have none of its games', async () => {
      h.weekly.mockResolvedValue([])
      open('fantrax', 2)
      await waitFor(() => expect(text()).toContain('You can see it on Fantrax.'))
      expect(text()).toContain('Week 2')
      expect(text()).not.toContain('Week 3')
    })

    it('[control] with no dates stored it is on the sport’s week, as before', async () => {
      league.settings = null
      open('fantrax')
      await waitFor(() => expect(text()).toContain('Last Lunch has no game in week 3.'))
      expect(document.body.textContent).toContain('Roster, week 3.')
    })
  })

  it('[control] an imported league with games stored here keeps showing those', async () => {
    storedMatchups = [{ id: 'm1', week: 2, status: 'live', homeRosterId: 'r2', awayRosterId: 'r3', homeRoster: roster(2), awayRoster: roster(3), homeScore: 30, awayScore: 20 }]
    open()
    await waitFor(() => expect(text()).toMatch(/Last Lunch30\.00.*cached scoring.*Slow Walkers20\.00/))
  })
})

/*
 * The hub drew ten boxes of our own bookkeeping for every manager: "Basic Runtime Facts", "Evidence Count", "Freshness",
 * "Eligible Surfaces". None held anything a manager could use.
 */
describe('Season Hub shows no internal panels', () => {
  it.each([['sleeper'], ['allfantasy']])('🛑 %s', async (platform) => {
    league = { platform, platformLeagueId: platform === 'sleeper' ? '998877' : null }
    open()
    await waitFor(() => expect(screen.getByTestId('redraft-schedule-view')).toBeTruthy())
    expect(asked.filter((u) => u.includes('premium-services'))).toEqual([])
    expect(screen.queryAllByTestId(/^premium-service/)).toHaveLength(0)
    expect(document.body.textContent).not.toMatch(/Basic Runtime Facts|Evidence Count|Freshness|Eligible Surfaces|service packet/i)
  })
})

describe('Season Hub week matchup, league run on AllFantasy', () => {
  const game = { id: 'm1', week: 2, status: 'live', homeRosterId: 'r0', awayRosterId: 'r3', homeRoster: roster(0), awayRoster: roster(3), homeScore: 30, awayScore: 0 }

  const mine = { id: 'm2', week: 2, status: 'live', homeRosterId: 'r1', awayRosterId: 'r2', homeRoster: roster(1), awayRoster: roster(2), homeScore: 11, awayScore: 22 }

  it.each([['allfantasy'], [null]])('🛑 platform %s: opens on the signed-in manager’s own team, not the first in the list', async (platform) => {
    league = { platform: 'allfantasy', platformLeagueId: null }
    storedMatchups = [game, mine]
    open(platform)
    await waitFor(() => expect(text()).toMatch(/Week 2 - live.*Night Shift.*Last Lunch|Week 2 - live.*Last Lunch.*Night Shift/))
    expect(text()).toContain('Last Lunch22.00')
    expect(text()).toContain('Night Shift11.00')
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('r2')
    // The lineup, waivers and trades under the card are given the same team, never the first one's.
    const lineups = asked.filter((u) => u.startsWith('/api/redraft/roster'))
    expect(lineups.length).toBeGreaterThan(0)
    expect(lineups.every((u) => u.includes('rosterId=r2'))).toBe(true)
  })

  it('[control] a reader with no team here sees the first one, its own game and its own words', async () => {
    league = { platform: 'allfantasy', platformLeagueId: null }
    viewerRosterId = null
    storedMatchups = [game, mine]
    open()
    await waitFor(() => expect(text()).toMatch(/Week 2 - live.*Brain Trust30\.00.*cached scoring.*Slow Walkers0\.00/))
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('r0')
  })

  it('[control] a week with no game reads as it did', async () => {
    league = { platform: 'allfantasy', platformLeagueId: null }
    open()
    await waitFor(() => expect(screen.getByTestId('redraft-schedule-view')).toBeTruthy())
    expect(text()).toMatch(/No matchup scheduled for this week\..*Your roster0\.00.*Opponent0\.00/)
  })
})
