// @vitest-environment node
/**
 * Season roster rows named after another sport's player are found and corrected by the normal after-sync
 * pass, against a real PostgreSQL: the real discovery query, the real rule, the real writes.
 *
 * ⚠ WHY A DATABASE. The rows are right about everything the old discovery counted (the row exists, its player
 * is on the roster), so a league where nobody moves was never visited. Whether it is now is a question
 * for the query, and a stubbed discovery passes either way.
 *
 * Same switch and same disposable database as missing-season.db.integration.test.ts. It empties tables.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_IMPORTED_SEASON_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/[a-z0-9]*(importedseason|yahoopaste)$/.test(target.pathname)) {
    throw new Error('The other-sport-names test needs a disposable local importedseason database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { refreshRedraftRosterPlayersAfterSync } from '@/lib/import-os/collector/refreshRedraftRosterPlayersAfterSync'

const NBA = { a: ['1945', 'Trae Young', 'PG', 'ATL'], b: ['8000', 'Walker Kessler', 'C', 'UTA'] } as const
const NFL = { a: ['1945', 'Chris Boswell', 'K', 'PIT'], b: ['8000', 'Bailey Zappe', 'QB', 'NE'] } as const
type Who = readonly [string, string, string, string]
const metadata = (...who: Who[]) => Object.fromEntries(who.map(([id, name, position, team]) => [id, { name, position, team }]))

type Seed = { sport?: 'NBA' | 'NFL'; platform?: string; settings?: object; rows?: Who[]; list?: Who[]; acquisitionType?: string; slotType?: string }

/** One team whose season roster already holds its two players, under whatever names `rows` gives them. */
async function seed(id: string, over: Seed = {}) {
  const sport = over.sport ?? 'NBA'
  await prisma.league.create({
    data: { id, userId: 'importer', platform: over.platform ?? 'sleeper', platformLeagueId: `src-${id}`, sport, season: 2026, status: 'in_season', settings: over.settings },
  })
  await prisma.leagueTeam.create({
    data: { leagueId: id, externalId: '1', ownerName: 'Owner', teamName: 'Team', platformUserId: `mgr-${id}`, wins: 1, losses: 1, pointsFor: 100, lifecycleState: 'CURRENT' },
  })
  const season = await prisma.redraftSeason.create({ data: { leagueId: id, season: 2026, sport, status: 'in_season', totalWeeks: 20, playoffStartWeek: 17 } })
  const roster = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId: id, ownerId: `mgr-${id}`, ownerName: 'Owner', teamName: 'Team', wins: 1, losses: 1, pointsFor: 100 } })
  for (const [playerId, playerName, position, team] of over.rows ?? [NFL.a, NFL.b]) {
    await prisma.redraftRosterPlayer.create({
      data: { rosterId: roster.id, playerId, playerName, position, team, sport, slotType: over.slotType ?? 'bench', acquisitionType: over.acquisitionType ?? 'imported' },
    })
  }
  await prisma.roster.create({
    data: {
      leagueId: id, platformUserId: `mgr-${id}`, redraftRosterId: roster.id,
      playerData: {
        source_provider: 'sleeper', source_team_id: '1', players: ['1945', '8000'], starters: ['1945'],
        player_metadata: metadata(...(over.list ?? [NBA.a, NBA.b])),
        import: { sourceTeamId: '1', sourceManagerId: `mgr-${id}` },
      },
    },
  })
}

const pass = () => refreshRedraftRosterPlayersAfterSync({ results: [], maxLeagues: 20, budgetMs: 60_000 })
const names = async (leagueId: string) =>
  (await prisma.redraftRosterPlayer.findMany({ where: { roster: { leagueId }, droppedAt: null }, orderBy: { playerId: 'asc' } }))
    .map((p) => [p.playerName, p.position, p.team, p.slotType])

const RIGHT = [['Trae Young', 'PG', 'ATL', 'PG'], ['Walker Kessler', 'C', 'UTA', 'bench']]
const WRONG = [['Chris Boswell', 'K', 'PIT', 'bench'], ['Bailey Zappe', 'QB', 'NE', 'bench']]

