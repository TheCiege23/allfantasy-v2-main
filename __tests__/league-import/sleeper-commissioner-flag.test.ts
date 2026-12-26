// @vitest-environment node
/**
 * `League.isCommissioner` for a Sleeper league.
 *
 * Production, 2026-12-24: 1,191 Sleeper leagues and not one with the flag, while 187 of them had the
 * importer holding a commissioner's team. The import proved it and never saved it on the league, and the
 * one writer that did save it compared fields Sleeper does not send. Each case below runs the function
 * that WRITES the league, so removing the write turns it red.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  leagueUpsert: vi.fn(),
  leagueUpdate: vi.fn(async (_args: unknown) => ({})),
  leagueUpdateMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
  leagueCreate: vi.fn(async (_args: unknown): Promise<unknown> => {
    throw new Error('stop after the league row')
  }),
  leagueFindFirst: vi.fn(async (): Promise<unknown> => null),
  profileFindUnique: vi.fn(async (): Promise<unknown> => null),
  users: vi.fn(async (): Promise<unknown> => []),
  rosters: vi.fn(async (): Promise<unknown> => []),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: vi.fn(async () => null),
      findFirst: h.leagueFindFirst,
      upsert: h.leagueUpsert,
      update: h.leagueUpdate,
      updateMany: h.leagueUpdateMany,
      create: h.leagueCreate,
    },
    leagueNativeConversion: { findFirst: vi.fn(async () => null) },
    deletedLeagueTombstone: { findUnique: vi.fn(async () => null) },
    leagueTeam: { upsert: vi.fn(async () => ({})), findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    userProfile: { findUnique: h.profileFindUnique },
    sportsDataCache: { upsert: vi.fn(async () => ({})), findUnique: vi.fn(async () => null) },
    teamPerformance: { upsert: vi.fn(async () => ({})), findMany: vi.fn(async () => []) },
  },
}))
vi.mock('@/lib/sleeper-client', () => ({
  getLeagueUsers: h.users,
  getLeagueRosters: h.rosters,
  getLeagueMatchups: vi.fn(async () => []),
}))
vi.mock('@/lib/league-import/sleeper/importSurvival', () => ({
  importSleeperSurvival: vi.fn(async () => {}),
  importSleeperSurvivalById: vi.fn(async () => {}),
}))
vi.mock('@/lib/commentary-engine', () => ({ onMatchupCommentary: vi.fn(async () => null) }))

import { persistImportedLeagueFromNormalization } from '@/lib/league-import/ImportedLeagueCommitService'
import { clearLapsedSleeperCommissioner, sleeperSaysCommissioner } from '@/lib/league-import/sleeper/sleeperCommissioner'
import { processLeague } from '@/lib/league/sleeper-import-process'
import { upsertSleeperRankingImportLeague } from '@/lib/league/sleeper-ranking-import'

/** What Sleeper sends: `true` for every commissioner, `false` or `null` for everyone else. */
const USERS = [
  { user_id: 'founder', display_name: 'A', is_owner: true },
  { user_id: 'co-commish', display_name: 'B', is_owner: true },
  { user_id: 'member', display_name: 'C', is_owner: false },
  { user_id: 'newcomer', display_name: 'D', is_owner: null },
]
/** The real league object: no `commissioner_id`, and nothing about commissioners in `metadata`. */
const LEAGUE = { league_id: '999', name: 'League', total_rosters: 4, status: 'pre_draft', metadata: { auto_continue: 'on' }, settings: {} }

beforeEach(() => {
  vi.clearAllMocks()
  h.leagueUpsert.mockResolvedValue({ id: 'af-1', isCommissioner: false })
  h.users.mockResolvedValue(USERS)
  h.rosters.mockResolvedValue([])
  h.profileFindUnique.mockResolvedValue(null)
})

describe('sleeperSaysCommissioner', () => {
  it('says yes to every commissioner alike, and no to everyone else in the league', () => {
    expect(USERS.map((u) => sleeperSaysCommissioner(USERS, u.user_id))).toEqual([true, true, false, false])
  })

  it('does not answer when Sleeper did not: no id, no list, or a person who is not in it', () => {
    expect(sleeperSaysCommissioner(USERS, null)).toBeUndefined()
    expect(sleeperSaysCommissioner(null, 'founder')).toBeUndefined()
    expect(sleeperSaysCommissioner(USERS, 'stranger')).toBeUndefined()
  })
})

