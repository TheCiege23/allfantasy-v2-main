/**
 * An imported NHL or MLB league got no `RedraftSeason` at all — the gate admitted NFL, NCAAF and NBA —
 * so it had no season rosters: nothing for lineups, scoring, waivers, or the standings Chimmy reads.
 * Found by the Fantrax-scale simulation (2026-11-07) at 32, 128 and 256 teams.
 *
 * And a league whose provider names no playoff week took week 15, a football number: a 14-week NBA,
 * NHL or MLB season. Those sports now take their own season shape (`dailySportSeasonShape.ts`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  teamFindMany: vi.fn(),
  seasonFindUnique: vi.fn(),
  seasonCreate: vi.fn(),
  rosterCreate: vi.fn(),
  seasonUpsert: vi.fn(),
  rosterUpsert: vi.fn(),
  reconcile: vi.fn(),
  materializePlayers: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: mocks.leagueFindUnique },
    leagueTeam: { findMany: mocks.teamFindMany },
    redraftSeason: { findUnique: mocks.seasonFindUnique, create: mocks.seasonCreate, upsert: mocks.seasonUpsert },
    redraftRoster: { create: mocks.rosterCreate, upsert: mocks.rosterUpsert, findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ reconcileRosterRedraftLinks: mocks.reconcile }))
vi.mock('@/lib/league-runtime/materializeRedraftRosterPlayers', () => ({ materializeRedraftRosterPlayersForLeague: mocks.materializePlayers }))

import { materializeRedraftSeasonForImportedLeague } from '@/lib/league-import/canonicalSeasonMaterialization'
import { playoffStartWeekFor } from '@/lib/sportConfig/dailySportSeasonShape'

const league = (sport: string, playoffStartWeek: number | null) => ({ id: `${sport}-league`, sport, season: 2026, status: 'in_season', playoffStartWeek })
const createdSeason = () => mocks.seasonCreate.mock.calls[0]?.[0]?.data

beforeEach(() => {
  vi.clearAllMocks()
  mocks.seasonFindUnique.mockResolvedValue(null)
  mocks.teamFindMany.mockResolvedValue([
    { id: 'team-1', platformUserId: 'fantrax-user:a', ownerName: 'A', teamName: 'Team 001', avatarUrl: null, wins: 0, losses: 0, ties: 0, pointsFor: 0, currentRank: 1 },
    { id: 'team-2', platformUserId: 'fantrax-manager:b', ownerName: 'B', teamName: 'Team 002', avatarUrl: null, wins: 0, losses: 0, ties: 0, pointsFor: 0, currentRank: 2 },
  ])
  mocks.seasonCreate.mockResolvedValue({ id: 'season' })
  mocks.rosterCreate.mockResolvedValue({ id: 'roster' })
  mocks.seasonUpsert.mockResolvedValue({ id: 'season' })
  mocks.rosterUpsert.mockResolvedValue({ id: 'roster' })
  mocks.reconcile.mockResolvedValue(undefined)
  mocks.materializePlayers.mockResolvedValue(undefined)
})

describe('imported NHL and MLB leagues get a season', () => {
  it.each(['NHL', 'MLB'])('%s: the season, both season rosters, the roster links and the players', async (sport) => {
    mocks.leagueFindUnique.mockResolvedValue(league(sport, 25))
    const result = await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
    expect(result).toMatchObject({ seasonId: 'season', created: true, rosterCount: 2 })
    expect(createdSeason()).toMatchObject({ leagueId: `${sport}-league`, sport, playoffStartWeek: 25, totalWeeks: 24 })
    expect(mocks.rosterCreate).toHaveBeenCalledTimes(2)
    expect(mocks.reconcile).toHaveBeenCalledWith(`${sport}-league`)
    expect(mocks.materializePlayers).toHaveBeenCalledWith(`${sport}-league`, { sport })
  })
})

describe('the playoff week when the provider names none', () => {
  it.each(['NBA', 'NHL', 'MLB'] as const)('%s takes its own season shape, not football week 15', async (sport) => {
    mocks.leagueFindUnique.mockResolvedValue(league(sport, null))
    await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
    expect(playoffStartWeekFor(sport)).toBeGreaterThan(15)
    expect(createdSeason()).toMatchObject({ playoffStartWeek: playoffStartWeekFor(sport), totalWeeks: playoffStartWeekFor(sport) - 1 })
  })

  it.each(['NFL', 'NCAAF'])('%s keeps week 15', async (sport) => {
    mocks.leagueFindUnique.mockResolvedValue(league(sport, null))
    await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
    expect(createdSeason()).toMatchObject({ playoffStartWeek: 15, totalWeeks: 14 })
  })

  it("keeps the provider's own week whatever the sport", async () => {
    mocks.leagueFindUnique.mockResolvedValue(league('MLB', 20))
    await materializeRedraftSeasonForImportedLeague('MLB-league')
    expect(createdSeason()).toMatchObject({ playoffStartWeek: 20, totalWeeks: 19 })
  })
})

describe('Fantrax NBA, NHL and MLB seasons use the calendar Fantrax stored', () => {
  /** 14 is the `League.playoffStartWeek` column default, which is what every Fantrax import carries. */
  const fantrax = (sport: string, periods?: object, playoffStartWeek: number | null = 14) => ({
    ...league(sport, playoffStartWeek),
    platform: 'fantrax',
    settings: periods ? { fantrax_settings: periods } : {},
  })

  it.each([
    ['NBA', { lastPeriod: 21, firstPlayoffPeriod: 20 }, 21, 20],
    ['NBA', { lastPeriod: 22, firstPlayoffPeriod: 20 }, 22, 20],
    ['NHL', { lastPeriod: 27, firstPlayoffPeriod: 25 }, 27, 25],
    // No playoffs: they start one past the last period, as in every other season without them.
    ['MLB', { lastPeriod: 26, playoffs: { used: false } }, 26, 27],
  ])('%s %o: %i weeks, playoffs in %i', async (sport, periods, totalWeeks, playoffStartWeek) => {
    mocks.leagueFindUnique.mockResolvedValue(fantrax(sport, periods))
    await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
    expect(createdSeason()).toMatchObject({ totalWeeks, playoffStartWeek, currentWeek: 1, status: 'in_season' })
  })

  it.each([['NBA', 25, 23], ['NHL', 28, 25], ['MLB', 27, 24]] as const)(
    '%s with no stored periods takes its sport’s season, not the column default',
    async (sport, totalWeeks, playoffStartWeek) => {
      mocks.leagueFindUnique.mockResolvedValue(fantrax(sport))
      await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
      expect(createdSeason()).toMatchObject({ totalWeeks, playoffStartWeek })
    },
  )

  it('a playoff period with no last period keeps the sport’s length', async () => {
    mocks.leagueFindUnique.mockResolvedValue(fantrax('NBA', { firstPlayoffPeriod: 21 }))
    await materializeRedraftSeasonForImportedLeague('NBA-league')
    expect(createdSeason()).toMatchObject({ totalWeeks: 25, playoffStartWeek: 21 })
  })

  it('unusable stored periods read as none', async () => {
    mocks.leagueFindUnique.mockResolvedValue(fantrax('NBA', { lastPeriod: 0, firstPlayoffPeriod: '20' }))
    await materializeRedraftSeasonForImportedLeague('NBA-league')
    expect(createdSeason()).toMatchObject({ totalWeeks: 25, playoffStartWeek: 23 })
  })

  it('a finished season ends on Fantrax’s last period', async () => {
    mocks.leagueFindUnique.mockResolvedValue({ ...fantrax('NBA', { lastPeriod: 21, firstPlayoffPeriod: 20 }), status: 'complete' })
    await materializeRedraftSeasonForImportedLeague('NBA-league')
    expect(createdSeason()).toMatchObject({ status: 'complete', totalWeeks: 21, currentWeek: 21 })
  })

  it('a week somebody chose stands when nothing is stored, and football is untouched', async () => {
    mocks.leagueFindUnique.mockResolvedValue(fantrax('NBA', undefined, 18))
    await materializeRedraftSeasonForImportedLeague('NBA-league')
    expect(createdSeason()).toMatchObject({ totalWeeks: 17, playoffStartWeek: 18 })
    mocks.seasonCreate.mockClear()
    mocks.leagueFindUnique.mockResolvedValue(fantrax('NFL', { lastPeriod: 17, firstPlayoffPeriod: 15 }))
    await materializeRedraftSeasonForImportedLeague('NFL-league')
    expect(createdSeason()).toMatchObject({ totalWeeks: 13, playoffStartWeek: 14 })
  })

  it('another platform’s week 14 is still its own', async () => {
    mocks.leagueFindUnique.mockResolvedValue({ ...fantrax('NBA', { lastPeriod: 21, firstPlayoffPeriod: 20 }), platform: 'yahoo' })
    await materializeRedraftSeasonForImportedLeague('NBA-league')
    expect(createdSeason()).toMatchObject({ totalWeeks: 13, playoffStartWeek: 14 })
  })
})

