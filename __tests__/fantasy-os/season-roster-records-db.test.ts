// @vitest-environment node
/**
 * A team's record moves on the old platform, a background sync brings it in, and the season tables follow:
 * what Chimmy's standings block and the trade verdict read. Against a real PostgreSQL, because the rule
 * that decides which rows are touched IS a SQL statement; a mocked one proves nothing about it.
 *
 * Real here: the import bootstrap, the season tables, the sync's own team write, the post-sync pass and
 * every reader.
 *
 * Runs only when RUN_SEASON_RECORDS_DB=1 and DATABASE_URL names the disposable local `seasonrecords`
 * database (.github/workflows/season-roster-records-db.yml). It empties tables between tests.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_SEASON_RECORDS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/seasonrecords') {
    throw new Error('The season records test needs the disposable local seasonrecords database')
  }
}

const seen = vi.hoisted(() => ({ profiles: [] as Array<{ rosterId: string; stance: string; pointsFor: number }> }))

vi.mock('server-only', () => ({}))
// The real profile, kept as it passes: the verdict takes it in and does not hand it back.
vi.mock('@/lib/trade-value/teamProfile', async (orig) => {
  const real = await orig<typeof import('@/lib/trade-value/teamProfile')>()
  return {
    ...real,
    buildTeamProfile: (input: Parameters<typeof real.buildTeamProfile>[0]) => {
      const profile = real.buildTeamProfile(input)
      seen.profiles.push(profile)
      return profile
    },
  }
})

import { prisma } from '@/lib/prisma'
import { bootstrapLeagueFromNormalizedImport } from '@/lib/league-import/sleeper/SleeperLeagueCreationBootstrapService'
import { materializeRedraftSeasonForImportedLeague } from '@/lib/league-import/canonicalSeasonMaterialization'
import { applySleeperScopeToLeague } from '@/lib/import-os/collector/applySleeperLeagueSync'
import { refreshRedraftRosterPlayersAfterSync } from '@/lib/import-os/collector/refreshRedraftRosterPlayersAfterSync'
import { buildLeagueStandingsContext } from '@/lib/chimmy/leagueStandingsGrounding'
import { computeRedraftTradeValueSnapshot } from '@/lib/trade-value/captureSnapshot'
import { loadTradeWorldFacts } from '@/lib/decision-os/trade/loader'
import { makeSleeperNormalized, type FixtureRoster } from './fixtures/sleeperNormalizedFixture'

const SEASON = 2026
type Record_ = [wins: number, losses: number, ties: number, pointsFor: number, pointsAgainst: number]
const UNPLAYED: Record_[] = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]
const PLAYED: Record_[] = [[8, 2, 0, 1300.5, 1100], [6, 4, 0, 1200, 1150], [4, 5, 1, 1100, 1210], [1, 8, 1, 900, 1240.5]]

function league(sourceId: string, records: Record_[]) {
  const rosters: FixtureRoster[] = records.map(([wins, losses, ties, pointsFor, pointsAgainst], i) => ({
    teamId: String(i + 1), managerId: `${sourceId}-m${i + 1}`, ownerName: `Owner ${i + 1}`, teamName: `Team ${i + 1}`,
    wins, losses, ties, pointsFor, pointsAgainst,
    players: [`${i}a`, `${i}b`], starters: [`${i}a`], isCommissioner: i === 0,
  }))
  return makeSleeperNormalized({ leagueId: sourceId, season: SEASON, rosters })
}

/** An imported league as it stands before its next sync: the season written, each team linked to its row. */
async function imported(sourceId: string, records: Record_[], over: { platform?: string; settings?: object } = {}) {
  const row = await prisma.league.create({
    data: {
      userId: 'importer', platform: over.platform ?? 'sleeper', platformLeagueId: sourceId, season: SEASON,
      sport: 'NFL', name: sourceId, leagueSize: records.length, status: 'in_season', importedAt: new Date(),
    },
  })
  await bootstrapLeagueFromNormalizedImport(row.id, league(sourceId, records))
  await materializeRedraftSeasonForImportedLeague(row.id)
  // After the import, which writes settings of its own.
  if (over.settings) await prisma.league.update({ where: { id: row.id }, data: { settings: over.settings } })
  const linked = await prisma.roster.count({ where: { leagueId: row.id, redraftRosterId: { not: null } } })
  expect(linked).toBe(records.length)
  return row.id
}

const sync = (leagueId: string, sourceId: string, records: Record_[]) =>
  applySleeperScopeToLeague({ leagueId, scope: 'teams_rosters', normalized: league(sourceId, records) })

const afterSync = () => refreshRedraftRosterPlayersAfterSync({ results: [], maxLeagues: 10, budgetMs: 60_000 })

const seasonRows = (leagueId: string) =>
  prisma.redraftRoster.findMany({ where: { leagueId }, orderBy: { teamName: 'asc' } })

const records = async (leagueId: string) =>
  (await seasonRows(leagueId)).map((r) => [r.wins, r.losses, r.ties, r.pointsFor, r.pointsAgainst])

