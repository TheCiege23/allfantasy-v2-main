/**
 * A league that drafts after the season starts has no week 1, and that is not lost data (2026-12-24).
 *
 * Production: Sleeper leagues drafted in October to December keep `start_week: 1`, and their early weeks
 * come back paired and scoreless. Every refresh failed them with "missing week 1" and stored no matchups.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SleeperLeague, SleeperMatchup, SleeperRoster } from '@/lib/sleeper-client'

const db = vi.hoisted(() => ({
  $transaction: vi.fn(), $executeRaw: vi.fn(),
  league: { findUnique: vi.fn() }, roster: { findMany: vi.fn() }, leagueTeam: { findMany: vi.fn() },
  matchupFact: { findFirst: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  leagueDynastySeason: { findUnique: vi.fn() },
}))
const sleeper = vi.hoisted(() => ({
  getLeagueRosters: vi.fn(), getPlayoffBracket: vi.fn(async () => []), getLosersBracket: vi.fn(async () => []), getLeagueMatchups: vi.fn(),
}))
const chain = vi.hoisted(() => ({ getSleeperHistoricalLeagueChain: vi.fn() }))
const persistSeason = vi.hoisted(() => ({ persistDynastySeason: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/sleeper-client', () => sleeper)
vi.mock('@/lib/league-import/sleeper/SleeperHistoricalLeagueChain', () => chain)
vi.mock('@/lib/dynasty-import/normalize-historical', () => persistSeason)

import { lateStartWeek } from '@/lib/league-import/sleeper/SleeperSeasonEvidence'
import { buildWeeklyArchive, isSourceGap, persistWeeklyArchive } from '@/lib/league-import/sleeper/SleeperWeeklyArchive'
import { syncSleeperHistoricalMatchupsAfterImport } from '@/lib/league-import/sleeper/SleeperHistoricalMatchupSyncService'

const league = (settings: Record<string, unknown> = {}) => ({ league_id: 's', sport: 'nfl', season: '2026', status: 'in_season',
  total_rosters: 2, settings: { start_week: 1, playoff_week_start: 0, last_scored_leg: 13, ...settings } }) as unknown as SleeperLeague
const row = (roster_id: number, points: number): SleeperMatchup => ({ roster_id, matchup_id: 1, points,
  players: points ? ['a' + roster_id] : [], starters: points ? ['a' + roster_id] : [], starters_points: [], players_points: {} })
/** Paired and scoreless until `from`, then 100.5 against 90 through week 13. Week 14 is under way. */
const weeks = (from: number, skip?: number) => Array.from({ length: 18 }, (_, i) => i + 1).map(week => ({ week,
  matchups: week >= from && week <= 14 && week !== skip ? [row(1, 100.5), row(2, 90)] : [row(1, 0), row(2, 0)] }))
const rosters = (played: number) => [[1, 100.5], [2, 90]].map(([roster_id, each]) => ({ roster_id, owner_id: 'u' + roster_id,
  settings: { fpts: Math.floor(each! * played), fpts_decimal: Math.round(((each! * played) % 1) * 100) } })) as unknown as SleeperRoster[]
const persist = (source: SleeperLeague, w: ReturnType<typeof weeks>, r: SleeperRoster[]) =>
  persistWeeklyArchive('L', source, w, 'NFL', { rosters: r, load: async () => null })

beforeEach(() => {
  vi.clearAllMocks()
  db.$transaction.mockResolvedValue([])
})

