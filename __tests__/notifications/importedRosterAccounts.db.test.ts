// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * Which account an imported team answers to, against a real Postgres: which leagues and seasons count IS the
 * SQL, and a mock can only say what we hope it does. `imported-league-news-check.test.ts` is what runs in CI.
 *
 * Off unless asked for, and it writes and DELETES rows: name a throwaway local database that already has the
 * schema (`prisma db push`).
 *   RUN_IMPORTED_ACCOUNTS_DB=1 DATABASE_URL=postgresql://…@127.0.0.1:5499/news npx vitest run __tests__/notifications/importedRosterAccounts.db.test.ts
 */
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.RUN_IMPORTED_ACCOUNTS_DB === '1' && process.env.VITEST_NO_DATABASE !== '1' && LOCAL

describe.skipIf(!RUN)('loadClaimedImportedRosters, on Postgres', () => {
  let prisma: (typeof import('@/lib/prisma'))['prisma']
  let load: (typeof import('@/lib/notifications/importedRosterAccounts'))['loadClaimedImportedRosters']

  async function clear() {
    await prisma.roster.deleteMany({ where: { leagueId: { startsWith: 'ira-' } } })
    await prisma.redraftRoster.deleteMany({ where: { leagueId: { startsWith: 'ira-' } } })
    await prisma.redraftSeason.deleteMany({ where: { leagueId: { startsWith: 'ira-' } } })
    await prisma.leagueTeam.deleteMany({ where: { leagueId: { startsWith: 'ira-' } } })
    await prisma.league.deleteMany({ where: { id: { startsWith: 'ira-' } } })
    await prisma.appUser.deleteMany({ where: { id: { startsWith: 'ira-' } } })
  }

  type Team = {
    ext: string
    claimedBy?: string | null
    /** The platform's own manager id, on the team and on the roster. */
    manager?: string | null
    rosterManager?: string
    playerData?: object
    /** No link to a season roster. */
    unlinked?: boolean
  }
  async function league(id: string, over: { platform?: string; season?: number; status?: string; source?: string }, teams: Team[]) {
    const { platform = 'sleeper', season = 2026, status = 'active', source = id } = over
    await prisma.league.create({ data: { id: `ira-${id}`, userId: 'ira-importer', platform, platformLeagueId: `ira-src-${source}`, season } })
    await prisma.redraftSeason.create({ data: { id: `ira-s-${id}`, leagueId: `ira-${id}`, sport: 'NFL', season, status, totalWeeks: 17, playoffStartWeek: 15 } })
    for (const t of teams) {
      const rosterId = `ira-${id}-${t.ext}`
      await prisma.leagueTeam.create({ data: { leagueId: `ira-${id}`, externalId: t.ext, ownerName: 'o', teamName: 't', platformUserId: t.manager ?? null, claimedByUserId: t.claimedBy ?? null } })
      await prisma.redraftRoster.create({ data: { id: rosterId, seasonId: `ira-s-${id}`, leagueId: `ira-${id}`, ownerId: `platform-owner-${t.ext}`, ownerName: 'o' } })
      await prisma.roster.create({ data: { leagueId: `ira-${id}`, platformUserId: t.rosterManager ?? t.manager ?? `key-${t.ext}`, playerData: t.playerData ?? { source_team_id: t.ext, players: ['1'] }, redraftRosterId: t.unlinked ? null : rosterId } })
    }
  }
  const accounts = async () => Object.fromEntries([...(await load())].filter(([k]) => k.startsWith('ira-')))

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    load = (await import('@/lib/notifications/importedRosterAccounts')).loadClaimedImportedRosters
  }, 90_000)
  beforeEach(async () => {
    await clear()
    // Every league belongs to this tenant; a schema loaded with `db push` does not have it yet.
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    for (const id of ['ira-importer', 'ira-ann', 'ira-bob']) {
      await prisma.appUser.create({ data: { id, email: `${id}@example.test`, username: id, passwordHash: 'x' } })
    }
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it.each(['sleeper', 'espn', 'yahoo', 'fantrax', 'Sleeper'])('a claimed team on %s answers to whoever claimed it, and an unclaimed one to nobody', async (platform) => {
    await league('a', { platform }, [{ ext: '1', claimedBy: 'ira-ann' }, { ext: '2' }])
    expect(await accounts()).toEqual({ 'ira-a-1': 'ira-ann' })
  })
  it('the id an older import wrote in its other place counts too', async () => {
    await league('a', {}, [{ ext: '7', claimedBy: 'ira-ann', playerData: { import: { sourceTeamId: '7' } } }])
    expect(await accounts()).toEqual({ 'ira-a-7': 'ira-ann' })
  })
  it('a roster with no team id is found by its manager, or by the account itself', async () => {
    await league('a', {}, [
      { ext: '1', claimedBy: 'ira-ann', manager: 'm-1', playerData: {} },
      { ext: '2', claimedBy: 'ira-bob', manager: 'm-2', rosterManager: 'ira-bob', playerData: {} },
    ])
    expect(await accounts()).toEqual({ 'ira-a-1': 'ira-ann', 'ira-a-2': 'ira-bob' })
  })
  it('🛑 one manager with two teams, only one claimed: the other team is nobody\'s here', async () => {
    await league('a', {}, [
      { ext: '1', claimedBy: 'ira-ann', manager: 'm-1', rosterManager: 'first' },
      { ext: '2', manager: 'm-1', rosterManager: 'm-1' },
    ])
    expect(await accounts()).toEqual({ 'ira-a-1': 'ira-ann' })
  })
  it.each(['manual', 'allfantasy', 'AF', 'native', ''])('a league hosted here (%j) is not in it', async (platform) => {
    await league('a', { platform }, [{ ext: '1', claimedBy: 'ira-ann' }])
    expect(await accounts()).toEqual({})
  })
  it.each(['complete', 'completed', 'archived'])('a season that is %s is not in it', async (status) => {
    await league('a', { status }, [{ ext: '1', claimedBy: 'ira-ann' }])
    expect(await accounts()).toEqual({})
  })
  it('🛑 last year\'s copy of a league is not in it, even while its season still reads as active', async () => {
    await league('last', { season: 2025, source: 'same' }, [{ ext: '1', claimedBy: 'ira-ann' }])
    expect(await accounts()).toEqual({ 'ira-last-1': 'ira-ann' })
    await league('this', { season: 2026, source: 'same' }, [{ ext: '1', claimedBy: 'ira-ann' }])
    expect(await accounts()).toEqual({ 'ira-this-1': 'ira-ann' })
  })
  it('a roster with no season copy has nothing to look players up in', async () => {
    await league('a', {}, [{ ext: '1', claimedBy: 'ira-ann', unlinked: true }])
    expect(await accounts()).toEqual({})
  })
})
