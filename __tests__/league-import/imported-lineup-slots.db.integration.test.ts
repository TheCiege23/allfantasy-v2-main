// @vitest-environment node
/**
 * An imported league's season copy follows the lineup its platform sends, on the normal roster sync, against a
 * real PostgreSQL: the real sync entry point, the real query, the real rule, the real write.
 *
 * ⚠ WHY A DATABASE. Which rows are looked at, and which may be written, is decided in SQL. A stubbed query
 * passes whether or not a hosted league, an official league or an AllFantasy move is left alone.
 *
 * Same switch and same disposable database as other-sport-names.db.integration.test.ts. It empties tables.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_IMPORTED_SEASON_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/[a-z0-9]*(importedseason|yahoopaste)$/.test(target.pathname)) {
    throw new Error('The imported-lineup-slots test needs a disposable local importedseason database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { applySleeperScopeToLeague } from '@/lib/import-os/collector/applySleeperLeagueSync'
import { syncImportedLineupSlots } from '@/lib/import-os/collector/syncImportedLineupSlots'
import { redraftSlotChanges } from '@/lib/league-runtime/redraftSlotType'
import { makeSleeperNormalized, type FixtureRoster } from '../fantasy-os/fixtures/sleeperNormalizedFixture'

type Player = { playerId: string; slotType: string; position?: string; acquisitionType?: string; droppedAt?: Date }

const OFFICIAL = { switching: { official: { at: '2026-12-01T00:00:00.000Z', byUserId: 'importer' }, teams: {} } }
const lineup = (over: Partial<FixtureRoster>): FixtureRoster => ({ teamId: '1', managerId: 'm1', ...over })

/** The normal roster sync of one league, with this lineup as the platform's answer. */
const sync = (leagueId: string, ...rosters: FixtureRoster[]) =>
  applySleeperScopeToLeague({
    leagueId,
    scope: 'teams_rosters',
    normalized: makeSleeperNormalized({ leagueId: `src-${leagueId}`, season: 2026, rosters, rostersCoverage: 'partial' }),
  })

/** A league synced once with `first`, then given a season copy holding `players` for team 1. */
async function seed(id: string, first: FixtureRoster, players: Player[], over: { platform?: string; settings?: object } = {}) {
  await prisma.league.create({
    data: { id, userId: 'importer', platform: 'sleeper', platformLeagueId: `src-${id}`, sport: 'NFL', season: 2026, status: 'in_season' },
  })
  await sync(id, first)
  const season = await prisma.redraftSeason.create({ data: { leagueId: id, season: 2026, sport: 'NFL', status: 'in_season', totalWeeks: 14, playoffStartWeek: 15 } })
  const copy = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId: id, ownerId: 'm1', ownerName: 'Owner', teamName: 'Team' } })
  await prisma.roster.updateMany({ where: { leagueId: id }, data: { redraftRosterId: copy.id } })
  await prisma.redraftRosterPlayer.createMany({
    data: players.map((p) => ({ rosterId: copy.id, playerName: p.playerId, sport: 'NFL', position: 'RB', acquisitionType: 'imported', ...p })),
  })
  if (over.platform || over.settings) await prisma.league.update({ where: { id }, data: over })
}

const slots = async (leagueId: string) =>
  Object.fromEntries((await prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId } } })).map((p) => [p.playerId, p.slotType]))
/** PostgreSQL's own mark of the last write to each row: it moves on every UPDATE, even one that changes nothing. */
const lastWrite = async () =>
  Object.fromEntries((await prisma.$queryRaw<Array<{ id: string; at: string }>>`SELECT "playerId" AS id, xmin::text AS at FROM redraft_roster_players`).map((r) => [r.id, r.at]))
const moved = (notes: string[]) => notes.filter((n) => /moved \d+ player/.test(n))

/** Do something between the check and the write, which is where another session's save would land. */
function betweenReadAndWrite(act: () => Promise<unknown>) {
  const real = prisma.$queryRaw.bind(prisma)
  vi.spyOn(prisma, '$queryRaw').mockImplementationOnce((async (...args: Parameters<typeof real>) => {
    const found = await real(...args)
    await act()
    return found
  }) as never)
}

