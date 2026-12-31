// @vitest-environment node
/**
 * Player news → TEAM followers (owner's call, 2026-10-03). Someone who follows a team hears its
 * news and injuries under `followed_teams` — minus anyone already told through a roster or a player
 * follow (one story, one buzz), only for a story that maps to ONE team, and within the daily cap.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  newsFind: vi.fn(),
  newsUpdate: vi.fn(),
  rosterFind: vi.fn(),
  dispatch: vi.fn(),
  classify: vi.fn(),
  playerFollowers: vi.fn(),
  teamFollowers: vi.fn(),
  resolveTeam: vi.fn(),
  cap: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    playerNewsRecord: { findMany: h.newsFind, updateMany: h.newsUpdate },
    // No imported team is claimed here (lib/notifications/importedRosterAccounts.ts).
    $queryRawUnsafe: async () => [],
    redraftRosterPlayer: { findMany: h.rosterFind },
    // The registry the story is bound to: the team followers hear about is HIS team from here.
    playerIdentityMap: {
      findMany: async () => [{ id: 'pim-love', canonicalName: 'Jordan Love', position: 'QB', currentTeam: 'GB', sleeperId: '7083' }],
    },
  },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))
vi.mock('@/lib/news/player-news-category', () => ({ classifyPlayerNewsCategory: h.classify }))
vi.mock('@/lib/follows/playerFollows', () => ({ listFollowerIdsForPlayerIdentity: h.playerFollowers }))
vi.mock('@/lib/follows/teamFollows', () => ({ listFollowerIdsForTeam: h.teamFollowers }))
vi.mock('@/lib/follows/teamFollowAlerts', () => ({ resolveNewsTeam: h.resolveTeam, withinTeamFollowDailyCap: h.cap }))
vi.mock('@/lib/notifications/playerNewsRepeatGuard', () => ({
  alreadyToldAbout: async () => new Set<string>(),
  recordToldAbout: async () => undefined,
}))

import { dispatchPendingPlayerNewsNotifications } from '@/lib/notifications/PlayerNewsNotificationService'

const ROW = {
  id: 'news-1',
  sport: 'NFL',
  playerName: 'Jordan Love',
  team: 'Packers',
  headline: 'Love (knee) ruled out for Sunday',
  body: null,
  impact: 'medium',
}

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.newsFind.mockResolvedValue([ROW])
  h.newsUpdate.mockResolvedValue({ count: 1 })
  h.dispatch.mockResolvedValue({ requested: 1, delivered: 1, suppressed: 0, failed: 0 })
  h.classify.mockReturnValue('injury')
  h.rosterFind.mockResolvedValue([])
  h.playerFollowers.mockResolvedValue([])
  h.teamFollowers.mockResolvedValue([])
  h.resolveTeam.mockResolvedValue('GB')
  h.cap.mockImplementation(async (ids: string[]) => ids)
})

const teamCalls = () => h.dispatch.mock.calls.map((c) => c[0]).filter((p) => p.category === 'followed_teams')

describe('team followers', () => {
  it('a team follower is told under followed_teams, with no league, keyed to the resolved team', async () => {
    h.teamFollowers.mockResolvedValue(['fan-1'])
    const out = await dispatchPendingPlayerNewsNotifications()
    // Fed the bound player's registry team, never the row's tag ('Packers' here) — see
    // __tests__/player-news-alert-binding.test.ts for the opponent-tag case this prevents.
    expect(h.resolveTeam).toHaveBeenCalledWith('NFL', 'GB', null)
    expect(h.teamFollowers).toHaveBeenCalledWith('NFL', 'GB')
    expect(teamCalls()).toHaveLength(1)
    expect(teamCalls()[0]).toMatchObject({
      userIds: ['fan-1'],
      category: 'followed_teams',
      leagueId: null,
      severity: 'high',
      dedupePrefix: expect.stringMatching(/^team-injury-news:/),
      meta: expect.objectContaining({ followedTeam: 'GB' }),
    })
    expect(out).toMatchObject({ notified: 1, teamFollowerRecipients: 1, noRoster: 0 })
  })

  it('🛑 someone who rosters the player, or follows him, is told ONCE — by that path, not again as a team fan', async () => {
    h.rosterFind.mockResolvedValue([{ playerName: 'Jordan Love', team: null, sport: 'NFL', roster: { ownerId: 'mgr-1', leagueId: 'lg-1' } }])
    h.playerFollowers.mockResolvedValue(['pfan-1'])
    h.teamFollowers.mockResolvedValue(['mgr-1', 'pfan-1', 'tfan-1'])
    await dispatchPendingPlayerNewsNotifications()
    expect(teamCalls()).toHaveLength(1)
    expect(teamCalls()[0].userIds).toEqual(['tfan-1'])
    const everyone = h.dispatch.mock.calls.flatMap((c) => c[0].userIds)
    expect(everyone.sort()).toEqual(['mgr-1', 'pfan-1', 'tfan-1'])
  })

  it('a story that maps to no single team tells no team follower', async () => {
    h.resolveTeam.mockResolvedValue(null)
    h.teamFollowers.mockResolvedValue(['fan-1'])
    const out = await dispatchPendingPlayerNewsNotifications()
    expect(h.teamFollowers).not.toHaveBeenCalled()
    expect(teamCalls()).toHaveLength(0)
    expect(out.noRoster).toBe(1)
  })

  it('🛑 a fantasy column is not sent to team followers — player followers still get it (2026-11-24)', async () => {
    h.newsFind.mockResolvedValue([{ ...ROW, impact: 'high', headline: 'Fantasy notebook: Karabell on Jordan Love, Jayden Reed, more' }])
    h.classify.mockReturnValue('player_news')
    h.playerFollowers.mockResolvedValue(['pfan-1'])
    h.teamFollowers.mockResolvedValue(['tfan-1'])
    const out = await dispatchPendingPlayerNewsNotifications()
    expect(h.teamFollowers).not.toHaveBeenCalled()
    expect(h.cap).not.toHaveBeenCalledWith(['tfan-1'])
    const everyone = h.dispatch.mock.calls.flatMap((c) => c[0].userIds)
    expect(everyone).toContain('pfan-1')
    expect(everyone).not.toContain('tfan-1')
    expect(out).toMatchObject({ teamFollowFantasySkipped: 1, teamFollowerRecipients: 0 })
  })

  it('🛑 a sportsbook ad is not sent to team followers — player followers still get it (2026-11-24)', async () => {
    h.newsFind.mockResolvedValue([{ ...ROW, impact: 'high', headline: 'Packers vs. Bears odds, picks, prediction: Jordan Love best bets from expert' }])
    h.classify.mockReturnValue('player_news')
    h.playerFollowers.mockResolvedValue(['pfan-1'])
    h.teamFollowers.mockResolvedValue(['tfan-1'])
    const out = await dispatchPendingPlayerNewsNotifications()
    expect(h.teamFollowers).not.toHaveBeenCalled()
    const everyone = h.dispatch.mock.calls.flatMap((c) => c[0].userIds)
    expect(everyone).toContain('pfan-1')
    expect(everyone).not.toContain('tfan-1')
    expect(out).toMatchObject({ teamFollowSportsbookSkipped: 1, teamFollowFantasySkipped: 0, teamFollowerRecipients: 0 })
  })

  it('people over today\'s cap are not told, and are counted', async () => {
    h.teamFollowers.mockResolvedValue(['fan-1', 'fan-2'])
    h.cap.mockImplementation(async (ids: string[]) => ids.filter((id) => id !== 'fan-2'))
    const out = await dispatchPendingPlayerNewsNotifications()
    expect(teamCalls()[0].userIds).toEqual(['fan-1'])
    expect(out).toMatchObject({ teamFollowerRecipients: 1, teamFollowCapped: 1 })
  })

  it('low-impact, non-injury news is never sent to team followers (the sender\'s own filter)', async () => {
    h.classify.mockReturnValue('general')
    h.teamFollowers.mockResolvedValue(['fan-1'])
    await dispatchPendingPlayerNewsNotifications()
    expect(teamCalls()).toHaveLength(0)
  })

  it('follows unavailable (null) is skipped, not an error', async () => {
    h.teamFollowers.mockResolvedValue(null)
    const out = await dispatchPendingPlayerNewsNotifications()
    expect(teamCalls()).toHaveLength(0)
    expect(out.noRoster).toBe(1)
  })
})
