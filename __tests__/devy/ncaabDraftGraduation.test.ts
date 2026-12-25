// @vitest-environment node
/**
 * NBA draft graduation for college basketball prospects (lib/devy/ncaabDraftGraduation.ts), and the two things
 * that would have undone it: the football classifier rewriting basketball rows, and the catalog not offering NBA.
 * In-memory database: no network, no Postgres.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { draftedProspectsFromStoredDrafts, markNcaabDraftedProspects, markNcaabUndraftedSignings } from '@/lib/devy/ncaabDraftGraduation'
import { espnProRosterKey } from '@/lib/espn/proRosterSnapshot'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 as CATALOG } from '@/lib/league-creation/options-catalog-seed-data'

const pick = (collegeAthleteId: string, overall: number, nflTeam = 'Spurs') => ({ collegeAthleteId, name: `P${collegeAthleteId}`, position: 'G', collegeTeam: 'Duke', nflTeam, round: overall <= 30 ? 1 : 2, pick: ((overall - 1) % 30) + 1, overall })
const draft = (year: number, picks: unknown[]) => ({ data: { year, fetchedAt: 'x', picks, unlinked: [] } })

describe('draftedProspectsFromStoredDrafts', () => {
  it('keys each college pick by prospect row id, by ESPN id only', () => {
    const map = draftedProspectsFromStoredDrafts([draft(2026, [pick('101', 1), pick('102', 31, ' ')])])
    expect(map.get('espn:ncaab:101')).toEqual({ year: 2026, round: 1, pick: 1, team: 'Spurs' })
    expect(map.get('espn:ncaab:102')).toEqual({ year: 2026, round: 2, pick: 1, team: null })
  })

  it('skips a pick with no usable id and a row that is not a stored draft', () => {
    const map = draftedProspectsFromStoredDrafts([draft(2026, [pick('', 3), pick('abc', 4), { name: 'no id' }]), { data: null }, { data: { picks: 'x' } }])
    expect(map.size).toBe(0)
  })

  it('a player in two stored drafts keeps the later one, whatever order the rows arrive in', () => {
    const map = draftedProspectsFromStoredDrafts([draft(2026, [pick('7', 40)]), draft(2025, [pick('7', 55)])])
    expect(map.get('espn:ncaab:7')?.year).toBe(2026)
  })
})

describe('markNcaabDraftedProspects', () => {
  const now = new Date('2026-06-27T12:00:00Z')
  type Row = { id: string; sport: string; source: string; lastRosterYear: number | null; draftStatus: string; draftYear: number | null; devyEligible: boolean; league: string; graduatedToNFL: boolean; nflDraftRound?: number; nflDraftPick?: number; nflTeam?: string | null }
  const row = (espnId: string, over: Partial<Row> = {}): Row => ({ id: `espn:ncaab:${espnId}`, sport: 'NCAAB', source: 'espn_ncaab_roster', lastRosterYear: 2026, draftStatus: 'college', draftYear: null, devyEligible: true, league: 'NCAA', graduatedToNFL: false, ...over })

  function db(rows: Row[], drafts = [draft(2026, [pick('101', 1), pick('102', 31), pick('103', 9), pick('104', 12), pick('999', 50)])]) {
    const writes: string[] = []
    return {
      rows, writes,
      sportsDataCache: { findMany: async ({ where }: { where: { cacheKey: { startsWith: string } } }) => (where.cacheKey.startsWith === 'cbbd:draft-picks:v1:' ? drafts : []) },
      devyPlayer: {
        findMany: async ({ where }: { where: { id: { in: string[] }; sport: string; source: string } }) => rows.filter((r) => where.id.in.includes(r.id) && r.sport === where.sport && r.source === where.source).map((r) => ({ ...r })),
        updateMany: async ({ where, data }: { where: { id: string; sport: string; source: string }; data: Partial<Row> }) => {
          const hit = rows.filter((r) => r.id === where.id && r.sport === where.sport && r.source === where.source)
          for (const r of hit) Object.assign(r, data)
          writes.push(where.id)
          return { count: hit.length }
        },
      },
    }
  }

  it('marks a drafted prospect in the state the rights lifecycle reads for basketball', async () => {
    const d = db([row('101')])
    const r = await markNcaabDraftedProspects(d as never, { now })
    expect(r).toEqual({ picks: 5, inPool: 1, stillInCollege: 0, alreadyMarked: 0, marked: 1, complete: true })
    // The predicate in DevyLifecycleAutomation.syncDraftedStatus for NBA: draftYear, not eligible, drafted, graduatedToNFL false.
    expect(d.rows[0]).toMatchObject({ draftStatus: 'drafted', draftYear: 2026, devyEligible: false, graduatedToNFL: false, league: 'NBA', nflDraftRound: 1, nflDraftPick: 1, nflTeam: 'Spurs' })
  })

  it('leaves a drafted player who is on a later college roster as a college prospect', async () => {
    const d = db([row('102', { lastRosterYear: 2027 })])
    const r = await markNcaabDraftedProspects(d as never, { now })
    expect(r).toMatchObject({ inPool: 1, stillInCollege: 1, marked: 0 })
    expect(d.rows[0]).toMatchObject({ draftStatus: 'college', devyEligible: true, league: 'NCAA' })
  })

  it('touches only rows the ESPN roster source owns, and never a football row', async () => {
    const d = db([row('103', { source: 'ncaab_stats' }), row('104', { sport: 'NCAAF' })])
    const r = await markNcaabDraftedProspects(d as never, { now })
    expect(r).toMatchObject({ inPool: 0, marked: 0 })
    expect(d.writes).toHaveLength(0)
  })

  it('writes nothing the second time, on a dry run, or past its deadline', async () => {
    const d = db([row('101'), row('103')])
    expect((await markNcaabDraftedProspects(d as never, { now })).marked).toBe(2)
    expect(await markNcaabDraftedProspects(d as never, { now })).toMatchObject({ alreadyMarked: 2, marked: 0 })
    expect(d.writes).toHaveLength(2)

    const dry = db([row('101')])
    expect(await markNcaabDraftedProspects(dry as never, { now, dryRun: true })).toMatchObject({ marked: 1 })
    expect(dry.writes).toHaveLength(0)

    const late = db([row('101')])
    expect(await markNcaabDraftedProspects(late as never, { now, deadlineAt: Date.now() - 1 })).toMatchObject({ marked: 0, complete: false })
    expect(late.rows[0].draftStatus).toBe('college')
  })

  it('does nothing when no draft is stored', async () => {
    const d = db([row('101')], [])
    expect(await markNcaabDraftedProspects(d as never, { now })).toEqual({ picks: 0, inPool: 0, stillInCollege: 0, alreadyMarked: 0, marked: 0, complete: true })
  })
})

describe('markNcaabUndraftedSignings', () => {
  const now = new Date('2026-10-20T12:00:00Z')
  const soon = new Date('2026-11-01T00:00:00Z')
  type Row = Record<string, unknown> & { id: string }
  const prospect = (over: Record<string, unknown> = {}): Row => ({ id: 'espn:ncaab:501', name: 'Sam Rivers', sport: 'NCAAB', source: 'espn_ncaab_roster', lastRosterYear: 2026, draftStatus: 'college', draftYear: null, devyEligible: true, league: 'NCAA', graduatedToNFL: false, ...over })
  const team = (id: string, abbreviation: string, athletes: unknown[], over: { sport?: 'NBA' | 'NHL'; expiresAt?: Date; observedAt?: string } = {}) => ({
    cacheKey: espnProRosterKey(over.sport ?? 'NBA', id), expiresAt: over.expiresAt ?? soon,
    data: { sport: over.sport ?? 'NBA', teamId: id, team: abbreviation, seasonYear: 2027, observedAt: over.observedAt ?? '2026-10-19T00:00:00.000Z', athletes },
  })
  const listed = (id = '501', fullName = 'Sam Rivers') => ({ id, fullName, jersey: '30', headshotUrl: null })
  const drafts = (...picks: unknown[]) => [{ cacheKey: 'cbbd:draft-picks:v1:2026', expiresAt: soon, ...draft(2026, picks) }]

  /** Answers the real `where` clauses. */
  function world(rows: Row[], cache: Array<{ cacheKey: string; expiresAt: Date; data: unknown }>) {
    const fits = (r: Row, where: Record<string, any>) => Object.entries(where).every(([k, v]) => (v && typeof v === 'object' ? v.in.includes(r[k]) : r[k] === v))
    return {
      rows,
      sportsDataCache: { findMany: async ({ where }: any) => cache.filter((c) => c.cacheKey.startsWith(where.cacheKey.startsWith) && (!where.expiresAt || c.expiresAt > where.expiresAt.gt)) },
      devyPlayer: {
        findMany: async ({ where }: any) => rows.filter((r) => fits(r, where)).map((r) => ({ ...r })),
        updateMany: async ({ where, data }: any) => {
          const hit = rows.filter((r) => fits(r, where))
          for (const r of hit) Object.assign(r, data)
          return { count: hit.length }
        },
      },
    }
  }
  const run = (db: ReturnType<typeof world>, over: object = {}) => markNcaabUndraftedSignings(db as never, { now, ...over })

  it('marks a prospect nobody drafted who is on an NBA roster, without calling him drafted', async () => {
    const db = world([prospect()], [...drafts(pick('999', 1)), team('24', 'SA', [listed('501', 'Sam Rivers Jr.'), listed('77', 'A Veteran')])])
    expect(await run(db)).toEqual({ onRosters: 2, inPool: 1, stillInCollege: 0, nameDiffers: 0, marked: 1, complete: true })
    expect(db.rows[0]).toMatchObject({ draftStatus: 'nba_active', draftYear: null, devyEligible: false, league: 'NBA', nflTeam: 'SA', graduatedToNFL: false, statusUpdatedAt: now })
    // Once is enough.
    expect(await run(db)).toMatchObject({ inPool: 0, marked: 0 })
  })

  const nbaRoster = [team('24', 'SA', [listed()])]
  it.each([
    ['he is on a college roster for a season whose draft has not happened', [prospect({ lastRosterYear: 2027 })], nbaRoster, { stillInCollege: 1 }],
    ['we do not know his last college season', [prospect({ lastRosterYear: null })], nbaRoster, { stillInCollege: 1 }],
    ['the id is on a man with another name', [prospect({ name: 'Tyler Brooks' })], nbaRoster, { nameDiffers: 1 }],
    ['no NBA roster lists him', [prospect()], [team('24', 'SA', [listed('502')])], { inPool: 0 }],
    ['only a hockey roster has that number', [prospect()], [team('24', 'SA', [listed()], { sport: 'NHL' })], { onRosters: 0 }],
    ['the roster was last read too long ago', [prospect()], [team('24', 'SA', [listed()], { expiresAt: new Date('2026-10-01T00:00:00Z') })], { onRosters: 0 }],
    ['the ESPN roster source does not own his row', [prospect({ source: 'ncaab_stats' })], nbaRoster, { inPool: 0 }],
    ['he is already marked drafted', [prospect({ draftStatus: 'drafted', draftYear: 2026, devyEligible: false })], nbaRoster, { inPool: 0 }],
  ])('leaves him alone when %s', async (_why, rows, rosters, seen) => {
    const db = world(rows, [...drafts(pick('999', 1)), ...rosters])
    const before = structuredClone(db.rows)
    expect(await run(db)).toMatchObject({ ...seen, marked: 0 })
    expect(db.rows).toEqual(before)
  })

  it.each([['no draft is stored', []], ['the stored draft has no picks yet', drafts()]])('does nothing while %s: nobody has gone undrafted', async (_why, stored) => {
    const db = world([prospect()], [...stored, ...nbaRoster])
    expect(await run(db)).toMatchObject({ marked: 0, complete: true })
    expect(db.rows[0].devyEligible).toBe(true)
  })

  it('takes a traded player from the roster read last', async () => {
    const db = world([prospect()], [...drafts(pick('999', 1)), team('24', 'SA', [listed()], { observedAt: '2026-10-19T00:00:00.000Z' }), team('1', 'ATL', [listed()], { observedAt: '2026-10-18T00:00:00.000Z' })])
    await run(db)
    expect(db.rows[0].nflTeam).toBe('SA')
  })

  it('writes nothing on a dry run or past its deadline', async () => {
    const db = world([prospect()], [...drafts(pick('999', 1)), ...nbaRoster])
    expect(await run(db, { dryRun: true })).toMatchObject({ marked: 1 })
    expect(await run(db, { deadlineAt: Date.now() - 1 })).toMatchObject({ marked: 0, complete: false })
    expect(db.rows[0].draftStatus).toBe('college')
  })

  it('a pick that is linked to him later makes him drafted', async () => {
    const cache = [...drafts(pick('999', 1)), ...nbaRoster]
    const db = world([prospect()], cache)
    await run(db)
    cache[0] = drafts(pick('501', 40))[0]!
    expect(await markNcaabDraftedProspects(db as never, { now })).toMatchObject({ marked: 1 })
    expect(db.rows[0]).toMatchObject({ draftStatus: 'drafted', draftYear: 2026, devyEligible: false })
  })
})