/** Straight to the team rows, for leagues the sync itself would refuse to write. */
async function moveTeams(leagueId: string, to: Record_[]) {
  for (const [i, [wins, losses, ties, pointsFor, pointsAgainst]] of to.entries()) {
    await prisma.leagueTeam.update({
      where: { leagueId_externalId: { leagueId, externalId: String(i + 1) } },
      data: { wins, losses, ties, pointsFor, pointsAgainst, currentRank: i + 1 },
    })
  }
}

describe.skipIf(!enabled)('season roster records follow the platform (real PostgreSQL)', () => {
  beforeEach(async () => {
    await prisma.league.deleteMany({})
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, update: {}, create: { id: 'allfantasy', name: 'AllFantasy', slug: 'allfantasy' } as never })
    await prisma.appUser.upsert({ where: { id: 'importer' }, update: {}, create: { id: 'importer', email: 'importer@test.invalid', username: 'importer' } })
  })
  afterAll(async () => {
    await prisma.$disconnect()
  })

  it('a synced record reaches Chimmy, the trade verdict and the trade facts', async () => {
    const id = await imported('moves', UNPLAYED)
    const rows = await seasonRows(id)
    /** How the trade verdict sees the first and the last team. */
    const verdict = async () => {
      seen.profiles = []
      await computeRedraftTradeValueSnapshot({
        seasonId: rows[0]!.seasonId, leagueId: id, proposerRosterId: rows[0]!.id, receiverRosterId: rows[3]!.id,
        sport: 'NFL', scoring: 'ppr', rosterFormat: '1qb', currentSeason: SEASON, assets: [],
      })
      return [rows[0]!, rows[3]!].map((r) => {
        const { stance, pointsFor } = seen.profiles.find((p) => p.rosterId === r.id)!
        return { stance, pointsFor }
      })
    }

    expect(await buildLeagueStandingsContext(id, rows[0]!.ownerId)).toContain('NO GAMES HAVE BEEN PLAYED YET')
    expect(await verdict()).toEqual([{ stance: 'middle', pointsFor: 0 }, { stance: 'middle', pointsFor: 0 }])

    await sync(id, 'moves', PLAYED)
    const run = await afterSync()

    expect(run.seasonRecords).toEqual({ rosters: 4, leagues: 1 })
    expect(await records(id)).toEqual(PLAYED)
    expect((await seasonRows(id)).map((r) => r.playoffSeed)).toEqual([1, 2, 3, 4])

    const chimmy = await buildLeagueStandingsContext(id, rows[0]!.ownerId)
    expect(chimmy).not.toContain('NO GAMES HAVE BEEN PLAYED YET')
    expect(chimmy).toMatch(/Team 1 \(Owner 1\).*8-2.*PF 1300\.5/)
    expect(chimmy).toMatch(/Team 4 \(Owner 4\).*1-8-1.*PF 900\.0/)
    expect(await verdict()).toEqual([{ stance: 'contender', pointsFor: 1300.5 }, { stance: 'rebuilder', pointsFor: 900 }])
    expect(await loadTradeWorldFacts({
      leagueId: id, seasonId: rows[0]!.seasonId, proposerRosterId: rows[0]!.id, receiverRosterId: rows[3]!.id,
    })).toMatchObject({
      proposer: { wins: 8, losses: 2, ties: 0, pointsFor: 1300.5, playoffSeed: 1 },
      receiver: { wins: 1, losses: 8, ties: 1, pointsFor: 900, playoffSeed: 4 },
    })

    // Nothing left to do: a quiet run writes nothing.
    expect((await afterSync()).seasonRecords).toEqual({ rosters: 0, leagues: 0 })
  })

  it.each([
    ['a native league', { platform: 'allfantasy' }],
    ['a native league under an old spelling', { platform: ' Manual ' }],
    ['an imported league official on AllFantasy', {
      settings: { switching: { official: { at: '2026-10-01T00:00:00Z', byUserId: 'importer' }, teams: {} } },
    }],
  ])('%s is not touched', async (_name, over) => {
    const id = await imported('left-alone', UNPLAYED, { settings: over.settings })
    // Named native only now: the bootstrap that builds the rows belongs to an imported league.
    if (over.platform) await prisma.league.update({ where: { id }, data: { platform: over.platform } })
    // A league that IS due, in the same statement, so "nothing changed" is not just an idle run.
    const due = await imported('due', UNPLAYED)
    await moveTeams(id, PLAYED)
    await moveTeams(due, PLAYED)
    const before = await seasonRows(id)

    expect((await afterSync()).seasonRecords).toEqual({ rosters: 4, leagues: 1 })
    expect(await seasonRows(id)).toEqual(before)
    expect(await records(due)).toEqual(PLAYED)
  })

  it('a league where a manager switched but the commissioner has not made it official still follows the platform', async () => {
    const id = await imported('practice', UNPLAYED, { settings: { switching: { official: null, teams: {} } } })
    await moveTeams(id, PLAYED)
    expect((await afterSync()).seasonRecords).toEqual({ rosters: 4, leagues: 1 })
    expect(await records(id)).toEqual(PLAYED)
  })

  it('an earlier season is not given this season\'s record', async () => {
    const id = await imported('older', UNPLAYED)
    await prisma.redraftSeason.updateMany({ where: { leagueId: id }, data: { season: SEASON - 1 } })
    await moveTeams(id, PLAYED)
    expect((await afterSync()).seasonRecords).toEqual({ rosters: 0, leagues: 0 })
    expect(await records(id)).toEqual(UNPLAYED)
  })

  it('the platform wins when it restates fewer games, but standings it did not send erase nothing', async () => {
    const id = await imported('restated', PLAYED)
    await afterSync() // the import writes no points against; the first run fills it in
    expect(await records(id)).toEqual(PLAYED)

    const recut: Record_[] = PLAYED.map(([w, l, t, pf, pa]) => [Math.max(w - 1, 0), l - 1, t, pf - 100, pa - 100])
    await moveTeams(id, recut)
    await afterSync()
    expect(await records(id)).toEqual(recut)

    await moveTeams(id, UNPLAYED)
    expect((await afterSync()).seasonRecords).toEqual({ rosters: 0, leagues: 0 })
    expect(await records(id)).toEqual(recut)
  })

  describe('a season roster called "Unknown"', () => {
    const names = async (leagueId: string) =>
      (await prisma.redraftRoster.findMany({ where: { leagueId }, orderBy: { teamName: 'asc' } })).map((r) => [r.teamName, r.ownerName])
    /** The season as it was written while a manager was missing: the last team has no name. */
    const withUnknown = async (sourceId: string, over: { settings?: object } = {}) => {
      const id = await imported(sourceId, PLAYED, over)
      await prisma.redraftRoster.updateMany({ where: { leagueId: id, teamName: 'Team 4' }, data: { teamName: 'Unknown', ownerName: 'Unknown' } })
      return id
    }

    it("🛑 takes its team's name at the next sync, and only that row changes", async () => {
      const id = await withUnknown('unnamed')
      await prisma.redraftRoster.updateMany({ where: { leagueId: id, teamName: 'Team 1' }, data: { teamName: 'Renamed by its manager' } })
      expect((await afterSync()).seasonRostersNamed).toBe(1)
      expect(await names(id)).toEqual([['Renamed by its manager', 'Owner 1'], ['Team 2', 'Owner 2'], ['Team 3', 'Owner 3'], ['Team 4', 'Owner 4']])
      expect((await afterSync()).seasonRostersNamed).toBe(0)
    })

    it('a team known only by its name lends that name to the owner; a team with no name is left for later', async () => {
      const id = await withUnknown('no-owner')
      await prisma.leagueTeam.updateMany({ where: { leagueId: id, externalId: '4' }, data: { teamName: 'JPtrk', ownerName: '' } })
      const later = await withUnknown('still-missing')
      await prisma.leagueTeam.updateMany({ where: { leagueId: later, externalId: '4' }, data: { teamName: 'Unknown' } })
      expect((await afterSync()).seasonRostersNamed).toBe(1)
      expect((await names(id))[0]).toEqual(['JPtrk', 'JPtrk'])
      expect((await names(later)).at(-1)).toEqual(['Unknown', 'Unknown'])
    })

    it('an owner name the season already has is kept', async () => {
      const id = await withUnknown('owner-known')
      await prisma.redraftRoster.updateMany({ where: { leagueId: id, teamName: 'Unknown' }, data: { ownerName: 'Set by the commissioner' } })
      await afterSync()
      expect((await names(id)).at(-1)).toEqual(['Team 4', 'Set by the commissioner'])
    })

    it('a native league and one official on AllFantasy are not touched', async () => {
      const native = await withUnknown('native')
      await prisma.league.update({ where: { id: native }, data: { platform: 'allfantasy' } })
      const official = await withUnknown('official', { settings: { switching: { official: { at: '2026-10-01T00:00:00Z', byUserId: 'importer' }, teams: {} } } })
      const due = await withUnknown('due')
      expect((await afterSync()).seasonRostersNamed).toBe(1)
      expect((await names(due)).at(-1)).toEqual(['Team 4', 'Owner 4'])
      for (const id of [native, official]) expect((await names(id)).at(-1)).toEqual(['Unknown', 'Unknown'])
    })
  })

  it('keeps points against and streak the platform does not report', async () => {
    const id = await imported('no-pa', UNPLAYED)
    await prisma.redraftRoster.updateMany({ where: { leagueId: id }, data: { pointsAgainst: 77, streak: 'W2' } })
    await moveTeams(id, PLAYED.map(([w, l, t, pf]) => [w, l, t, pf, 0]))
    await afterSync()
    expect((await seasonRows(id)).map((r) => [r.wins, r.pointsAgainst, r.streak])).toEqual([8, 6, 4, 1].map((w) => [w, 77, 'W2']))
  })
})