describe('the import people use saves what the gate proved', () => {
  const commit = (importerIsProvenCommissioner?: boolean) =>
    persistImportedLeagueFromNormalization({
      userId: 'u1',
      provider: 'sleeper',
      importerIsProvenCommissioner,
      normalized: {
        source: { source_provider: 'sleeper', source_league_id: '999', imported_at: '2026-12-24T00:00:00.000Z' },
        league: { name: 'League', sport: 'NFL', season: 2026, leagueSize: 4, isDynasty: false, scoring: null, rosterSize: null },
        rosters: [], standings: [], schedule: [], draft_picks: [], transactions: [], player_map: {}, scoring: null, coverage: {},
      } as never,
    }).catch((e: Error) => e.message)

  const created = () => (h.leagueCreate.mock.calls[0]![0] as { data: Record<string, unknown> }).data

  it('a proven commissioner lands on the league row', async () => {
    expect(await commit(true)).toBe('stop after the league row')
    expect(created().isCommissioner).toBe(true)
  })

  it('an unproven importer writes nothing, so an attestation already saved is never cleared', async () => {
    expect(await commit(false)).toBe('stop after the league row')
    expect(created()).not.toHaveProperty('isCommissioner')
  })
})

describe('the bulk import and the season renewal', () => {
  it.each(['founder', 'co-commish'])('%s is saved as a commissioner', async (id) => {
    await processLeague(LEAGUE, 'u1', 2026, 'NFL', id)
    expect(h.leagueUpdate).toHaveBeenCalledWith({ where: { id: 'af-1' }, data: { isCommissioner: true } })
  })

  it('a renewed season brings no Sleeper id, so it is read off the account', async () => {
    h.profileFindUnique.mockResolvedValue({ sleeperUserId: 'founder' })
    await processLeague(LEAGUE, 'u1', 2027, 'NFL')
    expect(h.leagueUpdate).toHaveBeenCalledWith({ where: { id: 'af-1' }, data: { isCommissioner: true } })
  })

  it('a member is not, and nothing is written when the league already agrees', async () => {
    await processLeague(LEAGUE, 'u1', 2026, 'NFL', 'member')
    expect(h.leagueUpdate).not.toHaveBeenCalled()
  })

  it('a former commissioner is corrected', async () => {
    h.leagueUpsert.mockResolvedValue({ id: 'af-1', isCommissioner: true })
    await processLeague(LEAGUE, 'u1', 2026, 'NFL', 'member')
    expect(h.leagueUpdate).toHaveBeenCalledWith({ where: { id: 'af-1' }, data: { isCommissioner: false } })
  })

  it('an unlinked account leaves the league as it was', async () => {
    h.leagueUpsert.mockResolvedValue({ id: 'af-1', isCommissioner: true })
    await processLeague(LEAGUE, 'u1', 2027, 'NFL')
    expect(h.leagueUpdate).not.toHaveBeenCalled()
  })
})

describe('the career rankings import', () => {
  const written = () => h.leagueUpsert.mock.calls[0]![0] as { create: Record<string, unknown>; update: Record<string, unknown> }

  it('reads the member list, not the league fields Sleeper does not send', async () => {
    await upsertSleeperRankingImportLeague(LEAGUE, 'u1', 2025, 'NFL', 'co-commish')
    expect(written().create.isCommissioner).toBe(true)
    expect(written().update.isCommissioner).toBe(true)
  })

  it('a failed member read leaves the stored answer alone', async () => {
    h.users.mockRejectedValue(new Error('429'))
    await upsertSleeperRankingImportLeague(LEAGUE, 'u1', 2025, 'NFL', 'founder')
    expect(written().update).not.toHaveProperty('isCommissioner')
  })
})

describe('a refresh only ever clears', () => {
  const managers = new Map([['s1', 'u1'], ['s2', 'u2']])
  const clear = (rosters: { source_manager_id: string; is_commissioner?: boolean }[]) =>
    clearLapsedSleeperCommissioner({ leagueId: 'af-1', rosters, managerUserIds: managers })

  it('clears the flag only for an owner whose own team is no longer a commissioner', async () => {
    await clear([{ source_manager_id: 's1', is_commissioner: false }, { source_manager_id: 's2', is_commissioner: true }])
    expect(h.leagueUpdateMany).toHaveBeenCalledWith({
      where: { id: 'af-1', isCommissioner: true, userId: { in: ['u1'] } },
      data: { isCommissioner: false },
    })
  })

  it('writes nothing when no team is a commissioner: that is what a failed member read looks like', async () => {
    await clear([{ source_manager_id: 's1', is_commissioner: false }, { source_manager_id: 's2', is_commissioner: false }])
    expect(h.leagueUpdateMany).not.toHaveBeenCalled()
  })

  it('writes nothing when everyone we know is still a commissioner', async () => {
    await clear([{ source_manager_id: 's1', is_commissioner: true }, { source_manager_id: 'unknown', is_commissioner: false }])
    expect(h.leagueUpdateMany).not.toHaveBeenCalled()
  })
})
