/**
 * An EXISTING season-total Best Ball league switches to no playoffs when it renews: next season the points
 * leader over the whole season wins (owner, 2026-12-04, "Yes, at renewal" — decision 1 of the best ball
 * season-end audit). New leagues already default to it (season-total-no-playoffs-default.test.ts).
 *
 * The danger is a half switch. The settings say "no playoffs" while next season was built with playoff weeks,
 * so the no-playoff finish waits for weeks with no games. Or the season is right but a stale copy of the
 * settings is written back over the switch. So each renewal path is checked on what it leaves behind: the
 * settings, the league's playoff columns, and next season's weeks and schedule.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeMemoryDb } from '../helpers/memoryDb'

const h = vi.hoisted(() => ({ db: null as any, archive: vi.fn(), isGuillotine: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: (_t, prop) => h.db?.[prop as string] }) }))
vi.mock('@/lib/redraft/offseason/RedraftOffseasonService', () => ({ enterRedraftOffseason: h.archive }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ isGuillotineLeague: h.isGuillotine }))

import {
  fitUnplayedSeasonToWholeSeason,
  isSeasonTotalBestBallLeague,
  seasonTotalNoPlayoffsAtRenewal,
} from '@/lib/bestball/seasonTotalRenewal'
import { BEST_BALL_FULL_SEASON_WEEKS } from '@/lib/bestball/rules'
import { isBestBallNoPlayoffLeague, noPlayoffBestBallSeasonWeeks, noPlayoffChampionRule } from '@/lib/bestball/noPlayoffSeason'
import { readPlayoffStartWeekCopies } from '@/lib/playoff-settings/playoffStartWeekCopies'
import { ensureNextRedraftSeasonShell } from '@/lib/redraft/offseason/ensureNextRedraftSeasonShell'
import { renewNativeRedraft } from '@/lib/redraft/offseason/renewNativeRedraft'

type Obj = Record<string, any>

/** A season-total league as the old default saved it: 'advancement', 6 teams, a regular season with playoff weeks after it. */
const OLD_SEASON_TOTAL = { matchupFormat: 'cumulative', cumulativeScoring: true, contestStructure: 'season_long', playoffFormat: 'advancement', playoffTeams: 6, regularSeasonLength: 22 }

function bestBallSettings(bb: Obj, extra: Obj = {}): Obj {
  return {
    league_type: 'best_ball',
    best_ball_settings: bb,
    playoff_structure: { playoff_start_week: 23, playoff_team_count: 6 },
    playoffSettings: { playoffTeams: 6, playoff_team_count: 6, playoffStartWeek: 23, playoff_start_week: 23, seedingRule: 'standard' },
    playoff_team_count: 6,
    ...extra,
  }
}
const league = (sport: string, bb: Obj, extra: Obj = {}) => ({ sport, leagueType: 'best_ball', bestBallMode: true, settings: bestBallSettings(bb, extra) })

beforeEach(() => {
  vi.clearAllMocks()
  h.isGuillotine.mockResolvedValue(false)
  h.archive.mockResolvedValue({ ok: true })
})

