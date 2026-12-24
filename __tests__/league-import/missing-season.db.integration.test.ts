// @vitest-environment node
/**
 * An imported league that never got a season gets one from the after-sync pass, against a real PostgreSQL:
 * the real discovery query, season creator, roster links and player projection.
 *
 * ⚠ WHY A DATABASE. Seven production leagues had no `RedraftSeason` (2026-12-24) because the query that
 * lists leagues needing work could not name them. A test with a stubbed discovery passes either way, and
 * so does one that reads the query as text. Nothing is stubbed here.
 *
 * Runs only when RUN_IMPORTED_SEASON_DB=1 and DATABASE_URL is a local, disposable database whose name ends
 * in `importedseason` or `yahoopaste` (.github/workflows/yahoo-paste-live-db.yml). It empties tables.
 *
 *   createdb importedseason
 *   export DATABASE_URL=postgresql://…@127.0.0.1:5432/importedseason DIRECT_URL=$DATABASE_URL
 *   node scripts/prisma-cli-guard.cjs db push --skip-generate
 *   RUN_IMPORTED_SEASON_DB=1 npx vitest run __tests__/league-import/missing-season.db.integration.test.ts
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_IMPORTED_SEASON_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/[a-z0-9]*(importedseason|yahoopaste)$/.test(target.pathname)) {
    throw new Error('The missing-season test needs a disposable local importedseason database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { refreshRedraftRosterPlayersAfterSync } from '@/lib/import-os/collector/refreshRedraftRosterPlayersAfterSync'

type Seed = {
  platform?: string
  sport?: 'NFL' | 'NHL' | 'NCAAB' | 'SOCCER'
  season?: number
  status?: string
  settings?: object
  minutesOld?: number
  teams?: number
  /** Teams that have left the league, on top of `teams`. They keep a team row and no roster. */
  archived?: number
  playersEach?: number
  playoffStartWeek?: number | null
}

/** As an import leaves it before the season step: the league, its teams and their rosters. */
async function seed(id: string, over: Seed = {}) {
  const teams = over.teams ?? 3
  await prisma.league.create({
    data: {
      id, userId: 'importer', platform: over.platform ?? 'sleeper', platformLeagueId: `src-${id}`, sport: over.sport ?? 'NFL',
      season: over.season ?? 2026, status: over.status ?? 'in_season', settings: over.settings,
      playoffStartWeek: over.playoffStartWeek === undefined ? 15 : over.playoffStartWeek,
      createdAt: new Date(Date.now() - (over.minutesOld ?? 24 * 60) * 60_000),
    },
  })
  for (let n = 1; n <= teams + (over.archived ?? 0); n++) {
    const left = n > teams
    await prisma.leagueTeam.create({
      data: {
        leagueId: id, externalId: String(n), ownerName: `Owner ${n}`, teamName: `Team ${n}`, platformUserId: `mgr-${id}-${n}`,
        wins: n, losses: 10 - n, pointsFor: 100 * n, currentRank: n, lifecycleState: left ? 'ARCHIVED' : 'CURRENT',
      },
    })
    if (left) continue
    const players = Array.from({ length: over.playersEach ?? 2 }, (_, i) => `${n}0${i}`)
    await prisma.roster.create({
      data: {
        leagueId: id, platformUserId: `mgr-${id}-${n}`,
        playerData: { players, starters: players.slice(0, 1), source_team_id: String(n), import: { sourceTeamId: String(n), sourceManagerId: `mgr-${id}-${n}` } },
      },
    })
  }
}

const pass = () => refreshRedraftRosterPlayersAfterSync({ results: [], maxLeagues: 20, budgetMs: 60_000 })
const seasons = (leagueId: string) =>
  prisma.redraftSeason.findMany({
    where: { leagueId },
    select: { season: true, status: true, currentWeek: true, totalWeeks: true, playoffStartWeek: true },
  })

/** Each current team, with what its season roster says and holds. */
async function picture(leagueId: string) {
  const rosters = await prisma.roster.findMany({ where: { leagueId }, orderBy: { platformUserId: 'asc' } })
  return Promise.all(rosters.map(async (r) => {
    const row = r.redraftRosterId
      ? await prisma.redraftRoster.findUnique({ where: { id: r.redraftRosterId }, include: { players: { where: { droppedAt: null } } } })
      : null
    return row && { team: row.teamName, record: `${row.wins}-${row.losses}`, players: row.players.map((p) => p.playerId).sort() }
  }))
}
const everyTeam = (count: number) =>
  Array.from({ length: count }, (_, i) => i + 1).map((n) => ({ team: `Team ${n}`, record: `${n}-${10 - n}`, players: [`${n}00`, `${n}01`] }))

