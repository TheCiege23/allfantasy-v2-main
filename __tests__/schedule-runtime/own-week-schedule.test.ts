/**
 * The Schedule tab on a league whose format sets its own weeks (2026-12-24).
 *
 * Reproduced on a live Zombie league in week 16: `GET /api/redraft/schedule` answered
 * 409 `{"error":"not_nfl_redraft"}` because the schedule runtime covers only the standard weekly season, and
 * the tab told every manager to "refresh the page and try again". The Matchup tab beside it was
 * showing that week's real opponents, so the rows were there all along.
 *
 * The runtime must keep refusing these formats for everything that WRITES (generate, advance, the
 * hourly roller) — their own engine moves the week. Only a read that asks for it gets the stored weeks.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  season: vi.fn(),
  teams: vi.fn(),
  update: vi.fn(),
  createMany: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findFirst: h.season, findUnique: h.season, update: h.update },
    redraftMatchup: { createMany: h.createMany, deleteMany: vi.fn() },
    leagueTeam: { findMany: h.teams },
    draftSession: { findFirst: vi.fn(async () => null) },
  },
}))
vi.mock('@/lib/league-runtime', () => ({ resolveCanonicalLeagueRules: vi.fn() }))
vi.mock('@/lib/redraft/fantraxNativePresentation', () => ({ loadFantraxNativePresentation: vi.fn(async () => null) }))
vi.mock('@/lib/roster-runtime/resolveNflRedraftRosterRuntime', () => ({ resolveNflRedraftRosterRuntime: vi.fn(async () => null) }))
vi.mock('@/lib/redraft/standingsEngine', () => ({ updateStandings: vi.fn() }))
vi.mock('@/lib/playoff-runtime', () => ({ generateNflRedraftPlayoffRuntimeBracket: vi.fn() }))

import {
  advanceNflRedraftScheduleWeek,
  generateNflRedraftScheduleForSeason,
  resolveNflRedraftScheduleRuntime,
} from '@/lib/schedule-runtime/resolveNflRedraftScheduleRuntime'
import { resolveCanonicalLeagueRules } from '@/lib/league-runtime'

const rules = (format: string, sport = 'NFL', variant: string | null = null) =>
  ({
    leagueId: 'league-1',
    version: 'v1',
    general: { sport, format, variant, season: 2026, status: 'active' },
    playoffs: { teamCount: 0, startWeek: 15, standingsTiebreakers: [] },
    schedule: { regularSeasonLength: 14 },
  }) as never

const roster = (id: string, teamName: string) => ({
  id, ownerId: `o-${id}`, ownerName: teamName, teamName, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0,
})
const game = (week: number, home: string, away: string, over: Record<string, unknown> = {}) => ({
  id: `m-${week}-${home}`, week, type: 'regular', homeRosterId: home, awayRosterId: away, isMedianMatchup: false,
  status: 'scheduled', homeScore: null, awayScore: null, lineupSnapshots: null, ...over,
})

/** A league drafted in week 14 and playing to week 17: four teams, week 16 under way. */
const lateStart = [
  game(14, 'r1', 'r2', { status: 'final', homeScore: 101.2, awayScore: 88 }),
  game(14, 'r3', 'r4', { status: 'final', homeScore: 77, awayScore: 90.4 }),
  game(15, 'r1', 'r3', { status: 'final', homeScore: 99, awayScore: 98 }),
  game(15, 'r2', 'r4', { status: 'final', homeScore: 120, awayScore: 80 }),
  game(16, 'r1', 'r4'),
  game(16, 'r2', 'r3'),
  game(17, 'r2', 'r1'),
  game(17, 'r4', 'r3'),
]

const season = (schedule: unknown[], over: Record<string, unknown> = {}) => ({
  id: 'season-1', leagueId: 'league-1', sport: 'NFL', season: 2026, status: 'active',
  currentWeek: 16, totalWeeks: 17, playoffStartWeek: 18, medianGame: false,
  rosters: [roster('r1', 'Brain Trust'), roster('r2', 'Night Shift'), roster('r3', 'Last Lunch'), roster('r4', 'Slow Walkers')],
  league: { medianGame: false, settings: null },
  schedule,
  ...over,
})