describe.skipIf(!enabled)("an imported league's season copy follows the platform's lineup", () => {
  beforeAll(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE leagues, league_teams, rosters, redraft_seasons, redraft_rosters, redraft_roster_players CASCADE',
    )
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    await prisma.appUser.upsert({
      where: { id: 'importer' },
      create: { id: 'importer', email: 'importer@example.test', username: 'importer' },
      update: {},
    })
  }, 180_000)
  // Everything these tests make hangs off a league. A TRUNCATE each time took ten seconds a test.
  beforeEach(async () => { await prisma.league.deleteMany() }, 60_000)
  afterEach(() => { vi.restoreAllMocks() })
  afterAll(async () => { await prisma.$disconnect() })

  const FIRST = lineup({ players: ['a', 'b', 'c', 'd', 'e'], starters: ['a', 'e'], reserve: ['c'], taxi: ['d'] })
  const STORED: Player[] = [
    { playerId: 'a', slotType: 'RB' }, { playerId: 'b', slotType: 'bench' }, { playerId: 'c', slotType: 'ir' },
    { playerId: 'd', slotType: 'taxi' }, { playerId: 'e', slotType: 'FLEX' },
  ]

  it('🛑 a manager who changes the lineup on the platform is followed by the next sync', async () => {
    await seed('league', FIRST, STORED)
    const before = await lastWrite()
    // a benched, b started, c back from injured reserve, d promoted into the lineup. e still starts.
    const out = await sync('league', lineup({ players: ['a', 'b', 'c', 'd', 'e'], starters: ['b', 'd', 'e'] }))
    expect(moved(out.notes)).toEqual(['teams_rosters: moved 4 player(s) to the slot the platform has them in'])
    expect(await slots('league')).toEqual({ a: 'bench', b: 'RB', c: 'bench', d: 'RB', e: 'FLEX' })
    // Only what moved is written: every write to this table also adds a permanent history row.
    const after = await lastWrite()
    expect(Object.keys(after).filter((id) => after[id] !== before[id]).sort()).toEqual(['a', 'b', 'c', 'd'])
    // And the way back, onto injured reserve and the taxi squad.
    await sync('league', FIRST)
    expect(await slots('league')).toEqual({ a: 'RB', b: 'bench', c: 'ir', d: 'taxi', e: 'FLEX' })
  })

  it('🛑 a sync where nobody moved writes nothing', async () => {
    await seed('league', FIRST, STORED)
    const before = await lastWrite()
    expect(moved((await sync('league', FIRST)).notes)).toEqual([])
    expect(await lastWrite()).toEqual(before)
  })

  it('🛑 the query finds exactly the rows the rule would change, for every stored slot and every list', async () => {
    const stored = ['QB', 'FLEX', 'starter', 'bench', 'BN', 'ir', 'reserve', 'IL', 'il_plus', 'NA', 'taxi', 'prospect', 'rights', 'minors', 'devy']
    const id = (slot: string, list: string) => `${slot}@${list}`
    const on = (list: string) => stored.map((slot) => id(slot, list))
    const first = lineup({
      players: ['starters', 'bench', 'ir', 'taxi'].flatMap(on), starters: on('starters'), reserve: on('ir'), taxi: on('taxi'),
    })
    // `nowhere` is on no list at all: retiring him is another step's job, so his slot must not move.
    await seed('league', first, ['starters', 'bench', 'ir', 'taxi', 'nowhere'].flatMap((list) => stored.map((slot) => ({ playerId: id(slot, list), slotType: slot }))))
    const roster = await prisma.roster.findFirstOrThrow({ where: { leagueId: 'league' } })
    const rows = await prisma.redraftRosterPlayer.findMany()
    const want = redraftSlotChanges(roster.playerData, rows)
    expect(want.length).toBeGreaterThan(30)
    expect(await syncImportedLineupSlots('league')).toBe(want.length)
    const expected = Object.fromEntries(rows.map((r) => [r.playerId, r.slotType]))
    for (const change of want) expected[change.playerId] = change.to
    expect(await slots('league')).toEqual(expected)
  })

  const WRONG: Player[] = [{ playerId: 'a', slotType: 'bench' }, { playerId: 'b', slotType: 'RB' }]
  const RIGHT = { a: 'RB', b: 'bench' }
  const TWO = lineup({ players: ['a', 'b'], starters: ['a'] })

  it.each([...NATIVE_PLATFORM_VALUES, ' AllFantasy '])('🛑 a league hosted here is left alone (%s)', async (platform) => {
    await seed('hosted', TWO, WRONG, { platform })
    expect(await syncImportedLineupSlots('hosted')).toBe(0)
    expect(await slots('hosted')).toEqual({ a: 'bench', b: 'RB' })
  })

  it('🛑 a league made official here is left alone, switched team or not; one that is only considering it is not', async () => {
    await seed('official', TWO, WRONG, { settings: OFFICIAL })
    expect(moved((await sync('official', TWO)).notes)).toEqual([])
    expect(await slots('official')).toEqual({ a: 'bench', b: 'RB' })
    await seed('undecided', TWO, WRONG, { settings: { switching: { official: null, teams: {} } } })
    expect(await syncImportedLineupSlots('undecided')).toBe(2)
    expect(await slots('undecided')).toEqual(RIGHT)
  })

  it('🛑 a row an AllFantasy move wrote is left alone, and so is a dropped one', async () => {
    const listed = ['waiver', 'trade', 'drafted', 'keeper']
    await seed('league', lineup({ players: ['a', 'gone', ...listed], starters: ['a', 'gone', ...listed] }), [
      { playerId: 'a', slotType: 'bench' },
      { playerId: 'gone', slotType: 'bench', droppedAt: new Date() },
      ...listed.map((acquisitionType) => ({ playerId: acquisitionType, slotType: 'bench', acquisitionType })),
    ])
    expect(await syncImportedLineupSlots('league')).toBe(1)
    expect(await slots('league')).toEqual({ a: 'RB', gone: 'bench', waiver: 'bench', trade: 'bench', drafted: 'bench', keeper: 'bench' })
  })

  it('🛑 no starters listed is "we never learned"; empty starting slots are a real answer', async () => {
    await seed('league', TWO, [{ playerId: 'a', slotType: 'RB' }, { playerId: 'b', slotType: 'bench' }])
    await sync('league', lineup({ players: ['a', 'b'], starters: [] }))
    expect(await slots('league')).toEqual(RIGHT)
    await sync('league', lineup({ players: ['a', 'b'], starters: ['0', '0'] }))
    expect(await slots('league')).toEqual({ a: 'bench', b: 'bench' })
  })

  it('a roster stored without a lineup is left alone', async () => {
    await seed('league', TWO, WRONG)
    for (const playerData of [{}, { players: ['a', 'b'] }, { starters: ['a'], lineup_sections: [] }, { starters: 'a', lineup_sections: { starters: ['a'] } }]) {
      await prisma.roster.updateMany({ data: { playerData } })
      expect(await syncImportedLineupSlots('league')).toBe(0)
    }
    expect(await slots('league')).toEqual({ a: 'bench', b: 'RB' })
  })

  it('only the league being synced is touched', async () => {
    await seed('one', TWO, WRONG)
    await seed('two', TWO, WRONG)
    await sync('one', TWO)
    expect(await slots('one')).toEqual(RIGHT)
    expect(await slots('two')).toEqual({ a: 'bench', b: 'RB' })
  })

  const team = { roster: { leagueId: 'league' } }
  it.each([
    ['his slot was changed', () => prisma.redraftRosterPlayer.updateMany({ where: { ...team, playerId: 'a' }, data: { slotType: 'taxi' } }), { a: 'taxi', b: 'bench' }],
    ['he was dropped', () => prisma.redraftRosterPlayer.updateMany({ where: { ...team, playerId: 'a' }, data: { droppedAt: new Date() } }), { a: 'bench', b: 'bench' }],
    ['the row became an AllFantasy one', () => prisma.redraftRosterPlayer.updateMany({ where: { ...team, playerId: 'a' }, data: { acquisitionType: 'drafted' } }), { a: 'bench', b: 'bench' }],
    ['the league moved to AllFantasy', () => prisma.league.update({ where: { id: 'league' }, data: { platform: 'allfantasy' } }), { a: 'bench', b: 'RB' }],
    ['the league was made official', () => prisma.league.update({ where: { id: 'league' }, data: { settings: OFFICIAL } }), { a: 'bench', b: 'RB' }],
  ])('🛑 between the check and the write, %s: it is not overwritten', async (_what, act, expected) => {
    await seed('league', TWO, WRONG)
    betweenReadAndWrite(act)
    await syncImportedLineupSlots('league')
    expect(await slots('league')).toEqual(expected)
  })

  it('a row another session is writing is skipped, not waited for, and the next sync gets it', async () => {
    await seed('league', TWO, WRONG)
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM redraft_roster_players WHERE "playerId" = 'a' FOR UPDATE`
      expect(await syncImportedLineupSlots('league')).toBe(1)
    }, { timeout: 10_000 })
    expect(await slots('league')).toEqual({ a: 'bench', b: 'bench' })
    expect(await syncImportedLineupSlots('league')).toBe(1)
    expect(await slots('league')).toEqual(RIGHT)
  })

  it('🛑 a failure here never costs the roster sync', async () => {
    await seed('league', TWO, WRONG)
    const real = prisma.$queryRaw.bind(prisma)
    vi.spyOn(prisma, '$queryRaw').mockImplementation(((...args: Parameters<typeof real>) =>
      String(args[0]).includes('unconfirmed') ? Promise.reject(new Error('database busy')) : real(...args)) as never)
    const out = await sync('league', lineup({ players: ['a', 'b', 'new'], starters: ['b'], wins: 7 }))
    expect(out.notes).toContain('teams_rosters: lineup slot sync failed — database busy')
    expect((await prisma.roster.findFirstOrThrow({ where: { leagueId: 'league' } })).playerData).toMatchObject({ players: ['a', 'b', 'new'], starters: ['b'] })
    expect((await prisma.leagueTeam.findFirstOrThrow({ where: { leagueId: 'league' } })).wins).toBe(7)
  })
})