describe('the switch itself', () => {
  it.each(['NBA', 'NHL', 'MLB', 'NCAAB', 'SOCCER', 'NFL'])('🛑 %s season total with playoffs → no playoffs, the whole season, the points leader wins', (sport) => {
    const out = seasonTotalNoPlayoffsAtRenewal(league(sport, OLD_SEASON_TOTAL))!
    expect(out.weeks).toBe(BEST_BALL_FULL_SEASON_WEEKS[sport as keyof typeof BEST_BALL_FULL_SEASON_WEEKS])
    expect(out.settings.best_ball_settings).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: out.weeks })
    const after = { leagueType: 'best_ball', settings: out.settings }
    expect(isBestBallNoPlayoffLeague(after)).toBe(true)
    expect(noPlayoffBestBallSeasonWeeks(after)).toBe(out.weeks)
    expect(noPlayoffChampionRule(out.settings)).toBe('points_leader')
  })

  it('every copy of the playoff week is cleared and no copy of the team count survives, as creation writes a no-playoff league', () => {
    const { settings } = seasonTotalNoPlayoffsAtRenewal(league('NBA', OLD_SEASON_TOTAL, { playoffStartWeek: 23 }))!
    for (const [key, value] of Object.entries(readPlayoffStartWeekCopies(settings))) {
      if (value !== undefined) expect(value, key).toBeNull()
    }
    expect(settings.playoff_team_count).toBe(0)
    expect(settings.playoffSettings).toMatchObject({ playoffTeams: 0, playoff_team_count: 0, seedingRule: 'points_only' })
  })

  it('everything else in the settings is kept', () => {
    const { settings } = seasonTotalNoPlayoffsAtRenewal(league('NBA', { ...OLD_SEASON_TOTAL, rosterSize: 14, scoringPeriod: 'daily' }, { dues_tracker: { enabled: true } }))!
    expect(settings.dues_tracker).toEqual({ enabled: true })
    expect(settings.best_ball_settings).toMatchObject({ rosterSize: 14, scoringPeriod: 'daily', matchupFormat: 'cumulative' })
  })

  it('switching twice is a no-op: a renewed league is already switched', () => {
    const once = seasonTotalNoPlayoffsAtRenewal(league('NBA', OLD_SEASON_TOTAL))!
    expect(seasonTotalNoPlayoffsAtRenewal({ sport: 'NBA', leagueType: 'best_ball', settings: once.settings })).toBeNull()
  })

  it('[control] a league already without playoffs keeps its own season length', () => {
    expect(seasonTotalNoPlayoffsAtRenewal(league('NBA', { ...OLD_SEASON_TOTAL, playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 20 }))).toBeNull()
  })

  it('[control] head-to-head keeps its playoffs', () => {
    const h2h = { matchupFormat: 'h2h', cumulativeScoring: false, playoffFormat: 'bracket', playoffTeams: 6, regularSeasonLength: 14 }
    expect(isSeasonTotalBestBallLeague(league('NFL', h2h))).toBe(false)
    expect(seasonTotalNoPlayoffsAtRenewal(league('NFL', h2h))).toBeNull()
  })

  it('[control] a tournament is untouched: its rounds are its post-season', () => {
    expect(seasonTotalNoPlayoffsAtRenewal(league('NFL', { ...OLD_SEASON_TOTAL, contestStructure: 'tournament' }))).toBeNull()
    expect(seasonTotalNoPlayoffsAtRenewal(league('NFL', { ...OLD_SEASON_TOTAL, tournamentEnabled: true }))).toBeNull()
  })

  it('[control] a league that is not best ball is untouched', () => {
    expect(seasonTotalNoPlayoffsAtRenewal({ sport: 'NBA', leagueType: 'redraft', settings: { league_type: 'redraft', best_ball_settings: OLD_SEASON_TOTAL } })).toBeNull()
    expect(seasonTotalNoPlayoffsAtRenewal({ sport: 'NBA', leagueType: 'best_ball', settings: { league_type: 'best_ball' } })).toBeNull()
  })
})

/** A league between seasons: last season complete; `next` is next season if it is already built. */
function seed(opts: { bb: Obj; next?: Obj | null; matchups?: Obj[] }) {
  const teams = ['a', 'b', 'c', 'd']
  return {
    league: [{ id: 'L1', userId: 'commish', platform: 'allfantasy', sport: 'NBA', name: 'Hoops', season: 2026, leagueType: 'best_ball', bestBallMode: true,
      lifecycleState: 'completed', status: 'complete', settings: bestBallSettings(opts.bb), lifecycleMetadata: {}, waiverBudget: 100, playoffTeams: 6, playoffStartWeek: 23, survivorMode: false }],
    roster: teams.map((t) => ({ id: `R-${t}`, leagueId: 'L1', platformUserId: `u-${t}`, managerUserId: null, faabRemaining: 0, playerData: {} })),
    leagueTeam: teams.map((t) => ({ id: `T-${t}`, leagueId: 'L1', externalId: `R-${t}`, platformUserId: `u-${t}`, claimedByUserId: `u-${t}`, isCommissioner: t === 'a', isOrphan: false, ownerName: t, teamName: t })),
    redraftLeagueMember: [],
    redraftSeason: [
      { id: 'S2026', leagueId: 'L1', sport: 'NBA', season: 2026, status: 'complete', totalWeeks: 25, playoffStartWeek: 23, medianGame: false, currentWeek: 25, createdAt: 1 },
      ...(opts.next ? [opts.next] : []),
    ],
    redraftRoster: [
      ...teams.map((t) => ({ id: `RR26-${t}`, leagueId: 'L1', seasonId: 'S2026', ownerId: `u-${t}`, ownerName: t, teamName: t, avatarUrl: null })),
      ...(opts.next ? teams.map((t) => ({ id: `RR27-${t}`, leagueId: 'L1', seasonId: opts.next!.id, ownerId: `u-${t}`, ownerName: t, teamName: t, avatarUrl: null })) : []),
    ],
    redraftMatchup: opts.matchups ?? [],
    leagueSeason: [{ id: 'snap', leagueId: 'L1', season: 2026, status: 'complete' }],
    draftSession: [{ id: 'D2026', leagueId: 'L1', status: 'completed', draftType: 'snake', rounds: 13, timerSeconds: 90 }],
  }
}
const NEXT_SHELL = { id: 'S2027', leagueId: 'L1', sport: 'NBA', season: 2027, status: 'setup', totalWeeks: 25, playoffStartWeek: 23, medianGame: false, currentWeek: 0, createdAt: 2 }
/** The schedule a shell cloned from last season carries: regular season only, weeks 1–22. */
const shellSchedule = () => Array.from({ length: 22 }, (_, i) => [
  { id: `M${i}a`, seasonId: 'S2027', leagueId: 'L1', week: i + 1, type: 'regular', homeRosterId: 'RR27-a', awayRosterId: 'RR27-b', homeScore: 0, awayScore: 0, status: 'scheduled' },
  { id: `M${i}b`, seasonId: 'S2027', leagueId: 'L1', week: i + 1, type: 'regular', homeRosterId: 'RR27-c', awayRosterId: 'RR27-d', homeScore: 0, awayScore: 0, status: 'scheduled' },
]).flat()
const weeksOf = (rows: Obj[], seasonId: string) => [...new Set(rows.filter((r) => r.seasonId === seasonId).map((r) => r.week))].sort((a, b) => a - b)