describe('what would undo a basketball graduation', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

  it('the football classifier does not read basketball rows', () => {
    // It decides from CFB rosters, so it rewrote every NCAAB row to college / devy-eligible each day.
    expect(read('lib/devy-classification.ts')).toMatch(/^\s*const allDevyPlayers = await prisma\.devyPlayer\.findMany\(\{ where: \{ sport: \{ not: 'NCAAB' \} \} \}\)/m)
  })

  it('the commissioner sync reads the league sport instead of assuming football', () => {
    expect(read('app/api/leagues/[leagueId]/devy/admin/automation/route.ts')).toMatch(/^\s*const sport: 'NFL' \| 'NBA' = .*leagueSport === 'NBA' \? 'NBA' : 'NFL'/m)
  })
})

describe('Devy on NBA in the create catalog', () => {
  it('is offered, with a scoring preset and team counts within the real league', () => {
    expect(CATALOG.allowedSportsByConcept.devy).toEqual(['NFL', 'NCAAF', 'NBA'])
    expect(CATALOG.allowedScoringPresetsByConceptSport.devy?.NBA).toEqual(['nba_points'])
    const counts = CATALOG.teamCountOptionsByConceptSport.devy?.NBA ?? []
    expect(counts.length).toBeGreaterThan(0)
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(8)
    expect(Math.max(...counts)).toBeLessThanOrEqual(30)
  })

  it('is still not offered where there is no prospect pool', () => {
    for (const sport of ['NCAAB', 'MLB', 'NHL', 'SOCCER']) expect(CATALOG.allowedSportsByConcept.devy).not.toContain(sport)
  })
})
