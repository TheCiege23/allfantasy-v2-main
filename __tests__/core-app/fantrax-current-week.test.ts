// @vitest-environment node
/**
 * Matchup, its in-league scoreboard, My Team and League Home for an imported Fantrax league whose sync has stopped.
 *
 * The saved week stands still while Fantrax refuses our reads, so on 2026-12-24 all three opened on a finished week
 * and named its opponent. The week now comes from the period dates stored on the league. The league here started a
 * week after the NBA did: December 21 opens its period 9, played in NBA week 10.
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeagueContext } from '@/lib/core-app/leagueContext'

const h = vi.hoisted(() => ({
  answers: {} as Record<string, (args: any) => unknown>, calls: [] as Array<{ key: string; args: any }>,
  sides: vi.fn(), next: vi.fn(), rosterWeeks: vi.fn(), allPlay: vi.fn(), ctx: null as unknown,
  metadata: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const fallback = (method: string) => (method === 'count' ? 0 : method === 'findMany' || method === 'groupBy' || method.startsWith('$query') ? [] : null)
  const model = (name: string) => new Proxy({}, { get: (_t, method: string) => async (args: unknown) => {
    h.calls.push({ key: `${name}.${method}`, args })
    return h.answers[`${name}.${method}`]?.(args) ?? fallback(method)
  } })
  const prisma = new Proxy({}, { get: (_t, key: string) =>
    key.startsWith('$query') || key.startsWith('$execute') ? async () => []
      : key === '$transaction' ? async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : null)
      : key === 'then' ? undefined : model(key) })
  return { prisma, default: prisma }
})
// The saved week, as My Team's own resolver reads it from the league row.
vi.mock('@/lib/core-app/leagueWeekMetadata', () => ({ readLeagueWeekMetadata: async () => h.metadata }))
vi.mock('@/lib/core-app/matchupWinInputs', async (original) => ({ ...await original<object>(), loadMatchupSides: h.sides }))
vi.mock('@/lib/core-app/nextMatchup', async (original) => ({ ...await original<object>(), getNextMatchup: h.next }))
vi.mock('@/lib/af-projections/leagueRosterWeek', async (original) => ({ ...await original<object>(), loadLeagueRosterWeeks: h.rosterWeeks }))
vi.mock('@/lib/core-app/allPlay', async (original) => ({ ...await original<object>(), getAllPlayBoard: h.allPlay }))
vi.mock('@/lib/core-app/leagueContext', async (original) => {
  const real = await original<{ leagueContextFor: (...a: unknown[]) => unknown }>()
  return { ...real, leagueContextFor: (l: unknown, u: unknown, c?: unknown) => c ?? h.ctx ?? real.leagueContextFor(l, u, c) }
})

import { getMatchupData } from '@/lib/core-app/matchup'
import { loadImportedScoreboard } from '@/server/services/importedScoreboard'
import { storedFantraxSportWeek } from '@/lib/league-import/fantrax/fantraxSeasonCalendar'

const DAY = 86_400_000
const scoringPeriods = Array.from({ length: 21 }, (_, i) => {
  const start = Date.parse('2026-10-27T00:00:00Z') + i * 7 * DAY
  return { number: i + 1, startDate: new Date(start).toISOString(), endDate: new Date(start + 7 * DAY - 1000).toISOString() }
})
const base = {
  id: 'L', name: 'League', platform: 'fantrax', platformLeagueId: 'P', sport: 'NBA', season: 2026, status: 'in_season',
  settings: { current_week: 8, fantrax_settings: { scoringPeriods } } as Record<string, unknown>,
}
const context = (over: object = {}) => {
  const league = { ...base, ...over }
  h.metadata = [{ id: 'L', platformLeagueId: 'P', season: 2026, status: 'in_season', sport: 'NBA', settings: { leg: '8' } }]
  const mine = { id: 't', externalId: 'mine', platformUserId: null, teamName: 'Mine', ownerName: 'me', avatarUrl: null, wins: 1, losses: 1, ties: 0, pointsFor: 1, pointsAgainst: 1, currentRank: 1 }
  h.ctx = { leagueId: 'L', userId: 'u', league: async () => league, claimedTeam: async () => mine, claimedTeams: async () => [mine] }
  return h.ctx as LeagueContext
}

/** The stored schedule: a different opponent every week, through `last`. Scored through the saved week. */
function schedule(last: number) {
  const rowsFor = (week: number) => week >= 1 && week <= last
    ? ['mine', `foe-${week}`].map((rosterId) => ({ rosterId, matchupId: 1, game: 1, pointsFor: week <= 8 ? 10 : 0, pointsAgainst: week <= 8 ? 10 : 0, win: null, week, seasonYear: 2026 }))
    : []
  h.answers = {
    'weeklyMatchup.findMany': ({ where }) => (typeof where.week === 'number' ? rowsFor(where.week) : []),
    'weeklyMatchup.findFirst': ({ where }) => (typeof where.week === 'number' ? rowsFor(where.week)[0] ?? null : last ? { seasonYear: 2026, week: 1 } : null),
    'weeklyMatchup.groupBy': () => Array.from({ length: last }, (_, i) => ({ week: i + 1 })),
    'leagueTeam.findMany': () => ['mine', ...Array.from({ length: last }, (_, i) => `foe-${i + 1}`)].map((externalId) => ({
      externalId, teamName: externalId, ownerName: externalId, wins: 0, losses: 0, ties: 0, platformUserId: null, avatarUrl: null,
      claimedByUserId: externalId === 'mine' ? 'u' : null })),
  }
}