describe('next season, already built when last season closed (a keeper or dynasty league)', () => {
  it('🛑 is stretched to the whole season, with no playoff weeks and a schedule through the last week', async () => {
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL, next: NEXT_SHELL, matchups: shellSchedule() }))
    expect(await fitUnplayedSeasonToWholeSeason(mem.db as any, 'L1', 25)).toBe(true)
    expect(mem.tables.redraftSeason.find((s) => s.id === 'S2027')).toMatchObject({ totalWeeks: 25, playoffStartWeek: 26 })
    expect(weeksOf(mem.tables.redraftMatchup, 'S2027')).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    // Every team plays every week, against a team of this season.
    for (const week of [1, 23, 25]) {
      const games = mem.tables.redraftMatchup.filter((m) => m.seasonId === 'S2027' && m.week === week)
      expect(games.flatMap((g) => [g.homeRosterId, g.awayRosterId]).sort()).toEqual(['RR27-a', 'RR27-b', 'RR27-c', 'RR27-d'])
    }
  })

  it('a season whose schedule is written by its draft (none yet) only gets its weeks', async () => {
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL, next: NEXT_SHELL }))
    expect(await fitUnplayedSeasonToWholeSeason(mem.db as any, 'L1', 25)).toBe(true)
    expect(mem.tables.redraftSeason.find((s) => s.id === 'S2027')).toMatchObject({ totalWeeks: 25, playoffStartWeek: 26 })
    expect(mem.tables.redraftMatchup).toHaveLength(0)
  })

  it('🛑 a season with a game already scored is never touched', async () => {
    const matchups = shellSchedule()
    matchups[0]!.homeScore = 101.5
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL, next: NEXT_SHELL, matchups }))
    expect(await fitUnplayedSeasonToWholeSeason(mem.db as any, 'L1', 25)).toBe(false)
    expect(mem.tables.redraftSeason.find((s) => s.id === 'S2027')).toMatchObject({ totalWeeks: 25, playoffStartWeek: 23 })
    expect(weeksOf(mem.tables.redraftMatchup, 'S2027')).toHaveLength(22)
  })

  it('[control] with no next season yet there is nothing to fit', async () => {
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL }))
    expect(await fitUnplayedSeasonToWholeSeason(mem.db as any, 'L1', 25)).toBe(false)
    expect(mem.tables.redraftSeason.find((s) => s.id === 'S2026')).toMatchObject({ totalWeeks: 25, playoffStartWeek: 23 })
  })
})

