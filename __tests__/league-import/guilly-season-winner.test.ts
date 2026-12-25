/**
 * @vitest-environment node
 *
 * The winner of a finished Guilly season, everywhere it is written (2026-12-24). All 18 on file had none: the winner
 * was read from Sleeper's playoff bracket, and a Guilly league has no bracket.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as any, sleeper: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { createInMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  h.db = createInMemoryPrisma()
  return { prisma: h.db.client }
})
vi.mock('@/lib/sleeper-client', () => ({
  getLeagueInfo: vi.fn(async () => h.sleeper.league),
  getLeagueRosters: vi.fn(async () => h.sleeper.rosters),
  getLeagueUsers: vi.fn(async () => h.sleeper.users),
  getPlayoffBracket: vi.fn(async () => h.sleeper.bracket ?? []),
}))

const { SleeperAdapter } = await import('@/lib/league-import/adapters/sleeper/SleeperAdapter')
const { seasonPlacementUpdate } = await import('@/lib/league-import/seasonPlacement')
const { championTeamLink } = await import('@/lib/league-import/championTeamLink')
const { syncLeagueHistory } = await import('@/lib/league/syncLeagueHistory')
const { recordImportedGuillyChampions } = await import('@/lib/guillotine/recordImportedGuillyChampions')

/** Four teams. 4 goes after week 1, 3 after week 2, 1 after week 3; team 2 wins. Both of the last two score on. */
const WEEKS = [[110, 100, 90, 80], [100, 90, 80, 0], [90, 100, 0, 0], [120, 100, 0, 0]]
const matchupsByWeek = WEEKS.map((points, w) => ({ week: w + 1, matchups: points.map((p, i) => ({ roster_id: i + 1, matchup_id: null, points: p })) }))
const chopped = [3, null, 2, 1]
const roster = (eliminated: Array<number | null>) =>
  eliminated.map((week, i) => ({ roster_id: i + 1, owner_id: `u${i + 1}`, settings: { wins: 0, losses: 0, fpts: 400 - i, ...(week ? { eliminated: week } : {}) } }))
const users = [1, 2, 3, 4].map((n) => ({ user_id: `u${n}`, display_name: `Manager ${n}`, avatar: `pic${n}` }))
const league = (over: object = {}) => ({ league_id: 'L26', name: 'Guilly', sport: 'nfl', season: '2025', total_rosters: 4, status: 'complete', settings: { type: 3 }, ...over })

describe('the import and the daily update', () => {
  const normalize = (raw: object) => SleeperAdapter.normalize({ league: league(), rosters: roster(chopped), matchupsByWeek, winnersBracket: [], ...raw } as never)

  it('🛑 a Chopped league: the team Sleeper never chopped', async () => {
    expect((await normalize({})).season_placement).toEqual({ champion_source_team_id: '2', runner_up_source_team_id: '1', source: 'last_team_standing' })
  })

  it('🛑 a league chopped by hand: its scores', async () => {
    const n = await normalize({ league: league({ settings: { type: 0, best_ball: 1 } }), rosters: roster([null, null, null, null]) })
    expect(n.season_placement).toMatchObject({ champion_source_team_id: '2', runner_up_source_team_id: '1' })
  })

  it('names nobody while the season is on, or when a week could not be read', async () => {
    expect((await normalize({ league: league({ status: 'in_season' }), winnersBracket: undefined })).season_placement).toBeUndefined()
    const n = await normalize({ rosters: roster([null, null, null, null]), fetchWarnings: ['matchups week 3: Sleeper returned 500 after 3 attempts — data may be incomplete.'] })
    expect(n.season_placement).toMatchObject({ champion_source_team_id: null })
  })

  it('a finished season this read cannot name keeps the winner on file; an unfinished one clears it', () => {
    expect(seasonPlacementUpdate('complete', { championName: null, runnerUpName: null })).toEqual({})
    expect(seasonPlacementUpdate('complete', { championName: 'A', runnerUpName: null })).toEqual({ championName: 'A', runnerUpName: null })
    expect(seasonPlacementUpdate('in_season', { championName: null, runnerUpName: null })).toEqual({ championName: null, runnerUpName: null })
  })
})

