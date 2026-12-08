// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  membership: vi.fn(), entitlement: vi.fn(), history: vi.fn(), members: vi.fn(), notify: vi.fn(),
  cache: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  rosters: vi.fn(), pools: vi.fn(), news: vi.fn(), nativeMembers: vi.fn(), users: vi.fn(),
  board: vi.fn(), storeBoard: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {
  sportsDataCache: m.cache, roster: { findMany: m.rosters }, draftPoolCache: { findMany: m.pools },
  playerNewsRecord: { findMany: m.news }, redraftLeagueMember: { findMany: m.nativeMembers }, appUser: { findMany: m.users },
  $transaction: async (run: (tx: { sportsDataCache: typeof m.cache }) => Promise<unknown>) => run({ sportsDataCache: m.cache }),
} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueMembership: m.membership }))
vi.mock('@/lib/subscription/EntitlementResolver', () => ({ EntitlementResolver: class { resolveForUser = m.entitlement } }))
vi.mock('@/lib/mock-draft/historyLoader', () => ({ readLeagueMockHistory: m.history }))
vi.mock('@/lib/mock-draft/weeklyBoardStore', () => ({
  buildWeeklyMockBoard: m.board,
  storeWeeklyMockBoards: m.storeBoard,
}))
vi.mock('@/lib/league-chat/leagueMemberIds', () => ({ getLeagueMemberUserIds: m.members }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.notify }))

import { readMockWeeklyRefreshStatus, refreshWeeklyLeagueMocks, setMockWeeklyRefresh } from '@/lib/mock-draft/weeklyRefresh'

const start = new Date('2026-12-08T15:00:00Z')
const nextWeek = new Date('2026-12-15T15:00:00Z')
const retryAt = new Date('2026-12-15T16:00:00Z')
type MemoryRow = { cacheKey: string; expiresAt: Date; data: Record<string, unknown> }
let row: MemoryRow | undefined

beforeEach(() => {
  vi.resetAllMocks()
  row = undefined
  m.membership.mockResolvedValue({ ok: true, access: { isCommissioner: true, leagueSport: 'NFL' } })
  m.entitlement.mockResolvedValue({ hasAccess: true })
  m.history.mockResolvedValue({ status: 'ready', leagueId: 'league', profiles: {} })
  m.members.mockResolvedValue(['commissioner', 'claimed-manager'])
  m.nativeMembers.mockResolvedValue([{ userId: 'commissioner' }, { userId: 'member' }])
  m.users.mockResolvedValue([{ id: 'roster-owner' }])
  m.notify.mockResolvedValue({ failed: 0 })
  m.rosters.mockImplementation(async (args) => args.select.playerData
    ? [{ id: 'team', playerData: { players: ['p1', 'p2'] } }]
    : [{ platformUserId: 'roster-owner', managerUserId: null }, { platformUserId: 'provider-id', managerUserId: null }])
  m.pools.mockResolvedValue([])
  m.news.mockResolvedValue([])
  m.board.mockResolvedValue(null)
  const matches = (where: { cacheKey: string; expiresAt?: Date; data?: { equals: string } }) =>
    row && row.cacheKey === where.cacheKey &&
      (!where.expiresAt || row.expiresAt.getTime() === where.expiresAt.getTime()) &&
      (!where.data || row.data.batchId === where.data.equals)
  m.cache.findUnique.mockImplementation(async ({ where }) => matches(where) ? row : null)
  m.cache.findFirst.mockImplementation(async ({ where }) => matches(where) ? row : null)
  m.cache.findMany.mockImplementation(async ({ where }) => row && row.expiresAt <= where.expiresAt.lte ? [{ ...row }] : [])
  m.cache.upsert.mockImplementation(async ({ create }) => row ??= create)
  m.cache.updateMany.mockImplementation(async ({ where, data }) => {
    if (!row || !matches(where)) return { count: 0 }
    row = { ...row, ...data }
    return { count: 1 }
  })
  m.cache.deleteMany.mockImplementation(async ({ where }) => {
    if (!matches(where)) return { count: 0 }
    row = undefined
    return { count: 1 }
  })
})