describe.skipIf(!enabled)('an imported league with no season', () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE leagues, league_teams, rosters, redraft_seasons, redraft_rosters, redraft_roster_players CASCADE',
    )
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    await prisma.appUser.upsert({
      where: { id: 'importer' },
      create: { id: 'importer', email: 'importer@example.test', username: 'importer' },
      update: {},
    })
  })
  afterAll(async () => { await prisma.$disconnect() })

  it('🛑 gets its season, every team, their records and their players, though nothing changed this sync', async () => {
    await seed('old')
    const out = await pass()
    expect(out).toMatchObject({
      discoveryError: null, errors: [], needingWork: 1, unlinkedOnly: 1, refreshed: 1, seasonsCreated: 1, playersCreated: 6,
    })
    expect(await seasons('old')).toEqual([{ season: 2026, status: 'in_season', currentWeek: 1, totalWeeks: 14, playoffStartWeek: 15 }])
    expect(await picture('old')).toEqual(everyTeam(3))
  })

  it('🛑 and the next pass has nothing left to do', async () => {
    await seed('old')
    await pass()
    expect(await pass()).toMatchObject({ discoveryError: null, needingWork: 0, refreshed: 0, seasonsCreated: 0 })
    expect(await seasons('old')).toHaveLength(1)
    expect(await prisma.redraftRoster.count()).toBe(3)
  })

  it('🛑 a team that has left the league gets no season roster', async () => {
    await seed('hockey', { platform: 'fantrax', sport: 'NHL', teams: 3, archived: 3 })
    expect(await pass()).toMatchObject({ seasonsCreated: 1, errors: [] })
    expect(await picture('hockey')).toEqual(everyTeam(3))
    expect(await prisma.redraftRoster.count({ where: { leagueId: 'hockey' } })).toBe(3)
    expect(await pass()).toMatchObject({ needingWork: 0 })
  })

  it('a Fantrax college basketball league is put on its own calendar, at its own week', async () => {
    await seed('hoops', {
      platform: 'fantrax', sport: 'NCAAB', settings: { current_week: 7, fantrax_settings: { lastPeriod: 18, firstPlayoffPeriod: 14 } },
    })
    expect(await pass()).toMatchObject({ seasonsCreated: 1, errors: [] })
    expect(await seasons('hoops')).toEqual([{ season: 2026, status: 'in_season', currentWeek: 7, totalWeeks: 18, playoffStartWeek: 14 }])
    expect(await picture('hoops')).toEqual(everyTeam(3))
  })

  it('a renewed league for next season gets one too, before anybody has been drafted', async () => {
    await seed('renewed', { season: 2027, status: 'pre_draft', playersEach: 0, playoffStartWeek: null })
    expect(await pass()).toMatchObject({ seasonsCreated: 1, playersCreated: 0, errors: [] })
    expect(await seasons('renewed')).toMatchObject([{ season: 2027 }])
    expect((await picture('renewed')).map((t) => t?.team)).toEqual(['Team 1', 'Team 2', 'Team 3'])
    expect(await pass()).toMatchObject({ needingWork: 0 })
  })

  it('🛑 two passes at once make one season and one roster per team, and neither reports an error', async () => {
    await seed('old', { teams: 12 })
    const both = await Promise.all([pass(), pass()])
    expect(both.map((r) => r.errors)).toEqual([[], []])
    await pass()
    expect(await seasons('old')).toHaveLength(1)
    expect(await prisma.redraftRoster.count()).toBe(12)
    expect(await prisma.redraftRosterPlayer.count({ where: { droppedAt: null } })).toBe(24)
    expect(await pass()).toMatchObject({ needingWork: 0 })
  })

  it.each<[string, Seed]>([
    ['is still being imported', { minutesOld: 5 }],
    ['is native: its own engines make its season', { platform: 'manual' }],
    ['is official on AllFantasy', { settings: { switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'c' }, teams: {} } } }],
    ['plays a sport no season is made for', { sport: 'SOCCER' }],
    ['has only teams that left', { teams: 0, archived: 2 }],
  ])('🛑 leaves a league alone when it %s', async (_label, over) => {
    await seed('other', over)
    expect(await pass()).toMatchObject({ discoveryError: null, needingWork: 0, seasonsCreated: 0 })
    expect(await seasons('other')).toEqual([])
  })

  it('🛑 leaves a league with an earlier season alone', async () => {
    await seed('rolled')
    await prisma.redraftSeason.create({ data: { leagueId: 'rolled', sport: 'NFL', season: 2025, status: 'complete', totalWeeks: 14, playoffStartWeek: 15 } })
    expect(await pass()).toMatchObject({ discoveryError: null, needingWork: 0, seasonsCreated: 0 })
    expect(await seasons('rolled')).toMatchObject([{ season: 2025 }])
  })
})