const read = (format: string, input: Record<string, unknown> = { includeOwnWeekFormats: true }, sport?: string) =>
  resolveNflRedraftScheduleRuntime({ seasonId: 'season-1', ...input } as never, { loadRules: async () => rules(format, sport) })

beforeEach(() => {
  vi.clearAllMocks()
  h.teams.mockResolvedValue([])
  h.season.mockResolvedValue(season(lateStart))
})

describe('reading the weeks of a format that sets its own', () => {
  it.each(['zombie', 'tournament', 'Zombie', 'survivor'])('%s: lists the stored weeks and marks the current one', async (format) => {
    const out = await read(format)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.state.weeks.map((w) => w.week)).toEqual([14, 15, 16, 17])
    expect(out.state.weeks.filter((w) => w.isCurrent).map((w) => w.week)).toEqual([16])
    expect(out.state.currentWeek).toBe(16)
    const now = out.state.weeks.find((w) => w.week === 16)!
    expect(now.matchups.map((m) => [m.homeName, m.awayName])).toEqual([['Brain Trust', 'Slow Walkers'], ['Night Shift', 'Last Lunch']])
    expect(out.state.weeks[0]!.matchups[0]).toMatchObject({ homeScore: 101.2, awayScore: 88 })
  })

  it('is marked read-only, with no playoff week and no round-robin complaints', async () => {
    expect(await read('zombie')).toMatchObject({ ok: true, state: { readOnly: true, playoffStartWeek: null, validationIssues: [] } })
  })

  it('shows every stored week, even past the week a standard league would start its playoffs', async () => {
    h.season.mockResolvedValue(season(lateStart, { totalWeeks: 15, playoffStartWeek: 15 }))
    const out = await read('zombie')
    expect(out.ok && out.state.weeks.map((w) => w.week)).toEqual([14, 15, 16, 17])
  })

  it('🛑 never invents a schedule: no stored matchups is a refusal, not a made-up round robin', async () => {
    h.season.mockResolvedValue(season([]))
    for (const format of ['guillotine', 'survivor', 'zombie']) {
      expect(await read(format), format).toMatchObject({ ok: false, reason: 'not_nfl_redraft', format })
    }
  })

  it('a sport outside the weekly season reads its stored weeks the same way', async () => {
    expect(await read('redraft', { includeOwnWeekFormats: true }, 'PGA')).toMatchObject({ ok: true, state: { readOnly: true } })
  })

  it('[control] a standard league is not read-only, asked either way', async () => {
    for (const input of [{}, { includeOwnWeekFormats: true }]) {
      const out = await read('redraft', input)
      expect(out.ok).toBe(true)
      if (!out.ok) continue
      expect((out.state as { readOnly?: boolean }).readOnly).toBeUndefined()
      expect(out.state.weeks[0]!.week).toBe(1)
    }
  })
})

describe('everything that writes still refuses', () => {
  beforeEach(() => {
    vi.mocked(resolveCanonicalLeagueRules).mockResolvedValue(rules('zombie'))
  })

  it('a read that does not ask for own-week formats is refused exactly as before', async () => {
    expect(await read('zombie', {})).toEqual({ ok: false, reason: 'not_nfl_redraft' })
  })

  it('advancing the week — what the hourly roller calls — is refused with the code it files as "held"', async () => {
    const out = await advanceNflRedraftScheduleWeek({ seasonId: 'season-1', action: 'advance_week', week: 16 })
    expect(out).toMatchObject({ ok: false, code: 'not_nfl_redraft' })
    expect(h.update).not.toHaveBeenCalled()
  })

  it('generating a schedule is refused and writes nothing', async () => {
    const out = await generateNflRedraftScheduleForSeason({ seasonId: 'season-1' } as never)
    expect(out.ok).toBe(false)
    expect(h.createMany).not.toHaveBeenCalled()
  })
})