async function matchup(week: number | null, over?: object) {
  const data = await getMatchupData('L', 'u', week, context(over))
  return {
    data: data!,
    week: data?.week.available ? data.week.data.week : null,
    opponent: data?.teams.available ? data.teams.data.opponent.teamName : null,
  }
}

beforeAll(async () => { await import('@/lib/core-app/myTeam') }, 180_000)
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] })
  h.calls.length = 0
  h.sides.mockReset().mockResolvedValue(null)
  h.next.mockReset().mockResolvedValue(null)
  h.rosterWeeks.mockReset().mockResolvedValue(new Map())
  h.allPlay.mockReset().mockResolvedValue(null)
  schedule(21)
})
afterEach(() => { vi.useRealTimers() })

describe('Matchup', () => {
  it('opens on the period Fantrax is in, with that period’s opponent', async () => {
    const m = await matchup(null)
    expect([m.week, m.opponent]).toEqual([9, 'foe-9'])
    expect(m.data.weekNav).toEqual({ prev: 8, next: 10 })
  })

  it('🛑 prices the lineups on the NBA week the period is played in, not on NBA week 9', async () => {
    await matchup(null)
    expect(h.sides).toHaveBeenCalledWith(expect.objectContaining({ season: 2026, week: 10 }))
    expect(h.calls.find((c) => c.key === 'sportsGame.findMany')?.args.where).toMatchObject({ sport: 'NBA', week: 10 })
  })

  it('an asked-for week still wins', async () => {
    const m = await matchup(8)
    expect([m.week, m.opponent]).toEqual([8, 'foe-8'])
    expect(h.sides).toHaveBeenCalledWith(expect.objectContaining({ week: 9 }))
  })

  it('says the week has nothing stored when the schedule stops short of it, and links back to the last one', async () => {
    schedule(7)
    for (const asked of [null, 9]) {
      const m = await matchup(asked)
      expect([m.week, m.opponent]).toEqual([9, null])
      expect(m.data.weekNav).toEqual({ prev: 7, next: null })
      expect(m.data.teams).toEqual({ available: false, reason: 'your team has no result stored for week 9' })
    }
  })

  it('still says so when the league has no weeks stored at all', async () => {
    schedule(0)
    expect((await matchup(null)).data.week).toEqual({ available: false, reason: 'no weekly results stored for this league' })
  })

  it.each([
    ['no stored period dates', { settings: { current_week: 8 } }],
    ['another platform', { platform: 'yahoo' }],
    ['a league now run on AllFantasy', { settings: { ...base.settings, switching: { official: { season: 2025 } } } }],
  ])('keeps the saved week: %s', async (_name, over) => {
    expect((await matchup(null, over)).week).toBe(8)
    for (const [args] of h.sides.mock.calls) expect(args.week).toBe(8)
  })
})

describe('the scoreboard beside it', () => {
  const board = async (last: number, over?: object) => {
    schedule(last); context(over)
    const b = await loadImportedScoreboard({ leagueId: 'L', viewerUserId: 'u' })
    return b && { week: b.week, games: b.games.map((g) => g.away?.teamName) }
  }
  it('shows the same week as the matchup', async () => {
    expect(await board(21)).toEqual({ week: 9, games: ['foe-9'] })
    expect(await board(7)).toEqual({ week: 9, games: [] })
    expect(await board(21, { platform: 'yahoo' })).toEqual({ week: 8, games: ['foe-8'] })
  })
})

describe('My Team', () => {
  const load = async (over?: object) => {
    const { getMyTeamData } = await import('@/lib/core-app/myTeam')
    h.answers['roster.findFirst'] = () => ({ playerData: { players: ['p1'], starters: ['p1'] } })
    h.answers['roster.findMany'] = () => [{ id: 'r', platformUserId: 'mine', playerData: { players: ['p1'], starters: ['p1'] } }]
    return getMyTeamData('L', 'u', context(over) as never)
  }
  it('reads the matchup of the period Fantrax is in', async () => {
    const data = await load()
    expect(h.next).toHaveBeenCalledWith(expect.objectContaining({ seasonYear: 2026, week: 9 }))
    expect(data?.nextMatchup).toEqual({ available: false, reason: 'no week 9 matchup recorded for your team yet' })
  })
  it('keeps the saved week for another platform', async () => {
    await load({ platform: 'yahoo' })
    expect(h.next).toHaveBeenCalledWith(expect.objectContaining({ week: 8 }))
  })
})