describe.skipIf(!enabled)("season roster rows named after another sport's player", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE leagues, league_teams, rosters, redraft_seasons, redraft_rosters, redraft_roster_players CASCADE',
    )
    await prisma.sportsPlayer.deleteMany()
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    await prisma.appUser.upsert({
      where: { id: 'importer' },
      create: { id: 'importer', email: 'importer@example.test', username: 'importer' },
      update: {},
    })
    for (const [sport, people] of [['NBA', NBA], ['NFL', NFL]] as const) {
      for (const [sleeperId, name, position, team] of Object.values(people)) {
        await prisma.sportsPlayer.create({
          data: { sport, externalId: `sleeper:${sleeperId}`, sleeperId, name, position, team, source: 'sleeper', expiresAt: new Date(Date.now() + 86_400_000) },
        })
      }
    }
  }, 60_000)
  afterAll(async () => { await prisma.$disconnect() })

  it('🛑 a league where nobody moved is found, corrected, and then left alone', async () => {
    await seed('quiet')
    expect(await names('quiet')).toEqual(WRONG)
    expect(await pass()).toMatchObject({
      discoveryError: null, errors: [], needingWork: 1, misnamedRows: 2, carriedOver: 1, refreshed: 1,
      playersRepaired: 2, playersCreated: 0, playersDropped: 0,
    })
    expect(await names('quiet')).toEqual(RIGHT)
    // It must stop matching, or it would take a slot from another league on every run for good.
    expect(await pass()).toMatchObject({ needingWork: 0, misnamedRows: 0, refreshed: 0 })
  })

  it('🛑 is corrected, and stops matching, even while its own name list is still the football one', async () => {
    await seed('oldList', { list: [NFL.a, NFL.b] })
    expect(await pass()).toMatchObject({ misnamedRows: 2, playersRepaired: 2 })
    expect(await names('oldList')).toEqual(RIGHT)
    expect(await pass()).toMatchObject({ needingWork: 0, misnamedRows: 0 })
  })

  it('the league with the most wrong names goes first', async () => {
    await seed('one', { rows: [NFL.a, NBA.b] })
    await seed('two')
    const first = await refreshRedraftRosterPlayersAfterSync({ results: [], maxLeagues: 1, budgetMs: 60_000 })
    expect(first).toMatchObject({ misnamedRows: 3, refreshed: 1, deferred: 1, playersRepaired: 2 })
    expect(await names('two')).toEqual(RIGHT)
  })

  it('🛑 rows that are not this damage are neither listed nor changed', async () => {
    const official = { at: '2026-12-01T00:00:00.000Z', byUserId: 'importer' }
    await seed('right', { rows: [NBA.a, NBA.b], slotType: 'UTIL' })
    await seed('football', { sport: 'NFL', list: [NFL.a, NFL.b] })
    await seed('hosted', { platform: 'allfantasy' })
    await seed('official', { settings: { switching: { official, teams: {} } } })
    await seed('byHand', { rows: [['1945', 'Ice Trae', 'SG', 'ATL'], NBA.b] })
    await seed('moved', { acquisitionType: 'waiver' })
    // The same number and the same name in both sports: he is the right player.
    await prisma.sportsPlayer.updateMany({ where: { sport: 'NFL', sleeperId: '8000' }, data: { name: 'Walker Kessler' } })
    expect(await pass()).toMatchObject({ discoveryError: null, needingWork: 0, misnamedRows: 0, refreshed: 0, playersRepaired: 0 })
    expect(await names('right')).toEqual([['Trae Young', 'PG', 'ATL', 'UTIL'], ['Walker Kessler', 'C', 'UTA', 'UTIL']])
    for (const id of ['football', 'hosted', 'official', 'moved']) expect(await names(id)).toEqual(WRONG)
    expect((await names('byHand'))[0]).toEqual(['Ice Trae', 'SG', 'ATL', 'bench'])
  })
})