describe('weekly league mock refresh', () => {
  it('requires a paid commissioner opt-in and shares only its public status', async () => {
    m.membership.mockResolvedValueOnce({ ok: true, access: { isCommissioner: false } })
    expect(await setMockWeeklyRefresh('league', 'member', true, start)).toMatchObject({ ok: false, status: 404 })
    m.entitlement.mockResolvedValueOnce({ hasAccess: false })
    expect(await setMockWeeklyRefresh('league', 'commissioner', true, start)).toMatchObject({ ok: false, status: 403 })
    expect(m.cache.upsert).not.toHaveBeenCalled()

    expect(await setMockWeeklyRefresh('league', 'commissioner', true, start)).toMatchObject({ ok: true, weekly: { enabled: true } })
    expect(await readMockWeeklyRefreshStatus('league', false)).toEqual({
      enabled: true, canManage: false, changedAt: null, checkedAt: null, changes: [],
    })
  })

  it('sets a baseline silently and ignores lineup-only changes', async () => {
    await setMockWeeklyRefresh('league', 'commissioner', true, start)
    expect(await refreshWeeklyLeagueMocks(start)).toMatchObject({ examined: 1, baselined: 1, notified: 0 })
    expect(row?.expiresAt).toEqual(nextWeek)
    m.rosters.mockResolvedValueOnce([{ id: 'team', playerData: { players: ['p2', 'p1'], starters: ['p2'] } }])
    expect(await refreshWeeklyLeagueMocks(nextWeek)).toMatchObject({ examined: 1, baselined: 0, notified: 0 })
    expect(m.notify).not.toHaveBeenCalled()
  })

  it('claims a changed snapshot only once and retries inbox failures with the same dedupe key', async () => {
    await setMockWeeklyRefresh('league', 'commissioner', true, start)
    await refreshWeeklyLeagueMocks(start)
    m.history.mockResolvedValue({ status: 'ready', leagueId: 'league', profiles: { manager: {
      drafts: 5, picks: 17, firstRoundPosition: 'WR', earlyPosition: 'RB', waiverPosition: null, acquiredPosition: null,
    } } })
    m.notify.mockResolvedValueOnce({ failed: 1 })

    const ticks = await Promise.all([refreshWeeklyLeagueMocks(nextWeek), refreshWeeklyLeagueMocks(nextWeek)])
    expect(ticks.map((tick) => tick.retries).sort()).toEqual([0, 1])
    expect(m.notify).toHaveBeenCalledTimes(1)
    expect(row?.expiresAt).toEqual(retryAt)
    expect(await refreshWeeklyLeagueMocks(retryAt)).toMatchObject({ notified: 1, retries: 0 })
    expect(m.notify).toHaveBeenCalledTimes(2)
    expect(m.notify).toHaveBeenLastCalledWith(expect.objectContaining({
      userIds: ['claimed-manager', 'commissioner', 'member', 'roster-owner'],
      dedupePrefix: m.notify.mock.calls[0][0].dedupePrefix,
      actionHref: '/mock-draft?leagueId=league',
      skipChannels: { email: true, sms: true, push: true },
    }))
    expect(await readMockWeeklyRefreshStatus('league', false)).toMatchObject({ changes: ['managerHistory'] })
  })

  it('saves the first board silently and links to the saved update only after the next board is persisted', async () => {
    const first = { savedAt: start.toISOString(), changeCount: null }
    const next = { savedAt: nextWeek.toISOString(), changeCount: 3 }
    m.board.mockResolvedValueOnce({ board: first, archive: { status: 'ready', boards: [first] } })
    m.board.mockResolvedValueOnce({ board: next, archive: { status: 'ready', boards: [next, first] } })
    await setMockWeeklyRefresh('league', 'commissioner', true, start)
    expect(await refreshWeeklyLeagueMocks(start)).toMatchObject({ baselined: 1, notified: 0 })
    expect(m.storeBoard).toHaveBeenCalledTimes(1)
    expect(m.notify).not.toHaveBeenCalled()
    m.notify.mockImplementationOnce(async () => {
      expect(m.storeBoard).toHaveBeenCalledTimes(2)
      return { failed: 0 }
    })
    expect(await refreshWeeklyLeagueMocks(nextWeek)).toMatchObject({ notified: 1 })
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Your weekly mock board is ready',
      actionHref: '/mock-draft?leagueId=league&weekly=1',
    }))
    expect(await readMockWeeklyRefreshStatus('league', false)).toMatchObject({ changes: ['draftBoard'] })
  })

  it('stops work when the commissioner loses eligibility or disables it during a read', async () => {
    await setMockWeeklyRefresh('league', 'commissioner', true, start)
    m.entitlement.mockResolvedValueOnce({ hasAccess: false })
    await refreshWeeklyLeagueMocks(start)
    expect(row).toBeUndefined()
    expect(m.history).not.toHaveBeenCalled()

    await setMockWeeklyRefresh('league', 'commissioner', true, start)
    m.history.mockImplementationOnce(async () => {
      await setMockWeeklyRefresh('league', 'commissioner', false, start)
      return { status: 'ready', leagueId: 'league', profiles: {} }
    })
    await refreshWeeklyLeagueMocks(start)
    expect(row).toBeUndefined()
    expect(m.notify).not.toHaveBeenCalled()
  })
})
