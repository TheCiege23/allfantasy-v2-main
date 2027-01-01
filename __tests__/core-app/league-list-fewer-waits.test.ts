// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Every /core page waits for the league list, and a first visit also waits for the list's playoff order.
 *
 * 🛑 THE TIME WENT ON WAITS IN A ROW, NOT ON WORK. Production, 2026-12-30 and 31, an account with 101 leagues: the
 * list took 0.5 to 3.4 s and the order 1.2 to 5 s, with 40 to 60 ms of thread time each. The list's own query
 * unpacked every league's settings three times (137 ms), then four relations and a second round were read one after
 * another; the order read the stored brackets, then the odds, each behind reads they did not need.
 *
 * So these count the ROUNDS: every read of a round starts before any read of that round has answered.
 */

type Read = { key: string; args: any; sql: string; release: () => void }
const db = vi.hoisted(() => ({
  pending: [] as unknown[],
  answers: {} as Record<string, (args: any) => unknown>,
  raw: ((_sql: string) => []) as (sql: string, values: unknown[]) => unknown,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const held = (key: string, args: unknown, sql: string, answer: () => unknown) =>
    new Promise((resolve, reject) => {
      db.pending.push({ key, args, sql, release: () => { try { resolve(answer()) } catch (error) { reject(error) } } })
    })
  const empty = (method: string) => (method === 'findMany' || method === 'groupBy' ? [] : null)
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, method: string) => (args: unknown) =>
        held(`${name}.${method}`, args, '', () => db.answers[`${name}.${method}`]?.(args) ?? empty(method)),
    })
  const text = (first: any, rest: unknown[]) =>
    Array.isArray(first) ? { sql: first.join('?'), values: rest } : { sql: String(first?.sql ?? ''), values: first?.values ?? [] }
  const prisma = new Proxy({}, {
    get: (_t, key: string) => {
      if (key === 'then') return undefined
      if (key === '$queryRaw') {
        return (first: unknown, ...rest: unknown[]) => {
          const { sql, values } = text(first, rest)
          return held('$queryRaw', values, sql, () => db.raw(sql, values))
        }
      }
      return model(key)
    },
  })
  return { prisma, default: prisma }
})

import { getActivityLeaguesForUser, getDashboardLeagueListForUser } from '@/lib/dashboard/get-dashboard-league-list'
import { getLeagueListRanks, resetLeagueListRanksMemo } from '@/lib/core-app/leagueListOrder'

const VIEWER = 'viewer-1'
const league = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: 'someone-else', name: `League ${id}`, sport: 'NFL', leagueVariant: null, platform: 'sleeper', platformLeagueId: `p-${id}`,
  leagueSize: 12, season: 2026, status: 'in_season', isDynasty: false, leagueType: 'redraft', lifecycleState: null, ...over,
})

/** Answers one round at a time: everything asked for so far, together, then whatever that lets the loader ask next. */
async function rounds<T>(work: Promise<T>): Promise<{ value: T; rounds: Read[][] }> {
  const out: Read[][] = []
  let settled = false
  work.then(() => { settled = true }, () => { settled = true })
  for (let i = 0; i < 40 && !settled; i++) {
    for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0))
    const round = db.pending.splice(0) as Read[]
    if (round.length > 0) out.push(round)
    for (const read of round) read.release()
  }
  return { value: await work, rounds: out }
}
const roundOf = (all: Read[][], match: (read: Read) => boolean) => all.findIndex((round) => round.some(match)) + 1
const names = (read: Read) => /importViewerIds/.test(JSON.stringify(read.args))