describe('a league that drafted late', () => {
  it('opens in the first week it played when the season totals account for every point', async () => {
    expect(buildWeeklyArchive(league(), weeks(11)).issues).toContain('missing week 1')
    expect(lateStartWeek(league(), rosters(3), weeks(11))).toBe(11)
    const stamp = await persist(league(), weeks(11), rosters(3))
    expect(stamp).toMatchObject({ issues: [], openedAt: 11, games: 8, snapshots: 8 })
  })

  it('still reports lost weeks: a season total the stored weeks do not account for', async () => {
    expect(lateStartWeek(league(), rosters(13), weeks(11))).toBeUndefined()
    const stamp = await persist(league(), weeks(11), rosters(13))
    expect(stamp.issues).toContain('missing week 1')
    expect(stamp).not.toHaveProperty('openedAt')
    // One team short is enough.
    expect(lateStartWeek(league(), [rosters(3)[0]!, rosters(4)[1]!], weeks(11))).toBeUndefined()
  })

  it('still reports a week missing after the league opened', async () => {
    const stamp = await persist(league(), weeks(10, 12), rosters(3))
    expect(stamp.issues).toEqual(['missing week 12'])
  })

  it('needs every team, its total, and an answer from Sleeper for each early week', () => {
    expect(lateStartWeek(league(), rosters(3).slice(1), weeks(11))).toBeUndefined()
    expect(lateStartWeek(league(), rosters(3).map(r => ({ ...r, settings: {} })) as never, weeks(11))).toBeUndefined()
    expect(lateStartWeek(league(), rosters(3), weeks(11).filter(w => w.week !== 4))).toBeUndefined()
    expect(lateStartWeek(league(), rosters(0), weeks(11))).toBeUndefined()
  })

  it('leaves a league that started on time alone', () => {
    expect(lateStartWeek(league(), rosters(13), weeks(1))).toBeUndefined()
    expect(lateStartWeek(league({ start_week: 11 }), rosters(3), weeks(11))).toBeUndefined()
  })

  it('compares the regular season only, which is all the season total covers', () => {
    expect(lateStartWeek(league({ playoff_week_start: 13 }), rosters(2), weeks(11))).toBe(11)
  })

  it('stores the weeks it played, and no 0-0 games from before its draft', async () => {
    const schedule = weeks(11)
    db.league.findUnique.mockResolvedValue({ id: 'L', platform: 'sleeper', platformLeagueId: 's', sport: 'NFL' })
    db.roster.findMany.mockResolvedValue([1, 2].map(n => ({ platformUserId: 'u' + n, playerData: { source_team_id: String(n), source_manager_id: 'u' + n } })))
    db.leagueTeam.findMany.mockResolvedValue([])
    db.leagueDynastySeason.findUnique.mockResolvedValue(null)
    chain.getSleeperHistoricalLeagueChain.mockResolvedValue([{ externalLeagueId: 's', season: 2026, league: league() }])
    sleeper.getLeagueRosters.mockResolvedValue(rosters(3))
    sleeper.getLeagueMatchups.mockImplementation(async (_id: string, week: number) => schedule[week - 1]!.matchups)

    const summary = await syncSleeperHistoricalMatchupsAfterImport({ leagueId: 'L', archiveWeekly: true, loadMoves: async () => null })

    expect(summary.error).toBeUndefined()
    expect(summary.seasonsProcessed).toBe(1)
    const facts = db.matchupFact.createMany.mock.calls[0]![0].data as Array<{ weekOrPeriod: number }>
    expect(Math.min(...facts.map(f => f.weekOrPeriod))).toBe(11)
  })
})

/**
 * What Sleeper itself does not have (2026-12-25). Production: about twenty leagues failed every refresh over
 * lineups or weeks Sleeper answers for with nothing, because the season was never saved with its gap named.
 */
