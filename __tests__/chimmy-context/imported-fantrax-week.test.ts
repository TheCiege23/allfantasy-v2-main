/**
 * Chimmy's week, opponent and playoff dates in an imported Fantrax league.
 *
 * The sport's week was used to look up a schedule numbered by Fantrax's own periods. On 2026-12-24, in NBA
 * week 10, two leagues that started late were in periods 9 and 8, so Chimmy named a future opponent for
 * every team in them, and put the playoffs one or two weeks too close.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: vi.fn(),
  season: vi.fn(),
  ownMatchup: vi.fn(),
  team: vi.fn(),
  weekly: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: h.league },
    leagueSettings: { findUnique: vi.fn(async () => null) },
    redraftSeason: { findFirst: h.season },
    redraftMatchup: { findFirst: h.ownMatchup },
    leagueTeam: { findFirst: h.team },
    roster: { findUnique: vi.fn(async () => null) },
    teamWeekResult: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => null) },
    weeklyMatchup: { findFirst: vi.fn(async () => null), findMany: h.weekly },
    weeklyScore: { findMany: vi.fn(async () => []) },
    appUser: { findUnique: vi.fn(async () => null) },
  },
}))
// The sport is in its week 10.
vi.mock('@/lib/season-week/effectiveRedraftWeek', () => ({ resolveEffectiveRedraftWeek: vi.fn(async () => 10) }))

import { buildLeagueSportsGroundingPacket, resolveSettings } from '@/lib/ai/leagueSportsGroundingPacket'
import { MatchupContextProvider } from '@/lib/chimmy-context/providers/MatchupContextProvider'
import { resolveCurrentWeek } from '@/lib/chimmy-context/providers/_helpers/currentWeek'
import { deriveLeagueDeadlineIntelligence } from '@/lib/decision-os/behavioral/deadlines/deadlineIntelligence'

const NOW = new Date('2026-12-24T12:00:00Z')
const DAY = 86_400_000

/** `count` weekly periods from `start`, each ending a second before the next begins. */
function periods(start: string, count: number) {
  const first = Date.parse(start)
  return Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    startDate: new Date(first + i * 7 * DAY).toISOString(),
    endDate: new Date(first + (i + 1) * 7 * DAY - 1000).toISOString(),
  }))
}

/** A league whose period 1 began on November 2: it is in period 8 on December 24. */
function league(fantrax: Record<string, unknown> = {}, over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  return {
    platform: 'fantrax', platformLeagueId: 'P', sport: 'NBA', season: 2026, playoffStartWeek: 14, tradeDeadlineWeek: null,
    waiverProcessTime: null, leagueType: 'redraft', guillotineMode: false,
    settings: {
      current_week: 7,
      fantrax_settings: {
        scoringPeriods: periods('2026-11-02T08:00:00Z', 22), lastPeriod: 22, firstPlayoffPeriod: 20, playoffs: { used: true },
        ...fantrax,
      },
      ...settings,
    },
    ...over,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  h.league.mockReset().mockResolvedValue(league())
  h.season.mockReset().mockResolvedValue({ id: 'rs', season: 2026, currentWeek: 1, playoffStartWeek: 20, totalWeeks: 22 })
  h.ownMatchup.mockReset().mockResolvedValue(null)
  h.team.mockReset()
  h.weekly.mockReset().mockResolvedValue([])
  return () => vi.useRealTimers()
})