describe('next season, built at renewal (ensureNextRedraftSeasonShell)', () => {
  it('🛑 a league with no playoffs gets its whole season and a schedule through the last week, not last season\'s playoff weeks', async () => {
    const switched = seasonTotalNoPlayoffsAtRenewal(league('NBA', OLD_SEASON_TOTAL))!
    const s = seed({ bb: OLD_SEASON_TOTAL })
    s.league[0]!.settings = switched.settings
    const mem = makeMemoryDb(s)
    const next = await ensureNextRedraftSeasonShell('L1', 'S2026', mem.db as any)
    expect(mem.tables.redraftSeason.find((x) => x.id === next!.id)).toMatchObject({ totalWeeks: 25, playoffStartWeek: 26 })
    expect(weeksOf(mem.tables.redraftMatchup, next!.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
  })

  it('a no-playoff league plays the season length its commissioner saved', async () => {
    const s = seed({ bb: { ...OLD_SEASON_TOTAL, playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 20 } })
    const mem = makeMemoryDb(s)
    const next = await ensureNextRedraftSeasonShell('L1', 'S2026', mem.db as any)
    expect(mem.tables.redraftSeason.find((x) => x.id === next!.id)).toMatchObject({ totalWeeks: 20, playoffStartWeek: 21 })
    expect(weeksOf(mem.tables.redraftMatchup, next!.id).at(-1)).toBe(20)
  })

  it('[control] a league with playoffs still clones last season: regular season to week 22, playoffs from 23', async () => {
    const mem = makeMemoryDb(seed({ bb: { ...OLD_SEASON_TOTAL, matchupFormat: 'h2h', cumulativeScoring: false, playoffFormat: 'bracket' } }))
    const next = await ensureNextRedraftSeasonShell('L1', 'S2026', mem.db as any)
    expect(mem.tables.redraftSeason.find((x) => x.id === next!.id)).toMatchObject({ totalWeeks: 25, playoffStartWeek: 23 })
    expect(weeksOf(mem.tables.redraftMatchup, next!.id).at(-1)).toBe(22)
  })
})

describe('NBA renewal (renewNativeRedraft)', () => {
  const renew = () => renewNativeRedraft({ leagueId: 'L1', userId: 'commish', expectedSeason: 2026, draftOrder: 'random' })

  it('🛑 a season-total league renews with no playoffs: settings, league columns and next season agree', async () => {
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL })); h.db = mem.db
    // Last season ran 24 weeks: a clone would be one week short of NBA's whole season.
    mem.tables.redraftSeason[0]!.totalWeeks = 24
    await expect(renew()).resolves.toMatchObject({ ok: true, nextSeason: 2027 })
    const row = mem.tables.league[0]!
    expect(row).toMatchObject({ playoffTeams: 0, playoffStartWeek: null })
    expect(row.settings.best_ball_settings).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 25 })
    expect(isBestBallNoPlayoffLeague(row)).toBe(true)
    // The renewal's own settings write (the receipt) must not put the playoffs back.
    expect(row.settings.redraft_renewal).toMatchObject({ nextSeason: 2027 })
    expect(mem.tables.redraftSeason.find((s) => s.season === 2027)).toMatchObject({ totalWeeks: 25, playoffStartWeek: 26 })
  })

  it('[control] a head-to-head league keeps its playoffs and last season\'s weeks', async () => {
    const h2h = { matchupFormat: 'h2h', cumulativeScoring: false, playoffFormat: 'bracket', playoffTeams: 6, regularSeasonLength: 22 }
    const mem = makeMemoryDb(seed({ bb: h2h })); h.db = mem.db
    await renew()
    const row = mem.tables.league[0]!
    expect(row).toMatchObject({ playoffTeams: 6, playoffStartWeek: 23 })
    expect(row.settings.best_ball_settings).toEqual(h2h)
    expect(mem.tables.redraftSeason.find((s) => s.season === 2027)).toMatchObject({ totalWeeks: 25, playoffStartWeek: 23 })
  })

  // Finding 8: last season's record and points disagree. b went 2-11 with the second-most points.
  const standings = (mem: ReturnType<typeof makeMemoryDb>) => {
    const line: Obj = { a: [9, 4, 1500], b: [2, 11, 1550], c: [10, 3, 1600], d: [5, 8, 1000] }
    for (const r of mem.tables.redraftRoster!.filter((x) => x.seasonId === 'S2026')) {
      const [wins, losses, pointsFor] = line[r.ownerName]
      Object.assign(r, { wins, losses, ties: 0, pointsFor })
    }
  }
  const byStandings = () => renewNativeRedraft({ leagueId: 'L1', userId: 'commish', expectedSeason: 2026, draftOrder: 'standings' })

  it('"Last season’s standings" seats a season-total league fewest points first (finding 8)', async () => {
    const mem = makeMemoryDb(seed({ bb: OLD_SEASON_TOTAL })); h.db = mem.db; standings(mem)
    const out = (await byStandings()) as Obj
    expect(out.draft.slotOrder.map((s: Obj) => s.rosterId)).toEqual(['R-d', 'R-a', 'R-b', 'R-c'])
  })

  it('[control] the same standings in a head-to-head league: worst record first', async () => {
    const h2h = { matchupFormat: 'h2h', cumulativeScoring: false, playoffFormat: 'bracket', playoffTeams: 6, regularSeasonLength: 22 }
    const mem = makeMemoryDb(seed({ bb: h2h })); h.db = mem.db; standings(mem)
    const out = (await byStandings()) as Obj
    expect(out.draft.slotOrder.map((s: Obj) => s.rosterId)).toEqual(['R-b', 'R-d', 'R-a', 'R-c'])
  })
})