describe('a season Sleeper has gaps in', () => {
  const sync = async (schedule: ReturnType<typeof weeks>) => {
    db.league.findUnique.mockResolvedValue({ id: 'L', platform: 'sleeper', platformLeagueId: 's', sport: 'NFL' })
    db.roster.findMany.mockResolvedValue([1, 2].map(n => ({ platformUserId: 'u' + n, playerData: { source_team_id: String(n), source_manager_id: 'u' + n } })))
    db.leagueTeam.findMany.mockResolvedValue([])
    db.leagueDynastySeason.findUnique.mockResolvedValue({ metadata: { kept: 'yes' } })
    chain.getSleeperHistoricalLeagueChain.mockResolvedValue([{ externalLeagueId: 's', season: 2026, league: league() }])
    sleeper.getLeagueRosters.mockResolvedValue(rosters(13))
    sleeper.getLeagueMatchups.mockImplementation(async (_id: string, week: number) => schedule[week - 1]!.matchups)
    return syncSleeperHistoricalMatchupsAfterImport({ leagueId: 'L', archiveWeekly: true, loadMoves: async () => null })
  }
  const savedStamp = () => (persistSeason.persistDynastySeason.mock.calls[0]?.[4] as { kept?: string; sleeperWeeksV1?: { complete: boolean; issues: string[] } })

  it('saves the season with its gap named when a team has scores and no lineup', async () => {
    const schedule = weeks(1)
    schedule[4]!.matchups[1] = { ...schedule[4]!.matchups[1]!, players: [], starters: [] }
    const summary = await sync(schedule)
    expect(summary).toMatchObject({ error: '2026: missing roster 2 in week 5', sourceGapSeasons: [2026] })
    expect(savedStamp()).toMatchObject({ kept: 'yes', sleeperWeeksV1: { complete: false, issues: ['missing roster 2 in week 5'] } })
    // Matchups already on file are left alone.
    expect(db.matchupFact.deleteMany).not.toHaveBeenCalled()
  })

  it('does the same for a week with no scores at all', async () => {
    const summary = await sync(weeks(1, 6))
    expect(summary).toMatchObject({ error: '2026: missing week 6', sourceGapSeasons: [2026] })
    expect(savedStamp().sleeperWeeksV1).toMatchObject({ complete: false, issues: ['missing week 6'] })
  })

  it('does not call a short team list a gap in the source', async () => {
    const schedule = weeks(1)
    schedule[4]!.matchups.pop()
    const summary = await sync(schedule)
    expect(summary.error).toBe('2026: incomplete team list in week 5')
    expect(summary.sourceGapSeasons).toBeUndefined()
    expect(persistSeason.persistDynastySeason).not.toHaveBeenCalled()
    expect(['missing roster 1 in week 2', 'missing week 1', 'no scored weeks', 'incomplete team list in week 5'].map(isSourceGap))
      .toEqual([true, true, true, false])
  })
})

describe('a score the commissioner set by hand', () => {
  const statements = () => db.$executeRaw.mock.calls.map(c => (c[0] as string[]).join('?'))

  it('writes a 0-0 over the stored score only when it was set by hand', async () => {
    const schedule = weeks(1)
    schedule[2]!.matchups = schedule[2]!.matchups.map(m => ({ ...m, custom_points: 0 }))
    // Week 3 needs one real score, or it reads as a week nobody played.
    schedule[2]!.matchups.push({ ...row(3, 50), matchup_id: 2 })
    await persist(league({}), schedule, rosters(13))
    const at = statements().findIndex(s => s.includes('UPDATE "WeeklyMatchup" m SET'))
    expect(at).toBeGreaterThan(-1)
    const rows = JSON.parse(db.$executeRaw.mock.calls[at]![1] as string) as Array<{ week: number; rosterId: string }>
    expect(rows.map(r => r.week + ':' + r.rosterId)).toEqual(['3:1', '3:2'])
  })

  it('leaves a 0-0 nobody set alone, since Sleeper can answer with one by mistake', async () => {
    const schedule = weeks(1)
    schedule[2]!.matchups = [...schedule[2]!.matchups.map(m => ({ ...m, points: 0 })), { ...row(3, 50), matchup_id: 2 }]
    await persist(league(), schedule, rosters(13))
    expect(statements().some(s => s.includes('UPDATE "WeeklyMatchup" m SET'))).toBe(false)
  })
})

it('records the first week that counts, so scores from before it are not compared', async () => {
  const stamp = await persist(league({ start_week: 11 }), weeks(10), rosters(3))
  expect(stamp).toMatchObject({ issues: [], from: 11, games: 8 })
  expect(await persist(league(), weeks(11), rosters(3))).toMatchObject({ openedAt: 11, from: 11 })
})
