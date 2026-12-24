// @vitest-environment node
/**
 * The account-wide lineup refresh asks Sleeper for each league's rosters first and runs the full league sync only
 * for the ones that moved (lib/import-os/collector/lineupRefresh.ts, 2026-12-24). Opening the home used to run that
 * sync for every league: about 20 s of processor time a round, on the thread rendering the page.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  teams: vi.fn(), records: vi.fn(), states: vi.fn(), rosters: vi.fn(), stampStates: vi.fn(), stampLeagues: vi.fn(), stampRosters: vi.fn(), sync: vi.fn(), live: vi.fn(),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    // The caller's own leagues, and (asked by league) the stored records.
    leagueTeam: { findMany: (q: { where: { claimedByUserId?: string } }) => (q.where.claimedByUserId ? h.teams(q) : h.records(q)) },
    leagueSyncState: { findMany: h.states, updateMany: h.stampStates },
    roster: { findMany: h.rosters, updateMany: h.stampRosters },
    league: { updateMany: h.stampLeagues },
  },
}))
vi.mock('@/lib/import-os/collector/syncConnectedSleeperLeague', () => ({ syncConnectedLeague: h.sync }))
vi.mock('@/lib/sleeper-client', () => ({ getLeagueRosters: h.live }))

import { RECENT_ATTEMPT_MS, refreshLineupsNow } from '@/lib/import-os/collector/lineupRefresh'

const NOW = new Date('2026-12-24T16:40:00.000Z')
const team = (id: string, platform = 'sleeper') => ({ league: { platform, platformLeagueId: id, season: 2026, sport: 'NFL' } })
/** What Sleeper answers for one roster. */
const live = (roster_id: number, starters: Array<string | null>, over: Record<string, unknown> = {}) => ({
  roster_id, owner_id: `u${roster_id}`, players: ['a', 'b', 'c', 'd'], starters, reserve: null, taxi: null,
  settings: { wins: 9, losses: 6 }, ...over,
})
/** What the last sync stored for one roster. */
const stored = (teamId: string, starters: string[], over: Record<string, unknown> = {}, leagueId = 'af-1') => ({
  leagueId,
  playerData: { source_team_id: teamId, source_manager_id: `u${teamId}`, players: ['d', 'c', 'b', 'a'], starters, reserve: [], taxi: [], ...over },
})

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset()
  h.states.mockResolvedValue([])
  h.stampStates.mockResolvedValue({ count: 1 })
  h.stampLeagues.mockResolvedValue({ count: 1 })
  h.stampRosters.mockResolvedValue({ count: 2 })
  h.sync.mockResolvedValue({ status: 'completed', rosterChangedLeagueIds: ['af-1'] })
  h.teams.mockResolvedValue([team('1')])
  h.live.mockResolvedValue([live(1, ['a', null, 'b']), live(2, ['c', 'd', 'a'])])
  h.rosters.mockResolvedValue([stored('1', ['a', '0', 'b']), stored('2', ['c', 'd', 'a'])])
  h.records.mockResolvedValue(['af-1', 'af-2'].flatMap((leagueId) => ['1', '2'].map((externalId) => ({ leagueId, externalId, wins: 9, losses: 6, ties: 0 }))))
})

const statuses = async (input: Partial<Parameters<typeof refreshLineupsNow>[0]> = {}) =>
  (await refreshLineupsNow({ userId: 'me', now: NOW, ...input })).attempted.map((a) => a.status)