/*
 * 🛑 A LEAGUE CAN PLAY AS ONE FORMAT AND BE SAVED AS ANOTHER. An imported league taken over as Zombie keeps
 * `leagueType: 'redraft'` and only gains `leagueVariant: 'zombie'` (lib/zombie/importedTakeover.ts), and every
 * Survivor Guilly and season tournament league is saved that way. The runtime read the type alone, so their
 * commissioners were offered "Advance to week N" and "Regenerate schedule" over their own engine's matchups.
 */
describe('a league saved as redraft whose variant sets its own weeks', () => {
  const variants = ['zombie', 'Zombie', 'guillotine', 'survivor_guillotine', 'season_tournament']
  const readAs = (variant: string | null, input: Record<string, unknown> = {}, format = 'redraft') =>
    resolveNflRedraftScheduleRuntime({ seasonId: 'season-1', ...input } as never, { loadRules: async () => rules(format, 'NFL', variant) })

  it.each(variants)('%s: a plain read, the one that means "you can edit this", is refused', async (variant) => {
    expect(await readAs(variant)).toEqual({ ok: false, reason: 'not_nfl_redraft' })
  })

  it.each(variants)('%s: the Schedule tab gets the stored weeks, read-only', async (variant) => {
    const out = await readAs(variant, { includeOwnWeekFormats: true })
    expect(out).toMatchObject({ ok: true, state: { readOnly: true, playoffStartWeek: null } })
    expect(out.ok && out.state.weeks.map((w) => w.week)).toEqual([14, 15, 16, 17])
  })

  it.each(variants)('%s: neither the hourly roller nor a commissioner moves the week, and nothing is generated', async (variant) => {
    vi.mocked(resolveCanonicalLeagueRules).mockResolvedValue(rules('redraft', 'NFL', variant))
    expect(await advanceNflRedraftScheduleWeek({ seasonId: 'season-1', action: 'advance_week', week: 16 })).toMatchObject({ ok: false, code: 'not_nfl_redraft' })
    expect(await generateNflRedraftScheduleForSeason({ seasonId: 'season-1', regenerate: true } as never)).toMatchObject({ ok: false, code: 'NOT_NFL_REDRAFT' })
    expect(h.update).not.toHaveBeenCalled()
    expect(h.createMany).not.toHaveBeenCalled()
  })

  it('no stored weeks: refused under the format it plays as, never a made-up round robin', async () => {
    h.season.mockResolvedValue(season([]))
    expect(await readAs('zombie', { includeOwnWeekFormats: true })).toMatchObject({ ok: false, reason: 'not_nfl_redraft', format: 'zombie' })
    expect(await readAs('survivor_guillotine', { includeOwnWeekFormats: true })).toMatchObject({ ok: false, format: 'survivor_guillotine' })
  })

  it.each([
    ['redraft', null], ['redraft', ''], ['redraft', 'king_of_the_hill'], ['redraft', 'pirate'], ['redraft', 'idp'], ['redraft', 'SUPERFLEX'],
    ['redraft', 'legacy_summary'], ['keeper', 'pirate'], ['dynasty', 'DYNASTY_IDP'], ['dynasty', 'devy_dynasty'], ['best_ball', 'pirate'],
    ['c2c', 'c2c'], ['salary_cap', 'salary_cap'],
    // These still move their weeks with the standard roller: no engine of their own writes the season's week.
    ['redraft', 'tournament_mode'], ['redraft', 'big_brother'], ['redraft', 'survivor'],
  ])('[control] %s + %s keeps the standard, editable schedule', async (format, variant) => {
    const out = await readAs(variant, {}, format)
    expect(out.ok).toBe(true)
    expect(out.ok && (out.state as { readOnly?: boolean }).readOnly).toBeFalsy()
  })
})
