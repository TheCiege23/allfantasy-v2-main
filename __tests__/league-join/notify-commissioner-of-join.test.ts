import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: { findUnique: vi.fn() },
  leagueTeam: { count: vi.fn() },
  userProfile: { findFirst: vi.fn(), findMany: vi.fn() },
  appUser: { findUnique: vi.fn() },
  dispatch: vi.fn(async () => undefined),
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: m.league, leagueTeam: m.leagueTeam, userProfile: m.userProfile, appUser: m.appUser } }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.dispatch }))

const { notifyCommissionerOfJoin } = await import('@/lib/league-join/notifyCommissionerOfJoin')

describe('the league owner is told when a manager joins, with the fill count', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.league.findUnique.mockResolvedValue({ name: 'The Ciege NBA Guilly', userId: 'owner', leagueSize: 16 })
    m.leagueTeam.count.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => (where.claimedByUserId ? 3 : 16))
    m.userProfile.findFirst.mockResolvedValue({ displayName: 'Steve', sleeperUsername: null })
    m.userProfile.findMany.mockResolvedValue([])
    m.appUser.findUnique.mockResolvedValue(null)
  })

  it('sends "Steve joined … — 3/16 spots filled" to the owner as a commissioner alert', async () => {
    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'steve' })
    expect(m.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      userIds: ['owner'],
      category: 'commissioner_alerts',
      title: 'Steve joined The Ciege NBA Guilly',
      body: '3/16 spots filled.',
      leagueId: 'L1',
      actionHref: '/league/L1',
    }))
    // Counts claimed seats, the same claim that makes someone a member.
    expect(m.leagueTeam.count).toHaveBeenCalledWith({ where: { leagueId: 'L1', claimedByUserId: { not: null } } })
  })

  it('says when the league is full', async () => {
    m.leagueTeam.count.mockResolvedValue(16)
    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'steve' })
    expect(m.dispatch.mock.calls[0][0].body).toBe('16/16 spots filled. Your league is full.')
  })

  it('does not notify the owner about their own join', async () => {
    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'owner' })
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it.each([8, 16])('adds a private FYI for a valid invite at Career Level %s, four levels away', async (xpLevel) => {
    m.league.findUnique.mockResolvedValue({
      name: 'Tree Keeper', userId: 'owner', leagueSize: 12,
      settings: { creatorRankLevel: 12, classExceptions: [{ userId: 'steve', grantedBy: 'owner', via: 'request' }] },
    })
    m.userProfile.findMany.mockResolvedValue([{ userId: 'steve', xpLevel }])
    m.appUser.findUnique.mockResolvedValue({ username: 'steve', displayName: 'Steve' })

    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'steve', inviteAlert: 'all-joins' })

    expect(m.dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      userIds: ['owner'],
      category: 'commissioner_alerts',
      title: '@steve joined Tree Keeper',
      body: `They joined by invite at Career Level ${xpLevel}, outside your usual range of 9–15. 3/12 spots filled.`,
      meta: expect.objectContaining({ joinerUserId: 'steve', userCareerLevel: xpLevel, leagueCareerLevel: 12 }),
      dedupePrefix: 'league_member_joined:L1:steve',
      skipChannels: { email: true, sms: true },
    }))
  })

  it('keeps a gap of exactly three levels in range', async () => {
    m.league.findUnique.mockResolvedValue({
      name: 'Tree Keeper', userId: 'owner', leagueSize: 12, settings: { creatorRankLevel: 12 },
    })
    m.userProfile.findMany.mockResolvedValue([{ userId: 'steve', xpLevel: 9 }])

    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'steve', inviteAlert: 'outside-band-only' })
    expect(m.dispatch).not.toHaveBeenCalled()
    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'steve', inviteAlert: 'all-joins' })
    expect(m.dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: '3/12 spots filled.' }))
  })

  it('falls back to the team count when the league has no size', async () => {
    m.league.findUnique.mockResolvedValue({ name: 'L', userId: 'owner', leagueSize: null })
    m.userProfile.findFirst.mockResolvedValue(null)
    await notifyCommissionerOfJoin({ leagueId: 'L1', joinerUserId: 'x' })
    expect(m.dispatch.mock.calls[0][0]).toMatchObject({ title: 'A new manager joined L', body: '3/16 spots filled.' })
  })
})