describe('Fantrax period-based seasons', () => {
  it.each(['SOCCER', 'NCAAB'])('%s uses the source calendar and retries roster creation', async (sport) => {
    mocks.leagueFindUnique.mockResolvedValue({
      ...league(sport, null),
      platform: 'fantrax',
      settings: { current_week: 12, fantrax_settings: { lastPeriod: 20, firstPlayoffPeriod: 18 } },
    })
    expect(await materializeRedraftSeasonForImportedLeague(`${sport}-league`)).toMatchObject({ created: true, rosterCount: 2 })
    const fields = { status: 'in_season', currentWeek: 12, totalWeeks: 20, playoffStartWeek: 18 }
    expect(mocks.seasonUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining(fields),
      update: fields,
    }))
    mocks.seasonFindUnique.mockResolvedValue({ id: 'season' })
    expect(await materializeRedraftSeasonForImportedLeague(`${sport}-league`)).toMatchObject({ created: false, rosterCount: 2 })
    expect(mocks.rosterUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { seasonId_ownerId: { seasonId: 'season', ownerId: 'fantrax-user:a' } },
      update: {},
    }))
    expect(mocks.materializePlayers).toHaveBeenCalledTimes(2)
  })

  it.each([['SOCCER', 38], ['NCAAB', 18]] as const)('%s uses its own preseason length when periods are absent', async (sport, totalWeeks) => {
    mocks.leagueFindUnique.mockResolvedValue({ ...league(sport, null), platform: 'fantrax', status: 'off_season' })
    await materializeRedraftSeasonForImportedLeague(`${sport}-league`)
    expect(mocks.seasonUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ status: 'setup', currentWeek: 0, totalWeeks, playoffStartWeek: totalWeeks + 1 }),
    }))
  })

  it('keeps other Soccer import platforms out of scope', async () => {
    mocks.leagueFindUnique.mockResolvedValue(league('SOCCER', null))
    const result = await materializeRedraftSeasonForImportedLeague('SOCCER-league')
    expect(result).toMatchObject({ seasonId: null, created: false, skippedReason: 'UNSUPPORTED_SPORT' })
    expect(mocks.seasonCreate).not.toHaveBeenCalled()
  })
})
