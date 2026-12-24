// @vitest-environment node
/**
 * The screens that cover every league at once, for an imported Fantrax league whose sync has stopped: the score list
 * beside your leagues, the all-leagues matchup board, Your Week, and the home page's results.
 *
 * Each took the week saved at the last sync. The week now comes from the period dates stored on the league; the saved
 * week still says which weeks are finished. The league here started a week after the NBA did: December 21 opens its
 * period 9, played in NBA week 10. Its last sync was part-way through period 8.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const h = vi.hoisted(() => ({ rows: [] as any[], leagues: [] as any[], teams: [] as any[], rosterWeeks: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const field = (want: any, have: any): boolean => {
    if (want === undefined) return true
    if (want === null || typeof want !== 'object') return want === have
    if (want.in) return want.in.includes(have)
    if ('gt' in want) return have > want.gt
    if ('gte' in want) return have >= want.gte
    if ('lte' in want) return have <= want.lte
    return true
  }
  const matches = (where: Row = {}, row: Row): boolean => Object.entries(where).every(([k, v]) =>
    k === 'OR' ? (v as Row[]).some((w) => matches(w, row)) : k === 'league' ? matches(v as Row, row.league) : field(v, row[k]))
  const table = (rows: () => Row[]) => ({
    findMany: async (args: Row = {}) => rows().filter((r) => matches(args.where, r)).map((r) => ({ ...r })),
    findFirst: async (args: Row = {}) => rows().find((r) => matches(args.where, r)) ?? null,
    groupBy: async (args: Row) => {
      const groups = new Map<string, Row[]>()
      for (const r of rows().filter((row) => matches(args.where, row))) {
        const key = JSON.stringify(args.by.map((b: string) => r[b]))
        groups.set(key, [...(groups.get(key) ?? []), r])
      }
      return [...groups.values()].map((g) => ({
        ...Object.fromEntries(args.by.map((b: string) => [b, g[0][b]])),
        _max: Object.fromEntries(Object.keys(args._max ?? {}).map((k) => [k, Math.max(...g.map((r) => r[k]))])),
      }))
    },
  })
  const empty = table(() => [])
  const tables: Record<string, unknown> = {
    weeklyMatchup: table(() => h.rows), leagueTeam: table(() => h.teams), league: table(() => h.leagues),
    roster: table(() => h.teams.map((t) => ({ leagueId: t.leagueId, platformUserId: t.platformUserId, playerData: { starters: [`p-${t.externalId}`] } }))),
  }
  const prisma = new Proxy({}, { get: (_t, key: string) => {
    if (key === 'then') return undefined
    // The raw reads: the week metadata, then the lineups and league settings the boards price from.
    if (key === '$queryRaw') return async (sql: { values?: unknown[] }) => h.leagues.filter((l) => sql.values?.includes(l.id) || sql.values?.includes(l.platformLeagueId)).map((l) => ({
      id: l.id, platformLeagueId: l.platformLeagueId, season: l.season, status: l.status, sport: l.sport,
      settings: { leg: String(l.settings.current_week) },
      fantrax: l.platform === 'fantrax' ? { switching: l.settings.switching ?? null, fantrax_settings: { scoringPeriods: l.settings.fantrax_settings?.scoringPeriods ?? null } } : null,
    }))
    if (key === '$queryRawUnsafe') return async (sql: string) => sql.includes('FROM rosters')
      ? h.teams.map((t) => ({ leagueId: t.leagueId, platformUserId: t.platformUserId, starters: [`p-${t.externalId}`] }))
      : h.leagues.map((l) => ({ id: l.id, sport: l.sport, platform: l.platform, leagueType: l.leagueType, guillotineMode: false, settings: l.settings }))
    return tables[key] ?? empty
  } })
  return { prisma, default: prisma }
})
vi.mock('@/lib/core-app/weeklyResultRows', async () =>
  (await import('@/__tests__/helpers/weeklyResultRowsMock')).weeklyResultRowsFromPrisma())
vi.mock('@/lib/af-projections/leagueRosterWeek', async (original) => ({ ...await original<object>(), loadLeagueRosterWeeks: h.rosterWeeks }))
vi.mock('@/lib/core-app/afIntelligenceViewer', () => ({ viewerHasAfIntelligence: async () => true }))

import { readLeagueWeekMetadata } from '@/lib/core-app/leagueWeekMetadata'
import { getRailMatchups } from '@/lib/core-app/railMatchups'
import { getMatchupPulse } from '@/lib/core-app/matchupPulse'
import { getRivalryRadar, getWeekBoard } from '@/lib/core-app/weekBoard'
import { getWeekAll } from '@/lib/core-app/weekAll'
import { toSidebarLeague } from '@/lib/league/clientLeagueSettings'

const DAY = 86_400_000
const scoringPeriods = Array.from({ length: 21 }, (_, i) => {
  const start = Date.parse('2026-10-27T00:00:00Z') + i * 7 * DAY
  return { number: i + 1, startDate: new Date(start).toISOString(), endDate: new Date(start + 7 * DAY - 1000).toISOString() }
})

/** One league: you are team 1 and play team 100 + week every week through `last`, scored through `scored`. */
function league(id: string, over: Row = {}, last = 21, scored = 8) {
  const row: Row = {
    id, name: id, platform: 'fantrax', platformLeagueId: `P-${id}`, sport: 'NBA', season: 2026, status: 'in_season',
    logoUrl: null, avatarUrl: null, lifecycleState: null, leagueType: 'redraft', leagueVariant: null, guillotineMode: false, bestBallMode: false,
    ...over,
    settings: over.settings ?? { current_week: 8, scoring_settings: { pts: 1 }, fantrax_settings: { scoringPeriods } },
  }
  h.leagues.push(row)
  for (let week = 1; week <= last; week += 1) {
    const played = week <= scored
    const pair = { leagueId: row.platformLeagueId, seasonYear: 2026, week, matchupId: 1, win: null, updatedAt: new Date() }
    h.rows.push({ ...pair, rosterId: '1', pointsFor: played ? 100 + week : 0, pointsAgainst: played ? 90 : 0 })
    h.rows.push({ ...pair, rosterId: String(100 + week), pointsFor: played ? 90 : 0, pointsAgainst: played ? 100 + week : 0 })
  }
  for (const externalId of ['1', ...Array.from({ length: last }, (_, i) => String(101 + i))]) {
    h.teams.push({
      leagueId: id, externalId, platformUserId: `u-${externalId}`, teamName: `team ${externalId}`, ownerName: `team ${externalId}`,
      avatarUrl: null, claimedByUserId: externalId === '1' ? 'u' : null, league: row,
    })
  }
  return row
}
const list = () => h.leagues.map((l) => ({ id: l.id, name: l.name, platform: l.platform, platformLeagueId: l.platformLeagueId, logoUrl: null, avatarUrl: null, leagueType: l.leagueType }))
const nfl = (id = 'nfl') => league(id, { platform: 'sleeper', sport: 'NFL', settings: { current_week: 16, scoring_settings: { rec: 1 } } }, 18, 16)

