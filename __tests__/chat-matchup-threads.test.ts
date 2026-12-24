import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  myTeams: vi.fn(),
  opponents: vi.fn(),
  teamFindMany: vi.fn(),
  factFindMany: vi.fn(),
  cacheFindMany: vi.fn(),
  cacheUpsert: vi.fn(),
  createThread: vi.fn(),
  railFeed: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    leagueTeam: { findMany: h.teamFindMany },
    matchupFact: { findMany: h.factFindMany },
    sportsDataCache: { findMany: h.cacheFindMany, upsert: h.cacheUpsert },
  },
}))
vi.mock('@/lib/platform/chat-service', () => ({ createPlatformThread: h.createThread }))
vi.mock('@/lib/core-app/sleeperRailFeed', async (original) => ({
  ...(await original<typeof import('@/lib/core-app/sleeperRailFeed')>()),
  sleeperRailFeed: h.railFeed,
}))

import { ensureMatchupThreadsForUser, refreshMatchupRooms } from '@/lib/chat-core/matchupThreads'

const WEEK = { season: 2026, week: 1 }

const opponent = (over: Record<string, unknown>) => ({ leagueId: 'l1', externalId: '2', ...over })

beforeEach(() => {
  vi.clearAllMocks()
  // One table, two questions: which teams are mine, and who is across from me.
  h.teamFindMany.mockImplementation(async (args: { where: { claimedByUserId?: string } }) =>
    args.where.claimedByUserId ? h.myTeams() : h.opponents(),
  )
  h.myTeams.mockReturnValue([{ leagueId: 'l1', externalId: '1' }])
  h.factFindMany.mockResolvedValue([{ leagueId: 'l1', teamA: '1', teamB: '2' }])
  h.opponents.mockReturnValue([opponent({ claimedByUserId: 'u2', ownerName: 'Jordan', teamName: 'Team Jordan' })])
  h.cacheFindMany.mockResolvedValue([])
  h.cacheUpsert.mockResolvedValue({})
  h.createThread.mockResolvedValue({ id: 'thread-1' })
})