describe('the league home page', () => {
  const home = async (over: { settings?: object; platform?: string } = {}, week: number | null = null) => {
    const { getLeagueHomeData } = await import('@/lib/core-app/leagueHome')
    return (await getLeagueHomeData('L', 'u', week, context({ lifecycleState: 'in_season', userId: 'u', leagueType: 'redraft', ...over, settings: { regular_season_length: 21, leagueTypeConfirmation: { type: 'redraft' }, ...(over.settings ?? base.settings) } }) as never))!
  }
  const board = (data: Awaited<ReturnType<typeof home>>) => (data.scoreboard.available ? data.scoreboard.data : null)
  const boardWeeks = () => h.calls.filter((c) => c.key === 'weeklyMatchup.findMany' && typeof c.args.where.week === 'number').map((c) => c.args.where.week)

  it('is on the period Fantrax is in: header, picker, scoreboard and matchup card', async () => {
    const data = await home()
    expect(data.league.currentWeek).toBe(9)
    expect(data.weekPicker).toMatchObject({ current: 9, selected: 9, isFuture: false })
    expect(board(data)?.week).toBe(9)
    expect(data.matchup).toEqual({ available: false, reason: expect.stringMatching(/^week 9 is on file but nothing has been scored/) })
  })

  it('prices the scoreboard on the NBA week the period is played in', async () => {
    await home()
    expect(h.rosterWeeks).toHaveBeenCalledWith([expect.objectContaining({ season: 2026, week: 10 })], expect.anything())
  })

  it('🛑 never treats the week the sync stopped in as finished', async () => {
    const data = await home()
    expect(h.allPlay).toHaveBeenCalledWith(expect.objectContaining({ throughWeek: 7 }))
    expect(data.redraft?.recap ?? null).toBeNull()
    const saved = await home({}, 8)
    expect(saved.redraft?.scoreBug).toMatchObject({ week: 8, state: 'scored' })
    expect((await home({}, 7)).redraft?.scoreBug).toMatchObject({ week: 7, state: 'final' })
  })

  it('recaps last week again once the sync has caught up', async () => {
    const data = await home({ settings: { ...base.settings, current_week: 9 } })
    expect(data.redraft?.recap).toMatchObject({ week: 8 })
    expect(boardWeeks()).toContain(8)
  })

  it('says so when the stored schedule stops short of the week', async () => {
    schedule(7)
    const data = await home()
    expect(data.league.currentWeek).toBe(9)
    expect(data.scoreboard).toMatchObject({ available: false, reason: expect.stringContaining('week 9') })
    expect(data.matchup.available).toBe(false)
  })

  it.each([
    ['no stored period dates', { settings: { current_week: 8 } }],
    ['another platform', { platform: 'yahoo' }],
  ])('keeps the saved week and its recap: %s', async (_name, over) => {
    const data = await home(over)
    expect([data.league.currentWeek, board(data)?.week]).toEqual([8, 8])
    expect(data.redraft?.recap).toMatchObject({ week: 7 })
    expect(h.allPlay).toHaveBeenCalledWith(expect.objectContaining({ throughWeek: 7 }))
  })
})

describe('the sport’s week for a period', () => {
  it('is the one the period is played in, whichever day each turns over on', () => {
    expect([1, 9, 21].map((p) => storedFantraxSportWeek(base, 2026, p))).toEqual([2, 10, 22])
    expect(storedFantraxSportWeek(base, 2026, 22)).toBeNull()
    expect(storedFantraxSportWeek({ ...base, platform: 'yahoo' }, 2026, 9)).toBeNull()
  })
})

describe('the league page', () => {
  const src = readFileSync('app/league/[leagueId]/LeagueShell.tsx', 'utf8')
  it('opens its header, Home and Matchup on the calendar week', () => {
    expect(src).toMatch(/const calendarLeague = calendarWeek != null \? \{ \.\.\.selectedLeague, currentWeek: calendarWeek \} : selectedLeague/)
    expect(src).toContain('<NativeMatchupScreen league={calendarLeague}')
    expect(src).toContain('<MatchupTabContainer league={calendarLeague}')
    expect(src).toContain('league={headerLeague}')
    expect(src.match(/<NflRedraftLeagueHomeDashboard\s+league=\{calendarLeague\}/g)).toHaveLength(2)
  })
})