beforeEach(() => {
  db.pending = []
  db.answers = {}
  db.raw = () => []
  resetLeagueListRanksMemo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the league list', () => {
  const RELATIONS = ['leagueSettings', 'redraftMembers', 'teams', 'rosters']
  const count = { rosterDetail: 'count', requireCoreLeagues: true } as const

  it('🛑 is three rounds of reads, and the league query carries no relation for the database client to read in a row', async () => {
    db.answers['league.findMany'] = () => [league('a')]
    const { rounds: all } = await rounds(getDashboardLeagueListForUser(VIEWER, count))
    expect(all.map((round) => round.map((read) => read.key).sort())).toEqual([
      ['$queryRaw', 'appUser.findUnique', 'teamCoOwner.findMany', 'userProfile.findUnique'],
      ['deletedLeagueTombstone.findMany', 'league.findMany', 'leagueTeam.findMany', 'legacyTournament.findMany', 'redraftLeagueMember.findMany', 'sleeperLeague.findMany'],
      ['$queryRaw', 'leagueSeason.groupBy', 'leagueSettings.findMany', 'redraftSeason.groupBy', 'roster.findMany'],
    ])
    const { select } = all[1]!.find((read) => read.key === 'league.findMany')!.args
    expect(RELATIONS.filter((relation) => relation in select)).toEqual([])
  })

  it('puts the viewer’s team, role, draft date and roster ids back on the right league', async () => {
    db.answers['league.findMany'] = () => [league('a'), league('b', { platform: 'allfantasy', leagueSize: null })]
    db.answers['leagueTeam.findMany'] = () => [
      { leagueId: 'a', isCommissioner: false, isCoCommissioner: false, role: null, teamName: 'Mine', externalId: '4', wins: 9, losses: 5, ties: 0 },
    ]
    db.answers['redraftLeagueMember.findMany'] = () => [{ leagueId: 'b', role: 'COMMISSIONER' }]
    db.answers['leagueSettings.findMany'] = () => [{ leagueId: 'b', draftDateUtc: new Date('2026-08-20T00:00:00Z') }]
    db.answers['roster.findMany'] = () => [{ id: 'r1', leagueId: 'b' }, { id: 'r2', leagueId: 'a' }, { id: 'r3', leagueId: 'b' }]
    const { value, rounds: all } = await rounds(getDashboardLeagueListForUser(VIEWER, count))
    const by = Object.fromEntries((value.leagues as any[]).map((l) => [l.id, l]))
    expect(by.a).toMatchObject({ viewerTeamName: 'Mine', viewerTeamExternalId: '4', viewerWins: 9, isCommissioner: false, draftDate: null, rosters: [{ id: 'r2' }] })
    expect(by.b).toMatchObject({ viewerTeamName: null, viewerWins: null, isCommissioner: true, draftDate: '2026-08-20T00:00:00.000Z', teamCount: 2, rosters: [{ id: 'r1' }, { id: 'r3' }] })
    // Only this viewer's: never another manager's team or role.
    expect(all.flat().find((read) => read.key === 'leagueTeam.findMany')!.args.where).toEqual({ claimedByUserId: VIEWER })
    expect(all.flat().find((read) => read.key === 'redraftLeagueMember.findMany')!.args.where).toEqual({ userId: VIEWER })
    // Nothing of the owner or the raw relations leaves with the row.
    for (const row of [by.a, by.b]) expect(Object.keys(row)).toEqual(expect.not.arrayContaining(['userId', 'teams', 'redraftMembers', 'leagueSettings']))
  })

  for (const [what, load] of [['list', () => getDashboardLeagueListForUser(VIEWER, count)], ['activity feed', () => getActivityLeaguesForUser(VIEWER)]] as const) {
    it(`🛑 the ${what} admits the leagues whose settings name the viewer by id, and never opens settings to find them`, async () => {
      db.raw = (sql) => (/\?\|/.test(sql) ? [{ id: 'granted' }] : [])
      const { rounds: all } = await rounds(load() as Promise<unknown>)
      const naming = all.flat().find((read) => read.key === '$queryRaw' && names(read))!
      // One look at the keys, then the three lists of the few leagues that have one.
      expect(naming.sql).toMatch(/WHERE settings::jsonb \?\| ARRAY\[/)
      for (const key of ['tournamentCoCommissionerIds', 'importCoCommissionerIds', 'importViewerIds']) {
        expect(naming.args.filter((value: unknown) => value === key)).toHaveLength(2)
      }
      expect(naming.args).toContain(JSON.stringify([VIEWER]))
      const where = JSON.stringify(all.flat().find((read) => read.key === 'league.findMany')!.args.where)
      expect(where).toContain('{"id":{"in":["granted"]}}')
      expect(where).not.toContain('settings')
    })
  }

  it('🛑 Core retries when any part of who-can-see-what fails; other lists carry on without it', async () => {
    const parts: Array<[string, () => void]> = [
      ['named leagues', () => { db.raw = (sql) => { if (/\?\|/.test(sql)) throw new Error('down'); return [] } }],
      ['viewer teams', () => { db.answers['leagueTeam.findMany'] = () => { throw new Error('down') } }],
      ['viewer roles', () => { db.answers['redraftLeagueMember.findMany'] = () => { throw new Error('down') } }],
    ]
    for (const [part, fail] of parts) {
      db.answers = { 'league.findMany': () => [league('a')] }
      db.raw = () => []
      fail()
      await expect(rounds(getDashboardLeagueListForUser(VIEWER, count)), part).rejects.toThrow('down')
      const { value } = await rounds(getDashboardLeagueListForUser(VIEWER))
      expect(value.leagues.map((l: any) => l.id), part).toEqual(['a'])
    }
  })
})

describe('the league list’s playoff order', () => {
  const isBrackets = (read: Read) => /playoffStructure/.test(read.sql)
  const isOdds = (read: Read) => /league_odds_snapshots/.test(read.sql)

  it('🛑 asks for the brackets at once and for the odds as soon as it has the leagues', async () => {
    db.answers['league.findMany'] = () => [league('a')]
    const { rounds: all } = await rounds(getLeagueListRanks(VIEWER, ['a']))
    expect(roundOf(all, isBrackets)).toBe(1)
    expect(roundOf(all, isOdds)).toBe(2)
    // Asked once each: starting early must not mean asking twice.
    for (const match of [isBrackets, isOdds, (read: Read) => read.key === 'league.findMany']) expect(all.flat().filter(match)).toHaveLength(1)
  })

  it('reads brackets for Sleeper leagues only, now that it asks before it knows the platforms', async () => {
    db.answers['league.findMany'] = () => [league('a')]
    const { rounds: all } = await rounds(getLeagueListRanks(VIEWER, ['a', 'b']))
    expect(all.flat().find(isBrackets)!.sql).toMatch(/lower\(l\.platform\) = 'sleeper'/)
  })
})