describe('resolveCurrentWeek in an imported Fantrax league', () => {
  it("is the league's own period, counted against its own playoff start", async () => {
    expect(await resolveCurrentWeek({ leagueId: 'L' })).toMatchObject({
      week: 8, source: 'fantraxPeriod', playoffStartWeek: 20, weeksUntilPlayoffs: 12, isPlayoffWeek: false,
    })
  })

  it('needs no season row', async () => {
    h.season.mockResolvedValue(null)
    expect(await resolveCurrentWeek({ leagueId: 'L' })).toMatchObject({ week: 8, playoffStartWeek: 20 })
  })

  it('has no playoff start when Fantrax says the league plays none', async () => {
    h.league.mockResolvedValue(league({ firstPlayoffPeriod: undefined, playoffs: { used: false } }))
    h.season.mockResolvedValue({ id: 'rs', season: 2026, currentWeek: 1, playoffStartWeek: 6, totalWeeks: 22 })
    expect(await resolveCurrentWeek({ leagueId: 'L' })).toMatchObject({
      week: 8, playoffStartWeek: null, weeksUntilPlayoffs: null, isPlayoffWeek: false,
    })
  })

  it('keeps a week the asker named', async () => {
    expect(await resolveCurrentWeek({ leagueId: 'L', week: 5 })).toMatchObject({
      week: 5, source: 'requestOverride', playoffStartWeek: 20, weeksUntilPlayoffs: 15,
    })
  })

  it.each([
    ['no stored periods', () => h.league.mockResolvedValue(league({ scoringPeriods: undefined }))],
    ['another platform', () => h.league.mockResolvedValue(league({}, { platform: 'yahoo' }))],
    ['settings from another season', () => h.league.mockResolvedValue(league({}, { season: 2025 }))],
    ['a league official on AllFantasy', () => h.league.mockResolvedValue(league({}, {}, { switching: { official: { at: 'x' } } }))],
    ['a schedule of its own on AllFantasy', () => h.ownMatchup.mockResolvedValue({ id: 'm' })],
  ])("keeps the sport's week with %s", async (_name, arrange) => {
    arrange()
    expect(await resolveCurrentWeek({ leagueId: 'L' })).toMatchObject({ week: 10, source: 'redraftSeason', playoffStartWeek: 20 })
  })
})

it("Chimmy names this period's opponent, not the one two weeks ahead", async () => {
  const teams = [
    { id: 't-me', externalId: 'me', teamName: 'Mine', platformUserId: null },
    { id: 't-now', externalId: 'now', teamName: 'This period', platformUserId: null },
    { id: 't-later', externalId: 'later', teamName: 'Two weeks later', platformUserId: null },
  ]
  h.team.mockImplementation(async ({ where }: { where: { id?: string; externalId?: string } }) =>
    teams.find((t) => (where.externalId ? t.externalId === where.externalId : t.id === (where.id ?? 't-me'))) ?? null)
  h.weekly.mockImplementation(async ({ where }: { where: { week: number } }) => {
    const opponent = where.week === 8 ? 'now' : where.week === 10 ? 'later' : null
    return opponent ? ['me', opponent].map((rosterId) => ({ rosterId, matchupId: 1, pointsFor: 0 })) : []
  })
  const res = await new MatchupContextProvider().load({ userId: 'u', leagueId: 'L', perRequestMemo: new Map() })
  expect(res.data).toMatchObject({ week: 8, opponentTeamName: 'This period', playoffStartWeek: 20, weeksUntilPlayoffs: 12 })
})

describe('the playoff start Chimmy and the league deadlines state', () => {
  // The column holds its database default, 14, in every one of these.
  it.each([
    ["Fantrax's own", league(), 20],
    ['none when Fantrax says so', league({ firstPlayoffPeriod: undefined, playoffs: { used: false } }), null],
    ['the column when Fantrax said nothing', league({ firstPlayoffPeriod: undefined, playoffs: null }), 14],
    ['the column on another platform', league({}, { platform: 'yahoo' }), 14],
  ])('is %s', async (_name, row, expected) => {
    expect(resolveSettings(row).playoffWeekStart).toBe(expected)
    h.league.mockResolvedValue(row)
    expect((await deriveLeagueDeadlineIntelligence('L'))?.playoffsStart?.week ?? null).toBe(expected)
  })

  it('counts the weeks left from the same period', async () => {
    expect((await deriveLeagueDeadlineIntelligence('L'))?.playoffsStart).toMatchObject({ week: 20, weeksAway: 12 })
  })
})

it('every league read loads what the rule needs', async () => {
  await resolveCurrentWeek({ leagueId: 'L' })
  await deriveLeagueDeadlineIntelligence('L')
  // Its other loaders are not doubled here; only its league read matters.
  await buildLeagueSportsGroundingPacket({ leagueId: 'L', userId: 'u' }).catch(() => null)
  expect(h.league.mock.calls.length).toBeGreaterThanOrEqual(3)
  for (const [args] of h.league.mock.calls) {
    expect(args.select).toMatchObject({ platform: true, season: true, settings: true })
  }
})