async function railRow(id = 'nba') {
  const row = (await getRailMatchups('u', list())).byLeague[id]
  return row ? [row.week, row.opponentTeam] : null
}
async function boardRow(id = 'nba') {
  const board = await getWeekBoard('u', list())
  const card = [...board.coinFlips, ...board.leaning, ...board.unprojected].find((m) => m.leagueId === id)
  return { board, card, seen: card ? [card.week, card.opponent.name] : null }
}
async function pulseRow(id = 'nba') {
  const pulse = await getMatchupPulse('u', new Date())
  const row = [...pulse.leading, ...pulse.trailing, ...pulse.closest].find((r) => r.leagueId === id)
  return { pulse, row, seen: row ? [row.week, row.opponentName] : null }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] })
  h.rows = []; h.leagues = []; h.teams = []
  h.rosterWeeks.mockReset().mockImplementation(async (reqs: Array<{ leagueId: string; ids: string[] }>) =>
    new Map(reqs.map((r) => [r.leagueId, new Map(r.ids.map((id) => [id, { points: id === 'p-1' ? 20 : 10, team: null, unavailable: false }]))])))
})
afterEach(() => { vi.useRealTimers() })

describe('an NBA league that started late, last synced in period 8', () => {
  it('the score list shows period 9 and its opponent, priced on NBA week 10', async () => {
    league('nba')
    const rail = await getRailMatchups('u', list())
    expect(rail.byLeague.nba).toMatchObject({ week: 9, opponentTeam: 'team 109', scored: false })
    expect(h.rosterWeeks).toHaveBeenCalledWith([expect.objectContaining({ leagueId: 'nba', season: 2026, week: 10 })], expect.anything())
    // The projection is still labelled by the league's own week, which is what the screens compare it with.
    expect(rail.projectionWeek).toEqual({ season: '2026', week: 9 })
  })

  it('the matchup board shows period 9 and its opponent, priced on NBA week 10', async () => {
    league('nba')
    const { row, seen } = await pulseRow()
    expect(seen).toEqual([9, 'team 109'])
    expect(row).toMatchObject({ final: false, basis: 'projected' })
    expect(h.rosterWeeks).toHaveBeenCalledWith([expect.objectContaining({ leagueId: 'nba', season: 2026, week: 10 })], expect.anything())
  })

  it('Your Week shows period 9 and its opponent', async () => {
    league('nba')
    const { board, card, seen } = await boardRow()
    expect(seen).toEqual([9, 'team 109'])
    expect(card?.live).toBeNull()
    expect(board.week).toBe(9)
  })

  it('🛑 the half-scored week the sync stopped in never becomes a result', async () => {
    league('nba')
    // Seven finished weeks feed your average, not eight.
    expect((await boardRow()).card?.yourSampleWeeks).toBe(7)
    const radar = await getRivalryRadar('u', list())
    const meetings = JSON.stringify(radar).match(/"meetings":1/g) ?? []
    expect(meetings).toHaveLength(7)
    // The home page has no result for last week either, and does not reach back for an older one.
    expect((await getWeekAll('u', list(), { previous: true })).rows).toEqual([])
  })
})