describe('what is written', () => {
  const table = (name: string) => h.db.table(name) as Array<Record<string, any>>
  beforeEach(() => {
    h.db.reset()
    h.sleeper = { league: league({ league_id: 'L25' }), rosters: roster(chopped), users }
    table('league').push({ id: 'af', userId: 'me', platform: 'sleeper', platformLeagueId: 'L26', leagueType: 'guillotine', guillotineMode: null, settings: {} })
    for (const n of [1, 2, 3, 4]) table('leagueTeam').push({ id: `t${n}`, leagueId: 'af', externalId: String(n), platformUserId: `u${n}` })
    WEEKS.forEach((points, w) => points.forEach((pointsFor, i) =>
      table('weeklyMatchup').push({ id: `m${w}${i}`, leagueId: 'L25', seasonYear: 2025, week: w + 1, rosterId: String(i + 1), pointsFor })))
  })

  it('the winner’s team is linked once the season is over, and never from a standings rank', async () => {
    const season_placement = { champion_source_team_id: '2', runner_up_source_team_id: '1', source: 'last_team_standing' as const }
    expect(await championTeamLink('af', { league: { status: 'complete' }, season_placement } as never)).toEqual({ championTeamId: 't2' })
    expect(await championTeamLink('af', { league: { status: 'in_season' }, season_placement } as never)).toEqual({})
    expect(await championTeamLink('af', { league: { status: 'complete' } } as never)).toEqual({})
  })

  it('🛑 "Sync history" names the winner and the runner-up, chopped by Sleeper or by hand', async () => {
    await syncLeagueHistory('af', 'L25', 'me')
    expect(table('leagueSeason')[0]).toMatchObject({ season: 2025, championName: 'Manager 2', championTeamId: 't2', championAvatar: 'pic2', runnerUpName: 'Manager 1' })
    table('leagueSeason').length = 0
    h.sleeper.rosters = roster([null, null, null, null])
    // Sleeper still names the winner of the season before.
    h.sleeper.league = league({ league_id: 'L25', metadata: { latest_league_winner_roster_id: '3' } })
    await syncLeagueHistory('af', 'L25', 'me')
    expect(table('leagueSeason')[0]).toMatchObject({ championName: 'Manager 2', runnerUpName: 'Manager 1' })
  })

  const pastSeason = (over: object = {}) => {
    table('leagueDynastySeason').push({ id: 'd1', leagueId: 'af', season: 2025, platformLeagueId: 'L25', metadata: { seasonStatusAtSync: 'complete' }, ...over })
    for (const n of [1, 2, 3, 4]) table('seasonResult').push({ id: `r${n}`, leagueId: 'af', season: '2025', rosterId: String(n), champion: false })
    table('leagueSeason').push({
      id: 's1', leagueId: 'af', season: 2025, platformLeagueId: 'L25', status: 'complete', championName: null, championTeamId: null, championAvatar: null, runnerUpName: null,
      teamRecords: [1, 2, 3, 4].map((n) => ({ rosterId: n, ownerId: `u${n}`, managerName: `Manager ${n}`, managerAvatar: `https://sleepercdn.com/avatars/thumbs/pic${n}`, isChampion: false, isRunnerUp: false })),
    })
  }

  it('🛑 a past season already on file with no winner gets one, for the history and the Hall of Fame', async () => {
    pastSeason()
    expect(await recordImportedGuillyChampions('af')).toEqual({ recorded: 1 })
    expect(table('seasonResult').filter((r) => r.champion).map((r) => r.rosterId)).toEqual(['2'])
    expect(table('leagueSeason')[0]).toMatchObject({ championName: 'Manager 2', championTeamId: 't2', championAvatar: 'pic2', runnerUpName: 'Manager 1' })
    expect(table('leagueSeason')[0]!.teamRecords.filter((r: any) => r.isChampion || r.isRunnerUp).map((r: any) => [r.rosterId, r.isChampion])).toEqual([[1, false], [2, true]])
    // Done once: the next refresh has nothing to add.
    expect(await recordImportedGuillyChampions('af')).toEqual({ recorded: 0 })
  })

  it('leaves a season being played, a winner already on file and a league that is not Guilly alone', async () => {
    pastSeason({ metadata: { seasonStatusAtSync: 'in_season' } })
    table('leagueSeason')[0]!.status = 'in_season'
    expect(await recordImportedGuillyChampions('af')).toEqual({ recorded: 0 })

    table('leagueDynastySeason')[0]!.metadata = { seasonStatusAtSync: 'complete' }
    table('leagueSeason')[0]!.status = 'complete'
    table('seasonResult')[2]!.champion = true
    expect(await recordImportedGuillyChampions('af')).toEqual({ recorded: 0 })
    expect(table('leagueSeason')[0]!.championName).toBeNull()

    table('seasonResult')[2]!.champion = false
    table('league')[0]!.leagueType = 'redraft'
    expect(await recordImportedGuillyChampions('af')).toEqual({ recorded: 0 })
  })
})
