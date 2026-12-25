// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Season Outlook's input digest against a real Postgres, because the comparison IS the SQL: a mock can only
 * say what we hope the query does. `seasonOutlookFingerprint.test.ts` is what runs in CI.
 *
 * Off unless asked for, and it writes and DELETES rows: name a throwaway local database that already has the
 * schema (`prisma db push`).
 *   RUN_OUTLOOK_DB=1 DATABASE_URL=postgresql://…@127.0.0.1:5499/outlook npx vitest run __tests__/core-app/seasonOutlookFingerprint.db.test.ts
 */
const LOCAL = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.RUN_OUTLOOK_DB === '1' && process.env.VITEST_NO_DATABASE !== '1' && LOCAL

vi.mock('@/lib/core-app/playerProjections', () => ({
  latestProjectionWeek: async () => ({ season: '2026', week: 16 }),
}))

const NOW = new Date('2026-12-25T23:30:00Z')
const at = (iso: string) => new Date(iso)
const SOON = at('2026-12-27T00:00:00Z')

describe.skipIf(!RUN)('seasonOutlookFingerprint, on Postgres', () => {
  let prisma: (typeof import('@/lib/prisma'))['prisma']
  let seasonOutlookFingerprint: (typeof import('@/lib/core-app/seasonOutlookFingerprint'))['seasonOutlookFingerprint']
  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    seasonOutlookFingerprint = (await import('@/lib/core-app/seasonOutlookFingerprint')).seasonOutlookFingerprint
  })

  const LEAGUES = [
    { id: 'fp-nfl', name: 'NFL', sport: 'NFL', leagueType: 'redraft', platform: 'sleeper', platformLeagueId: 'fp-p1', settings: { playoff_teams: 6 } as Record<string, unknown> },
    { id: 'fp-chop', name: 'Chop', sport: 'NFL', leagueType: 'guillotine', platform: 'sleeper', platformLeagueId: 'fp-p2', settings: {} },
    { id: 'fp-own', name: 'Ours', sport: 'NFL', leagueType: 'redraft', platform: 'allfantasy', platformLeagueId: 'fp-p3', settings: {} },
  ]
  const board = (now = NOW) => seasonOutlookFingerprint(LEAGUES, null, now)
  const openLeague = (now = NOW) => seasonOutlookFingerprint(LEAGUES, 'fp-nfl', now)

  async function clear() {
    await prisma.redraftMatchup.deleteMany({ where: { leagueId: 'fp-own' } })
    await prisma.redraftRoster.deleteMany({ where: { leagueId: 'fp-own' } })
    await prisma.redraftSeason.deleteMany({ where: { leagueId: 'fp-own' } })
    await prisma.guillotineRosterState.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.leagueTeam.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.roster.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.league.deleteMany({ where: { id: { startsWith: 'fp-' } } })
    await prisma.appUser.deleteMany({ where: { id: { startsWith: 'fp-' } } })
    await prisma.weeklyMatchup.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.matchupFact.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.leaguePlayerWeeklyScore.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.transactionFact.deleteMany({ where: { leagueId: { startsWith: 'fp-' } } })
    await prisma.sportsGame.deleteMany({ where: { externalId: { startsWith: 'fp-' } } })
    await prisma.sportsInjury.deleteMany({ where: { externalId: { startsWith: 'fp-' } } })
    await prisma.fantasyProjection.deleteMany({ where: { playerId: { startsWith: 'fp-' } } })
    await prisma.aFProjectionSnapshot.deleteMany({ where: { playerId: { startsWith: 'fp-' } } })
  }

  const facts = () =>
    prisma.matchupFact.create({
      data: { leagueId: 'fp-nfl', sport: 'NFL', season: 2025, weekOrPeriod: 3, teamA: '1', teamB: '2', scoreA: 101.5, scoreB: 99 },
    })

  beforeEach(async () => {
    await clear()
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'AllFantasy' }, update: {} })
    await prisma.appUser.create({ data: { id: 'fp-user', email: 'fp-user@example.test', username: 'fp-user' } })
    for (const l of LEAGUES) {
      await prisma.league.create({
        data: {
          id: l.id, userId: 'fp-user', platform: l.platform, platformLeagueId: l.platformLeagueId, name: l.name,
          sport: 'NFL', season: 2026, status: 'in_season', leagueType: l.leagueType,
        },
      })
      await prisma.leagueTeam.createMany({
        data: ['1', '2'].map((n) => ({ leagueId: l.id, externalId: n, ownerName: `Owner ${n}`, teamName: `Team ${n}`, wins: 9 })),
      })
      await prisma.roster.createMany({
        data: ['1', '2'].map((n) => ({
          leagueId: l.id, platformUserId: `u${n}`, updatedAt: NOW,
          playerData: { players: ['a', 'b'], starters: ['a'], imported_at: '2026-12-25T23:20:00Z', import_batch_id: 'one' },
        })),
      })
    }
    await prisma.weeklyMatchup.createMany({
      data: [15, 16].flatMap((week) =>
        ['1', '2'].map((rosterId) => ({
          leagueId: 'fp-p1', seasonYear: 2026, week, rosterId, matchupId: 1,
          pointsFor: week === 15 ? 100 : 0, pointsAgainst: week === 15 ? 90 : 0, win: 0,
        })),
      ),
    })
    await facts()
    await prisma.sportsGame.createMany({
      data: [
        { externalId: 'fp-g1', homeTeam: 'KC', awayTeam: 'DEN', status: 'in_progress', startTime: at('2026-12-25T22:00:00Z') },
        { externalId: 'fp-g2', homeTeam: 'PHI', awayTeam: 'DAL', status: 'scheduled', startTime: at('2026-12-27T18:00:00Z') },
      ].map((g) => ({ ...g, sport: 'NFL', season: 2026, week: 16, seasonType: 'regular', source: 'fp', fetchedAt: at('2026-12-25T23:25:00Z'), expiresAt: SOON })),
    })
    await prisma.leaguePlayerWeeklyScore.createMany({
      data: [
        { playerId: 'a', rosterId: 1, isStarter: true, points: 11.2 },
        { playerId: 'b', rosterId: 1, isStarter: false, points: 4 },
      ].map((p) => ({ ...p, leagueId: 'fp-p1', seasonYear: 2026, week: 16, source: 'sleeper' })),
    })
    await prisma.sportsInjury.create({
      data: { sport: 'NFL', externalId: 'fp-i1', playerName: 'Ann Example', status: 'Questionable', source: 'fp', date: at('2026-12-24T00:00:00Z'), fetchedAt: at('2026-12-25T23:20:00Z'), expiresAt: at('2027-01-10T00:00:00Z') },
    })
    await prisma.fantasyProjection.create({
      data: { playerId: 'fp-a', sport: 'NFL', season: '2026', week: 16, scoringPresetId: 'ppr', projectedPoints: 14.1, stats: { rec: 5 }, source: 'fp', expiresAt: SOON },
    })
    await prisma.aFProjectionSnapshot.create({
      data: { playerId: 'fp-a', playerName: 'Ann Example', sport: 'NFL', position: 'WR', season: 2026, week: 16, baselineProjection: 14, afProjection: 15, snapshotLookupKey: 'fp-a', computedAt: at('2026-12-25T07:50:00Z') },
    })
    const season = await prisma.redraftSeason.create({
      data: { leagueId: 'fp-own', season: 2026, currentWeek: 16, playoffStartWeek: 15, totalWeeks: 17, sport: 'NFL' },
    })
    await prisma.redraftRoster.createMany({
      data: ['1', '2'].map((n) => ({ id: `fp-r${n}`, leagueId: 'fp-own', seasonId: season.id, ownerId: `o${n}`, ownerName: `Owner ${n}`, teamName: `Own ${n}` })),
    })
    await prisma.redraftMatchup.create({
      data: { id: 'fp-m1', leagueId: 'fp-own', seasonId: season.id, week: 16, homeRosterId: 'fp-r1', awayRosterId: 'fp-r2', homeScore: 50, awayScore: 40, status: 'live' },
    })
  })

  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('🛑 every read succeeds: a failed one changes its stamp each minute, and none does', async () => {
    const aMinuteOn = new Date(NOW.getTime() + 61_000)
    expect(await board(aMinuteOn)).toBe(await board())
    expect(await openLeague(aMinuteOn)).toBe(await openLeague())
    expect(await openLeague()).not.toBe(await board())
  })

  it('🛑 a sync that rewrites every row with the same content changes nothing', async () => {
    const before = [await board(), await openLeague()]
    const later = at('2026-12-25T23:29:00Z')
    await prisma.weeklyMatchup.updateMany({ where: { leagueId: 'fp-p1' }, data: { updatedAt: later } })
    await prisma.matchupFact.deleteMany({ where: { leagueId: 'fp-nfl' } })
    await facts()
    await prisma.leagueTeam.updateMany({ where: { leagueId: { startsWith: 'fp-' } }, data: { lastUpdatedAt: later } })
    await prisma.league.updateMany({ where: { id: { startsWith: 'fp-' } }, data: { updatedAt: later, lastSyncedAt: later } })
    await prisma.roster.updateMany({
      where: { leagueId: { startsWith: 'fp-' } },
      data: { updatedAt: later, playerData: { players: ['a', 'b'], starters: ['a'], imported_at: later.toISOString(), import_batch_id: 'two' } },
    })
    await prisma.sportsGame.updateMany({ where: { externalId: { startsWith: 'fp-' } }, data: { fetchedAt: later } })
    await prisma.leaguePlayerWeeklyScore.updateMany({ where: { leagueId: 'fp-p1' }, data: { updatedAt: later } })
    await prisma.sportsInjury.updateMany({ where: { externalId: 'fp-i1' }, data: { fetchedAt: later, expiresAt: at('2026-12-28T00:00:00Z') } })
    await prisma.fantasyProjection.updateMany({ where: { playerId: 'fp-a' }, data: { fetchedAt: later, updatedAt: later } })
    expect([await board(), await openLeague()]).toEqual(before)
  })

  const changes: Array<[string, () => Promise<unknown>]> = [
    ['a score', () => prisma.weeklyMatchup.updateMany({ where: { leagueId: 'fp-p1', week: 15, rosterId: '1' }, data: { pointsFor: 100.02 } })],
    ['a pairing', () => prisma.weeklyMatchup.updateMany({ where: { leagueId: 'fp-p1', week: 16, rosterId: '2' }, data: { matchupId: null } })],
    ['a scheduled week', () => prisma.weeklyMatchup.deleteMany({ where: { leagueId: 'fp-p1', week: 16 } })],
    ['an imported past score', () => prisma.matchupFact.updateMany({ where: { leagueId: 'fp-nfl' }, data: { scoreB: 102 } })],
    ['a team name', () => prisma.leagueTeam.updateMany({ where: { leagueId: 'fp-nfl', externalId: '2' }, data: { teamName: 'Renamed' } })],
    ['a record', () => prisma.leagueTeam.updateMany({ where: { leagueId: 'fp-nfl', externalId: '2' }, data: { wins: 10 } })],
    ['who owns a team', () => prisma.leagueTeam.updateMany({ where: { leagueId: 'fp-nfl', externalId: '1' }, data: { claimedByUserId: 'fp-user' } })],
    ['the season ending', () => prisma.league.updateMany({ where: { id: 'fp-nfl' }, data: { status: 'complete' } })],
    ['the playoff field', () => prisma.league.updateMany({ where: { id: 'fp-nfl' }, data: { playoffTeams: 8 } })],
    ['a game going final', () => prisma.sportsGame.updateMany({ where: { externalId: 'fp-g1' }, data: { status: 'final' } })],
    ['a live game nobody has refreshed for an hour', () => prisma.sportsGame.updateMany({ where: { externalId: 'fp-g1' }, data: { fetchedAt: at('2026-12-25T22:20:00Z') } })],
    ["a starter's points", () => prisma.leaguePlayerWeeklyScore.updateMany({ where: { leagueId: 'fp-p1', playerId: 'a' }, data: { points: 17.9 } })],
    ['a team chopped', () => prisma.guillotineRosterState.create({ data: { leagueId: 'fp-chop', rosterId: 'fp-chopped', choppedAt: NOW, choppedInPeriod: 16 } })],
    ['an emptied guillotine roster', () => prisma.roster.updateMany({ where: { leagueId: 'fp-chop', platformUserId: 'u2' }, data: { playerData: { players: [], starters: [] } } })],
    ['a score in one of our own leagues', () => prisma.redraftMatchup.updateMany({ where: { id: 'fp-m1' }, data: { homeScore: 51 } })],
  ]
  it.each(changes)('is new after %s, on the board and on the open league', async (_what, change) => {
    const before = [await board(), await openLeague()]
    await change()
    expect(await board()).not.toBe(before[0])
    expect(await openLeague()).not.toBe(before[1])
  })

  const openLeagueOnly: Array<[string, () => Promise<unknown>]> = [
    ['a roster move', () => prisma.roster.updateMany({ where: { leagueId: 'fp-nfl', platformUserId: 'u1' }, data: { playerData: { players: ['a', 'c'], starters: ['a'] } } })],
    ['an injury', () => prisma.sportsInjury.updateMany({ where: { externalId: 'fp-i1' }, data: { status: 'Out' } })],
    ['a new provider projection', () => prisma.fantasyProjection.updateMany({ where: { playerId: 'fp-a' }, data: { stats: { rec: 6 } } })],
    ['our own projections being recomputed', () => prisma.aFProjectionSnapshot.updateMany({ where: { playerId: 'fp-a' }, data: { computedAt: NOW } })],
    ['a transaction', () => prisma.transactionFact.create({ data: { leagueId: 'fp-nfl', sport: 'NFL', type: 'waiver', rosterId: '2', season: 2026, weekOrPeriod: 16 } })],
  ]
  it.each(openLeagueOnly)('is new after %s on the open league only: the board across leagues does not use it', async (_what, change) => {
    const before = [await board(), await openLeague()]
    await change()
    expect(await openLeague()).not.toBe(before[1])
    expect(await board()).toBe(before[0])
  })

  it.each([
    ['its feed has not been refreshed for 36 hours', '2026-12-27T11:10:00Z', '2026-12-27T11:30:00Z'],
    ['its claim is a week old', '2026-12-30T23:50:00Z', '2026-12-31T00:10:00Z'],
  ])('🛑 is new once an injury report is too old to use, though no row changed: %s', async (_why, before, after) => {
    expect(await openLeague(at(after))).not.toBe(await openLeague(at(before)))
    expect(await board(at(after))).toBe(await board(at(before)))
    await prisma.sportsInjury.deleteMany({ where: { externalId: 'fp-i1' } })
    expect(await openLeague(at(after))).toBe(await openLeague(at(before)))
  })

  it('ignores a bench player, and a league that is not yours', async () => {
    const before = [await board(), await openLeague()]
    await prisma.leaguePlayerWeeklyScore.updateMany({ where: { leagueId: 'fp-p1', playerId: 'b' }, data: { points: 30 } })
    await prisma.weeklyMatchup.create({ data: { leagueId: 'fp-other', seasonYear: 2026, week: 16, rosterId: '1', pointsFor: 5, pointsAgainst: 0, win: 0 } })
    expect([await board(), await openLeague()]).toEqual(before)
  })
})