describe('the account-wide lineup refresh checks before it syncs', () => {
  it('a league whose lineups have not moved costs one request and no sync', async () => {
    expect(await statuses()).toEqual(['unchanged'])
    expect(h.live).toHaveBeenCalledTimes(1)
    expect(h.sync).not.toHaveBeenCalled()
  })

  it.each([
    ['a benched starter', () => h.live.mockResolvedValue([live(1, ['c', null, 'b']), live(2, ['c', 'd', 'a'])])],
    ['two starters swapping slots', () => h.live.mockResolvedValue([live(1, ['b', null, 'a']), live(2, ['c', 'd', 'a'])])],
    ['an added player', () => h.live.mockResolvedValue([live(1, ['a', null, 'b'], { players: ['a', 'b', 'c', 'd', 'e'] }), live(2, ['c', 'd', 'a'])])],
    ['a player moved to IR', () => h.live.mockResolvedValue([live(1, ['a', null, 'b'], { reserve: ['d'] }), live(2, ['c', 'd', 'a'])])],
    ['a taxi move', () => h.live.mockResolvedValue([live(1, ['a', null, 'b'], { taxi: ['d'] }), live(2, ['c', 'd', 'a'])])],
    ['a team changing hands', () => h.live.mockResolvedValue([live(1, ['a', null, 'b'], { owner_id: 'someone-new' }), live(2, ['c', 'd', 'a'])])],
    ['a week being decided', () => h.live.mockResolvedValue([live(1, ['a', null, 'b'], { settings: { wins: 10, losses: 6 } }), live(2, ['c', 'd', 'a'])])],
    ['a team we have never stored', () => h.rosters.mockResolvedValue([stored('1', ['a', '0', 'b'])])],
    ['a league with nothing stored', () => h.rosters.mockResolvedValue([])],
    ['another member’s copy of the league being behind', () => h.rosters.mockResolvedValue([
      stored('1', ['a', '0', 'b']), stored('2', ['c', 'd', 'a']),
      stored('1', ['c', '0', 'b'], {}, 'af-2'), stored('2', ['c', 'd', 'a'], {}, 'af-2'),
    ])],
  ])('%s runs the full sync', async (_what, arrange) => {
    arrange()
    expect(await statuses()).toEqual(['refreshed'])
    expect(h.sync).toHaveBeenCalledTimes(1)
  })

  it('reports a sync that changed nothing as unchanged, so the page is not rebuilt for it', async () => {
    h.teams.mockResolvedValue([team('9', 'espn')])
    h.sync.mockResolvedValue({ status: 'completed', rosterChangedLeagueIds: [] })
    expect(await statuses()).toEqual(['unchanged'])
    expect(h.live).not.toHaveBeenCalled()
  })

  it('Sleeper not answering is a failure, never "unchanged", and never leaks the error', async () => {
    h.live.mockRejectedValue(new Error('https://api.example/x?token=secret'))
    const out = await refreshLineupsNow({ userId: 'me', now: NOW })
    expect(out.attempted.map((a) => a.status)).toEqual(['failed'])
    expect(JSON.stringify(out)).not.toContain('secret')
    expect(h.sync).not.toHaveBeenCalled()
    expect(h.stampStates).not.toHaveBeenCalled()
  })

  it('an empty answer is not proof that nothing moved', async () => {
    h.live.mockResolvedValue([])
    expect(await statuses()).toEqual(['refreshed'])
    expect(h.sync).toHaveBeenCalledTimes(1)
  })

  it('records the check as fresh without pushing back the background worker’s own sync', async () => {
    await statuses()
    expect(h.stampStates).toHaveBeenCalledTimes(1)
    const { where, data } = h.stampStates.mock.calls[0][0]
    expect(where).toEqual({ runKey: { in: ['sleeper:1:2026:active'] } })
    // The worker picks leagues by `lastAttemptedSyncAt`. Touching it here would delay their score updates.
    expect(data).toEqual({ lastSuccessfulSyncAt: expect.any(Date) })
    expect(h.stampLeagues.mock.calls[0][0]).toEqual({
      where: { platform: 'sleeper', platformLeagueId: { in: ['1'] }, season: 2026 },
      data: { lastSyncedAt: expect.any(Date) },
    })
    // "Lineups as of" reads this. Without it a lineup checked a minute ago would show as hours old.
    expect(h.stampRosters.mock.calls[0][0]).toEqual({
      where: { league: { platform: 'sleeper', platformLeagueId: { in: ['1'] }, season: 2026 } },
      data: { updatedAt: expect.any(Date) },
    })
  })

  it('a league checked in the last few minutes is not checked again', async () => {
    h.states.mockResolvedValue([{ runKey: 'sleeper:1:2026:active', lastAttemptedSyncAt: null, lastSuccessfulSyncAt: new Date(NOW.getTime() - RECENT_ATTEMPT_MS / 2) }])
    expect(await statuses()).toEqual([])
    expect(h.live).not.toHaveBeenCalled()
  })

  it('naming one league still runs its full sync', async () => {
    expect(await statuses({ leagueId: 'af-1' })).toEqual(['refreshed'])
    expect(h.live).not.toHaveBeenCalled()
  })
})