describe('matchup threads', () => {
  it('creates a room for this week’s opponent', async () => {
    const out = await ensureMatchupThreadsForUser('u1', WEEK)

    expect(out).toMatchObject({ created: 1 })
    expect(h.createThread.mock.calls[0][0]).toMatchObject({
      creatorUserId: 'u1',
      threadType: 'group',
      memberUserIds: ['u2'],
    })
  })

  it('names the room after the opponent and week', async () => {
    await ensureMatchupThreadsForUser('u1', WEEK)
    expect(h.createThread.mock.calls[0][0].title).toBe('Week 1 · Team Jordan')
  })

  /*
   * `platformUserId` holds the PROVIDER's user id: 1,044 teams carry one and 13
   * of those are real app users. Pairing on it would put strangers in a room.
   */
  it('finds the viewer’s teams by the real ownership link only', async () => {
    await ensureMatchupThreadsForUser('u1', WEEK)
    expect(h.teamFindMany.mock.calls[0][0].where).toEqual({ claimedByUserId: 'u1' })
  })

  it('skips a matchup whose opponent is not an AllFantasy user', async () => {
    h.opponents.mockReturnValue([opponent({ claimedByUserId: null, ownerName: 'Ghost', teamName: 'Ghost' })])

    const out = await ensureMatchupThreadsForUser('u1', WEEK)

    expect(out).toMatchObject({ created: 0, unclaimed: 1 })
    expect(h.createThread).not.toHaveBeenCalled()
  })

  it('does not pair somebody with themselves', async () => {
    h.opponents.mockReturnValue([opponent({ claimedByUserId: 'u1', ownerName: 'Me', teamName: 'Me' })])

    const out = await ensureMatchupThreadsForUser('u1', WEEK)

    expect(out).toMatchObject({ created: 0, unclaimed: 1 })
  })

  /* Reopening the list every few seconds must not create a room every time. */
  it('reuses a room it already made', async () => {
    h.cacheFindMany.mockImplementation(async (args: { where: { cacheKey: { in: string[] } } }) =>
      args.where.cacheKey.in.map((cacheKey) => ({ cacheKey, data: { threadId: 'thread-1' } })),
    )

    const out = await ensureMatchupThreadsForUser('u1', WEEK)

    expect(out).toMatchObject({ existing: 1, created: 0 })
    expect(h.createThread).not.toHaveBeenCalled()
  })

  /* "No room yet" is what makes one, so a read that failed must not be taken for it. */
  it('makes no second room when it cannot tell whether one exists', async () => {
    h.cacheFindMany.mockRejectedValue(new Error('db down'))

    expect(await ensureMatchupThreadsForUser('u1', WEEK)).toMatchObject({ created: 0 })
    expect(h.createThread).not.toHaveBeenCalled()
  })

  /* It was two queries per league, one after another, before the DM list could answer. */
  it('asks the same number of questions for forty leagues as for one', async () => {
    const leagues = Array.from({ length: 40 }, (_, i) => `l${i}`)
    h.myTeams.mockReturnValue(leagues.map((leagueId) => ({ leagueId, externalId: '1' })))
    h.factFindMany.mockResolvedValue(leagues.map((leagueId) => ({ leagueId, teamA: '1', teamB: '2' })))
    h.opponents.mockReturnValue(leagues.map((leagueId) => opponent({ leagueId, claimedByUserId: null })))

    expect(await ensureMatchupThreadsForUser('u1', WEEK)).toMatchObject({ unclaimed: 40 })
    expect(h.cacheFindMany).toHaveBeenCalledTimes(1)
    expect(h.teamFindMany).toHaveBeenCalledTimes(2)
  })

  it('takes each opponent from their own league', async () => {
    h.myTeams.mockReturnValue([{ leagueId: 'l1', externalId: '1' }, { leagueId: 'l2', externalId: '1' }])
    h.factFindMany.mockResolvedValue([
      { leagueId: 'l1', teamA: '1', teamB: '2' },
      { leagueId: 'l2', teamA: '2', teamB: '1' },
    ])
    h.opponents.mockReturnValue([
      opponent({ leagueId: 'l2', claimedByUserId: 'u3', teamName: 'Two' }),
      opponent({ leagueId: 'l1', claimedByUserId: 'u2', teamName: 'One' }),
    ])

    await ensureMatchupThreadsForUser('u1', WEEK)

    expect(h.createThread.mock.calls.map(([a]) => [a.title, a.memberUserIds])).toEqual([
      ['Week 1 · One', ['u2']],
      ['Week 1 · Two', ['u3']],
    ])
  })

  it('keys a pairing the same way whichever side is listed first', async () => {
    await ensureMatchupThreadsForUser('u1', WEEK)
    const keyA = h.cacheUpsert.mock.calls[0][0].where.cacheKey

    h.cacheUpsert.mockClear()
    h.myTeams.mockReturnValue([{ leagueId: 'l1', externalId: '2' }])
    h.factFindMany.mockResolvedValue([{ leagueId: 'l1', teamA: '2', teamB: '1' }])
    h.opponents.mockReturnValue([opponent({ externalId: '1', claimedByUserId: 'u2', ownerName: 'X', teamName: 'X' })])

    await ensureMatchupThreadsForUser('u1', WEEK)

    expect(h.cacheUpsert.mock.calls[0][0].where.cacheKey).toBe(keyA)
  })

  it('ignores matchups the viewer is not in', async () => {
    h.factFindMany.mockResolvedValue([{ leagueId: 'l1', teamA: '7', teamB: '8' }])

    expect(await ensureMatchupThreadsForUser('u1', WEEK)).toMatchObject({ created: 0, unclaimed: 0 })
  })

  it('does nothing for somebody who owns no team', async () => {
    h.myTeams.mockReturnValue([])

    expect(await ensureMatchupThreadsForUser('u1', WEEK)).toMatchObject({ created: 0 })
    expect(h.factFindMany).not.toHaveBeenCalled()
  })

  it('ignores a signed-out visitor or a nonsense week', async () => {
    expect(await ensureMatchupThreadsForUser(null, WEEK)).toMatchObject({ created: 0 })
    expect(await ensureMatchupThreadsForUser('u1', { season: NaN, week: 1 })).toMatchObject({ created: 0 })
    expect(h.teamFindMany).not.toHaveBeenCalled()
  })

  /* A thread list that failed because a room could not be made would be worse. */
  it('never throws when the database is unhappy', async () => {
    h.factFindMany.mockRejectedValue(new Error('db down'))

    expect(await ensureMatchupThreadsForUser('u1', WEEK)).toMatchObject({ created: 0 })
  })

  it('does not index a thread that failed to create', async () => {
    h.createThread.mockResolvedValue(null)

    const out = await ensureMatchupThreadsForUser('u1', WEEK)

    expect(out).toMatchObject({ created: 0 })
    expect(h.cacheUpsert).not.toHaveBeenCalled()
  })
})

/* Runs after the list has answered, so a slow week read can never hold up somebody's DMs. */
describe('refreshing the rooms in the background', () => {
  const NOW = Date.UTC(2026, 9, 1)
  const MINUTE = 60_000
  const regular = { season: '2026', season_type: 'regular', week: 4 }

  it('makes this week’s rooms, then leaves the same person alone for ten minutes', async () => {
    h.railFeed.mockResolvedValue(regular)

    await refreshMatchupRooms('bg-1', NOW)
    await refreshMatchupRooms('bg-1', NOW + 8 * 1000)
    expect(h.railFeed).toHaveBeenCalledTimes(1)
    expect(h.createThread.mock.calls[0][0].title).toBe('Week 4 · Team Jordan')

    await refreshMatchupRooms('bg-1', NOW + 11 * MINUTE)
    expect(h.railFeed).toHaveBeenCalledTimes(2)
  })

  it('makes no room outside the regular season', async () => {
    h.railFeed.mockResolvedValue({ season: '2026', season_type: 'post', week: 1 })
    await refreshMatchupRooms('bg-2', NOW)
    expect(h.teamFindMany).not.toHaveBeenCalled()
  })

  it('never throws when the week cannot be read, and asks again on the next visit', async () => {
    h.railFeed.mockRejectedValueOnce(new Error('sleeper is down')).mockResolvedValue(regular)
    await expect(refreshMatchupRooms('bg-3', NOW)).resolves.toBeUndefined()
    await refreshMatchupRooms('bg-3', NOW + 8 * 1000)
    expect(h.createThread).toHaveBeenCalledTimes(1)
  })
})
