/**
 * Two things the schedule answer got wrong for the Schedule tab (2026-12-25).
 *
 *   - A league with no playoffs still carried a playoff week (its last week + 1) and six "playoff" seeds, so the
 *     tab told a season-long points league "Playoffs prep starts week 18".
 *   - An imported season has no rows in `RedraftMatchup`: its games live in `WeeklyMatchup`, copied from the platform.
 *     With nothing stored, the state builder made up a round robin and the tab showed it as the league's schedule.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  season: vi.fn(),
  weekly: vi.fn(),
  links: vi.fn(),
  week: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: h.season, findUnique: h.season, update: vi.fn() },
    redraftMatchup: { createMany: vi.fn(), deleteMany: vi.fn() },
    weeklyMatchup: { findMany: h.weekly },
    roster: { findMany: h.links },
    leagueTeam: { findMany: vi.fn(async () => []) },
    draftSession: { findFirst: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: vi.fn() }))
vi.mock('@/lib/redraft/fantraxNativePresentation', () => ({ loadFantraxNativePresentation: vi.fn(async () => null) }))
vi.mock('@/lib/roster-runtime/resolveNflRedraftRosterRuntime', () => ({ resolveNflRedraftRosterRuntime: vi.fn(async () => null) }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: vi.fn() }))
vi.mock('@/lib/playoff-runtime', () => ({ generateNflRedraftPlayoffRuntimeBracket: vi.fn() }))
vi.mock('@/lib/season-week/effectiveRedraftWeek', () => ({ resolveEffectiveRedraftWeek: h.week }))

import { resolveNflRedraftScheduleRuntime } from '@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime'
import { scheduleRefusalMessage } from '@/lib/schedule-runtime/ownWeekSchedule'
import { loadFantraxNativePresentation } from '@/lib/redraft/fantraxNativePresentation'

const rules = (format = 'redraft', sport = 'NFL') =>
  ({
    leagueId: 'league-1',
    version: 'v1',
    general: { sport, format, variant: null, season: 2026, status: 'active' },
    playoffs: { teamCount: 2, startWeek: null, standingsTiebreakers: [] },
    schedule: { regularSeasonLength: null },
  }) as never

const TEAMS = ['Brain Trust', 'Night Shift', 'Last Lunch', 'Slow Walkers']
const roster = (n: number) => ({
  id: `r${n}`, ownerId: `o-${n}`, ownerName: TEAMS[n], teamName: TEAMS[n], wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
})
const game = (week: number, home: string, away: string) => ({
  id: `m-${week}-${home}`, week, type: 'regular', homeRosterId: home, awayRosterId: away, isMedianMatchup: false,
  status: 'scheduled', homeScore: 0, awayScore: 0, lineupSnapshots: null,
})
const season = (over: Record<string, unknown> = {}, league: Record<string, unknown> = {}) => ({
  id: 'season-1', leagueId: 'league-1', sport: 'NFL', season: 2026, status: 'active',
  currentWeek: 2, totalWeeks: 17, playoffStartWeek: 15, medianGame: false,
  rosters: [0, 1, 2, 3].map(roster),
  league: { medianGame: false, settings: null, platform: 'allfantasy', ...league },
  schedule: [game(1, 'r0', 'r1'), game(1, 'r2', 'r3'), game(2, 'r0', 'r2'), game(2, 'r1', 'r3')],
  ...over,
})

const read = (input: Record<string, unknown> = { includeOwnWeekFormats: true }, format?: string, sport?: string) =>
  resolveNflRedraftScheduleRuntime({ seasonId: 'season-1', ...input } as never, { loadRules: async () => rules(format, sport) })

beforeEach(() => {
  vi.clearAllMocks()
  h.season.mockResolvedValue(season())
  h.weekly.mockResolvedValue([])
  h.links.mockResolvedValue([])
  h.week.mockResolvedValue(2)
})

// Fantrax college football brings its own weeks through another reader, and falls back to the season's default 14.
describe('a Fantrax college football league', () => {
  const readCollege = async (platform: string, playoffs: Record<string, unknown>, playoffStartWeek: number | null) => {
    h.season.mockResolvedValue(season({ sport: 'NCAAF', playoffStartWeek: 14, totalWeeks: 13 }, { platform, settings: { fantrax_playoffs: playoffs } }))
    vi.mocked(loadFantraxNativePresentation).mockResolvedValueOnce({ matchups: season().schedule, currentWeek: 2, playoffStartWeek } as never)
    const out = await read(undefined, 'redraft', 'NCAAF')
    return out.ok ? out.state.playoffStartWeek : out.reason
  }

  it('🛑 names no playoff week when Fantrax says there are no playoffs', async () => {
    expect(await readCollege('fantrax', { used: false }, null)).toBeNull()
  })

  it('keeps the week Fantrax gives', async () => {
    expect(await readCollege('fantrax', { used: true, firstPlayoffPeriod: 11 }, 11)).toBe(11)
  })
})

describe('a league with no playoffs has no playoff week on its schedule', () => {
  const noPlayoffs = { totalWeeks: 17, playoffStartWeek: 18 }
  const bestBall = { best_ball_settings: { playoffFormat: 'none', matchupFormat: 'none' } }

  it.each([
    ['season-long best ball', 'best_ball', { bestBallMode: true, leagueType: 'best_ball', settings: bestBall }],
    ['roto', 'redraft', { settings: { scoring_mode: 'roto' } }],
  ])('%s', async (_name, format, league) => {
    h.season.mockResolvedValue(season(noPlayoffs, league))
    const out = await read(undefined, format)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.state.playoffStartWeek).toBeNull()
    expect(out.state.playoffQualificationSnapshot).toMatchObject({ playoffTeamCount: 0, playoffStartWeek: null, seeds: [], bubbleRosterIds: [] })
    // Only the playoff picture goes: every week is still a regular week, and the controls still apply.
    expect(out.state.regularSeasonWeeks).toBe(17)
    expect((out.state as { readOnly?: boolean }).readOnly).toBeUndefined()
  })

  it('[control] a league with playoffs keeps its week and its seeds', async () => {
    const out = await read()
    expect(out).toMatchObject({ ok: true, state: { playoffStartWeek: 15, regularSeasonWeeks: 14 } })
    if (out.ok) expect(out.state.playoffQualificationSnapshot.seeds).toHaveLength(2)
  })

  it('[control] a best ball league that has playoffs keeps them', async () => {
    h.season.mockResolvedValue(season({}, { bestBallMode: true, leagueType: 'best_ball', settings: { best_ball_settings: { playoffFormat: 'bracket', playoffTeams: 4 } } }))
    expect(await read(undefined, 'best_ball')).toMatchObject({ ok: true, state: { playoffStartWeek: 15 } })
  })
})

describe('an imported season shows the platform’s games, never a made-up schedule', () => {
  const sleeper = { platform: 'sleeper', platformLeagueId: '998877' }
  const imported = (over: Record<string, unknown> = {}, league: Record<string, unknown> = {}) =>
    season({ schedule: [], status: 'in_season', currentWeek: 1, totalWeeks: 14, ...over }, { ...sleeper, ...league })
  const row = (week: number, rosterId: string, matchupId: number | null, pointsFor = 0, g = 1) => ({ week, rosterId, matchupId, game: g, pointsFor })
  /** Platform team ids 1..4 are r0..r3. Week 15 is the platform's first playoff week. */
  const platformRows = [
    row(1, '1', 1, 101.2), row(1, '2', 1, 88), row(1, '3', 2, 77), row(1, '4', 2, 90.4),
    row(2, '1', 1, 12.5), row(2, '3', 1, 0), row(2, '2', 2, 0), row(2, '4', 2, 0),
    row(3, '1', 1), row(3, '4', 1), row(3, '2', 2), row(3, '3', 2),
    row(15, '1', 1), row(15, '2', 1),
  ]
  const links = [1, 2, 3, 4].map((n) => ({ redraftRosterId: `r${n - 1}`, playerData: { source_team_id: String(n) } }))

  beforeEach(() => {
    h.season.mockResolvedValue(imported())
    h.weekly.mockResolvedValue(platformRows)
    h.links.mockResolvedValue(links)
  })

  it('🛑 lists the platform’s own pairings, at the real week, with its scores', async () => {
    const out = await read()
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const pairs = (n: number) => out.state.weeks.find((w) => w.week === n)!.matchups.map((m) => [m.homeName, m.awayName, m.homeScore, m.awayScore, m.status])
    expect(pairs(1)).toEqual([['Brain Trust', 'Night Shift', 101.2, 88, 'final'], ['Last Lunch', 'Slow Walkers', 77, 90.4, 'final']])
    expect(pairs(2)).toEqual([['Brain Trust', 'Last Lunch', 12.5, 0, 'in progress'], ['Night Shift', 'Slow Walkers', null, null, 'scheduled']])
    expect(pairs(3)).toEqual([['Brain Trust', 'Slow Walkers', null, null, 'scheduled'], ['Night Shift', 'Last Lunch', null, null, 'scheduled']])
    // Weeks the platform has not given us stay empty instead of being filled in.
    expect(out.state.weeks.filter((w) => w.matchups.length > 0).map((w) => w.week)).toEqual([1, 2, 3])
    expect(out.state.currentWeek).toBe(2)
    expect(h.weekly.mock.calls[0]![0].where).toMatchObject({ leagueId: '998877', seasonYear: 2026 })
  })

  it('is read-only: the platform makes and moves these weeks', async () => {
    expect(await read()).toMatchObject({ ok: true, sourceReadOnly: true, state: { readOnly: true, playoffStartWeek: 15, validationIssues: [] } })
  })

  it('a finished season reads every week as final', async () => {
    h.season.mockResolvedValue(imported({ status: 'complete', currentWeek: 14 }))
    const out = await read()
    expect(out.ok && out.state.weeks.flatMap((w) => w.matchups.map((m) => m.status))).toEqual(Array(6).fill('final'))
  })

  it('a platform league with no playoffs keeps every week and names no playoff week', async () => {
    h.season.mockResolvedValue(imported({ playoffStartWeek: 0, totalWeeks: 1 }, { playoffStartWeek: 0 }))
    const out = await read()
    expect(out).toMatchObject({ ok: true, state: { playoffStartWeek: null, regularSeasonWeeks: 15 } })
  })

  /*
   * The `playoffStartWeek` column defaults to 14, and only Sleeper and Yahoo send a week to put in it. Every other
   * import read that 14 as its own, so a long NBA or NHL season stopped at week 13 (2026-12-27).
   */
  describe('the playoff week an imported league really has', () => {
    const upTo = (last: number) => Array.from({ length: last }, (_, i) => i + 1)
    const longSeason = upTo(22).flatMap((week) => [row(week, '1', 1), row(week, '2', 1), row(week, '3', 2), row(week, '4', 2)])
    const readLong = async (platform: string, settings: unknown, week = 14, sport = 'NBA') => {
      h.season.mockResolvedValue(imported({ sport, playoffStartWeek: week, totalWeeks: 13 }, { platform, settings, playoffStartWeek: week, playoffTeams: 4 }))
      h.weekly.mockResolvedValue(longSeason)
      const out = await read(undefined, undefined, sport)
      if (!out.ok) throw new Error(out.reason)
      const { playoffStartWeek, regularSeasonWeeks, weeks } = out.state
      return { playoffStartWeek, regularSeasonWeeks, shown: weeks.filter((w) => w.matchups.length > 0).map((w) => w.week) }
    }

    it.each([
      ['ESPN', 'espn', { regular_season_length: 19, playoff_team_count: 6 }, 20],
      ['Fantrax', 'fantrax', { fantrax_settings: { firstPlayoffPeriod: 17 } }, 17],
      ['MFL', 'mfl', { regular_season_length: 14 }, 15],
    ])('🛑 %s: shows every week up to the one the league set', async (_name, platform, settings, starts) => {
      expect(await readLong(platform, settings)).toEqual({ playoffStartWeek: starts, regularSeasonWeeks: starts - 1, shown: upTo(starts - 1) })
    })

    it.each([
      ['ESPN did not send its settings', 'espn', null],
      ['ESPN says the league has no playoffs', 'espn', { regular_season_length: 22, playoff_team_count: 0 }],
      ['Fleaflicker never says', 'fleaflicker', { fleaflicker: { leagueId: 1 } }],
    ])('🛑 %s: shows every week we have and names no playoff week', async (_name, platform, settings) => {
      expect(await readLong(platform, settings)).toEqual({ playoffStartWeek: null, regularSeasonWeeks: 22, shown: upTo(22) })
    })

    // Settings that would say 20 if they were read: these leagues keep the week they already have.
    const says20 = { regular_season_length: 19, playoff_team_count: 6 }
    it.each([
      ['Sleeper', 'sleeper', says20],
      ['Yahoo', 'yahoo', says20],
      ['an ESPN league made official on AllFantasy', 'espn', { ...says20, switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'u1' } } }],
    ])('[control] %s keeps its own playoff week', async (_name, platform, settings) => {
      expect(await readLong(platform, settings, 16)).toEqual({ playoffStartWeek: 16, regularSeasonWeeks: 15, shown: upTo(15) })
    })
  })

  it.each([
    ['the platform’s weeks are not here', () => h.weekly.mockResolvedValue([])],
    ['a team is not linked yet', () => h.links.mockResolvedValue(links.slice(1))],
    ['the league plays several games a week', () => h.weekly.mockResolvedValue([row(1, '1', 1, 1), row(1, '2', 1, 2), row(1, '1', 2, 1, 2), row(1, '3', 2, 2, 2)])],
    ['nobody has an opponent', () => h.weekly.mockResolvedValue([row(1, '1', null, 9), row(1, '2', null, 8)])],
    ['the rows cannot be read', () => h.weekly.mockRejectedValue(new Error('down'))],
  ])('🛑 says so when %s, and never invents one', async (_name, arrange) => {
    arrange()
    const out = await read()
    expect(out).toMatchObject({ ok: false, reason: 'schedule_on_platform', platform: 'sleeper' })
    if (out.ok) return
    const said = scheduleRefusalMessage(out)
    expect(said).toBe("We do not have this league's schedule. You can see it on Sleeper.")
    expect(said).not.toMatch(/refresh|try again|\bAI\b/i)
  })

  it('[control] an imported league with games stored here shows those', async () => {
    h.season.mockResolvedValue(imported({ schedule: [game(1, 'r0', 'r3'), game(1, 'r1', 'r2')] }))
    const out = await read()
    expect(out.ok && out.state.weeks[0]!.matchups.map((m) => m.awayName)).toEqual(['Slow Walkers', 'Last Lunch'])
    expect(h.weekly).not.toHaveBeenCalled()
  })

  it('[control] a league run here still gets its draft schedule before it is saved', async () => {
    h.season.mockResolvedValue(season({ schedule: [] }))
    const out = await read()
    expect(out.ok && out.state.weeks.every((w) => w.matchups.length === 2)).toBe(true)
    expect(h.weekly).not.toHaveBeenCalled()
  })

  it('[control] everything that is not the Schedule tab is answered as before', async () => {
    expect(await read({})).toMatchObject({ ok: true })
    expect(h.weekly).not.toHaveBeenCalled()
  })
})