describe('the home page’s results across leagues', () => {
  it('reads each Fantrax league at its own week, and everyone else at the shared one', async () => {
    nfl()
    league('nba', { settings: { current_week: 9, fantrax_settings: { scoringPeriods } } }, 21, 9)
    const now = await getWeekAll('u', list())
    expect(now.week).toBe(16)
    expect(Object.fromEntries(now.rows.map((r) => [r.leagueId, r.week]))).toEqual({ nfl: 16, nba: 9 })
    const last = await getWeekAll('u', list(), { previous: true })
    expect(Object.fromEntries(last.rows.map((r) => [r.leagueId, [r.week, r.completed]]))).toEqual({ nfl: [15, true], nba: [8, true] })
  })

  it('a Fantrax league does not decide which week the others are on', async () => {
    nfl()
    for (const id of ['a', 'b', 'c']) league(id)
    expect((await getWeekAll('u', list())).week).toBe(16)
  })

  it('says the week of the Fantrax leagues when there are no others', async () => {
    league('nba')
    expect(await getWeekAll('u', list())).toMatchObject({ season: 2026, week: 9, rows: [], unscored: 1 })
  })
})

it('a schedule that stops short of this week names no opponent', async () => {
  league('nba', {}, 7, 7)
  expect(await railRow()).toBeNull()
  expect((await boardRow()).seen).toBeNull()
  const { pulse, seen } = await pulseRow()
  expect([seen, pulse.notRanked.noSchedule]).toEqual([null, 1])
})

describe('keeps the saved week', () => {
  it.each([
    ['no stored period dates', { settings: { current_week: 8, scoring_settings: { pts: 1 } } }],
    ['another platform', { platform: 'yahoo' }],
    ['a league now run on AllFantasy', { settings: { current_week: 8, scoring_settings: { pts: 1 }, switching: { official: { season: 2025 } }, fantrax_settings: { scoringPeriods } } }],
  ])('%s', async (_name, over) => {
    league('nba', over)
    expect(await railRow()).toEqual([8, 'team 108'])
    expect((await boardRow()).seen).toEqual([8, 'team 108'])
    expect((await pulseRow()).seen).toEqual([8, 'team 108'])
    expect((await getWeekAll('u', list())).rows[0]?.week).toBe(8)
  })
})

it('the stored calendar stays inside the metadata read', async () => {
  league('nba'); nfl()
  const [nba, football] = await readLeagueWeekMetadata(['nba', 'nfl'])
  expect(nba).toMatchObject({ settings: { leg: '8' }, calendarWeek: 9, calendarSportWeek: 10 })
  for (const row of [nba, football]) expect(row).not.toHaveProperty('fantrax')
  expect(football).not.toHaveProperty('calendarWeek')
})

it('a row with no matchup is still labelled with this week, and the calendar stays on the server', () => {
  const settings = { current_week: 8, fantrax_settings: { scoringPeriods } }
  expect(toSidebarLeague({ platform: 'fantrax', season: 2026, settings }).settings).toEqual({ current_week: 8, currentWeek: 9 })
  expect(toSidebarLeague({ platform: 'yahoo', season: 2026, settings }).settings).toEqual({ current_week: 8 })
})
