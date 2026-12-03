import { beforeEach, describe, expect, it, vi } from 'vitest'

const SYSTEM = 'allfantasy-system-league-owner'
const FUTURE = '2026-12-07T00:00:00.000Z'
const NOW = new Date('2026-12-03T15:00:00.000Z')

const h = vi.hoisted(() => {
  const prisma: any = {
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
    league: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(async () => ({})), count: vi.fn(async () => 0) },
    draftSession: { findMany: vi.fn(), findFirst: vi.fn() },
    leagueSettings: { findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) },
    roster: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    leagueEntrySlot: { findMany: vi.fn(async () => []) },
    appUser: { findMany: vi.fn(async () => []) },
  }
  return {
    prisma,
    assignLeagueSeat: vi.fn(),
    releaseLeagueSeat: vi.fn(async () => ({ ok: true, previousOwner: 'allfantasy-system-league-owner' })),
    countSeatsHeldByPeople: vi.fn(async () => 0),
    countSeatsHeldByPeopleByLeague: vi.fn(async () => new Map()),
    findExistingLeagueClaim: vi.fn(async () => null),
    removeUnclaimedGuillotineSeats: vi.fn(async () => ({ ok: true, removed: [], leagueSize: 7 })),
    executeCanonicalLeagueCreation: vi.fn(),
    resolveQuickJoinSportWindow: vi.fn(),
    notifyDraftTimeSet: vi.fn(async () => undefined),
  }
})

vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))
vi.mock('@/lib/league-import/systemLeagueOwner', () => ({
  SYSTEM_LEAGUE_OWNER_ID: 'allfantasy-system-league-owner',
  ensureSystemLeagueOwner: vi.fn(async () => 'allfantasy-system-league-owner'),
}))
vi.mock('@/lib/league/leagueSeats', () => ({
  assignLeagueSeat: h.assignLeagueSeat,
  releaseLeagueSeat: h.releaseLeagueSeat,
  countSeatsHeldByPeople: h.countSeatsHeldByPeople,
  countSeatsHeldByPeopleByLeague: h.countSeatsHeldByPeopleByLeague,
}))
vi.mock('@/lib/identity/linkedAccounts', () => ({ findExistingLeagueClaim: h.findExistingLeagueClaim }))
vi.mock('@/lib/guillotine/lateStartSeats', () => ({ removeUnclaimedGuillotineSeats: h.removeUnclaimedGuillotineSeats }))
vi.mock('@/lib/league-creation/canonical/executeCanonicalLeagueCreation', () => ({ executeCanonicalLeagueCreation: h.executeCanonicalLeagueCreation }))
vi.mock('@/lib/league-creation/canonical/validateCreateLeague', () => ({ validateCreatePayload: (body: unknown) => ({ ok: true, data: body }) }))
vi.mock('@/lib/public-quick-join/seasonWindow', () => ({ resolveQuickJoinSportWindow: h.resolveQuickJoinSportWindow }))
vi.mock('@/lib/draft-notifications', () => ({ notifyDraftTimeSet: h.notifyDraftTimeSet }))

import {
  claimPublicSeat,
  quickJoinPublicChoppedLeague,
  runPublicQuickJoinTick,
} from '@/lib/public-quick-join/publicQuickJoinService'

const marker = (over: Record<string, unknown> = {}) => ({
  public_quick_join: { sport: 'NBA', createdBy: 'system', size: 12, fillDeadline: FUTURE, createdAt: '2026-12-01T00:00:00.000Z', ...over },
})

/** Leagues in the "database": id -> { settings, filled }. */
let db: Record<string, { settings: any; filled: number; userId?: string }>

beforeEach(() => {
  vi.clearAllMocks()
  db = {}
  h.prisma.league.findMany.mockImplementation(async () =>
    Object.entries(db).map(([id, l]) => ({ id, name: id, sport: 'NBA', leagueSize: 12, settings: l.settings, createdAt: new Date('2026-12-01') })),
  )
  h.prisma.league.findUnique.mockImplementation(async ({ where }: any) =>
    db[where.id] ? { userId: db[where.id]!.userId ?? SYSTEM, settings: db[where.id]!.settings, leagueSize: 12 } : null,
  )
  h.prisma.league.update.mockImplementation(async ({ where, data }: any) => {
    if (db[where.id] && data.settings) db[where.id]!.settings = data.settings
    return {}
  })
  h.prisma.draftSession.findMany.mockImplementation(async () => Object.keys(db).map((leagueId) => ({ leagueId, status: 'pre_draft' })))
  h.prisma.draftSession.findFirst.mockResolvedValue({ status: 'pre_draft' })
  h.countSeatsHeldByPeopleByLeague.mockImplementation(async (_db: unknown, ids: string[]) => new Map(ids.map((id) => [id, db[id]?.filled ?? 0])))
  h.countSeatsHeldByPeople.mockImplementation(async (_db: unknown, id: string) => db[id]?.filled ?? 0)
  h.prisma.roster.findMany.mockImplementation(async ({ where }: any) => {
    if (where?.OR) return [] // leaguesHeldBy: the user holds nothing
    return [
      { id: 'r-person', platformUserId: 'someone' },
      { id: 'r-open-5', platformUserId: 'orphan-r-open-5' },
      { id: 'r-open-2', platformUserId: 'open-slot-x-2' },
    ]
  })
  h.prisma.leagueEntrySlot.findMany.mockResolvedValue([
    { rosterId: 'r-person', slotNumber: 1 },
    { rosterId: 'r-open-2', slotNumber: 2 },
    { rosterId: 'r-open-5', slotNumber: 5 },
  ])
  h.prisma.appUser.findMany.mockResolvedValue([{ id: 'someone' }])
  h.assignLeagueSeat.mockImplementation(async (_tx: unknown, args: any) => {
    if (db[args.leagueId]) db[args.leagueId]!.filled++
    return { ok: true, rosterId: args.rosterId, teamNumber: 2, alreadyHeld: false }
  })
  h.resolveQuickJoinSportWindow.mockResolvedValue({ available: true, sport: 'NBA', season: 2026, currentWeek: 7, nextWeekStart: new Date('2026-12-08T05:00:00.000Z'), maxTeams: 18 })
})

describe('claimPublicSeat', () => {
  it('locks the league row, then seats the user in the lowest-numbered open seat through assignLeagueSeat', async () => {
    db.L1 = { settings: marker(), filled: 1 }
    const res = await claimPublicSeat(h.prisma, 'L1', 'u1')
    expect(h.prisma.$queryRaw).toHaveBeenCalled()
    expect(h.assignLeagueSeat).toHaveBeenCalledWith(h.prisma, { leagueId: 'L1', rosterId: 'r-open-2', userId: 'u1' })
    expect(res).toEqual({ ok: true, rosterId: 'r-open-2', filledAfter: 2, size: 12, alreadyMember: false })
  })

  it('refuses a full league, a league not owned by the system account, and a scheduled one', async () => {
    db.full = { settings: marker(), filled: 12 }
    db.mine = { settings: marker(), filled: 1, userId: 'a-real-commissioner' }
    db.sched = { settings: marker({ draftScheduledAt: FUTURE }), filled: 6 }
    expect(await claimPublicSeat(h.prisma, 'full', 'u1')).toMatchObject({ ok: false, code: 'full' })
    expect(await claimPublicSeat(h.prisma, 'mine', 'u1')).toMatchObject({ ok: false, code: 'not_public' })
    expect(await claimPublicSeat(h.prisma, 'sched', 'u1')).toMatchObject({ ok: false, code: 'closed' })
    expect(h.assignLeagueSeat).not.toHaveBeenCalled()
  })

  it('refuses a second account of the same person', async () => {
    db.L1 = { settings: marker(), filled: 1 }
    h.findExistingLeagueClaim.mockResolvedValueOnce({ rosterId: 'r', ownerId: 'other', viaOtherAccount: true })
    expect(await claimPublicSeat(h.prisma, 'L1', 'u1')).toMatchObject({ ok: false, code: 'duplicate_account' })
    expect(h.assignLeagueSeat).not.toHaveBeenCalled()
  })
})

describe('quickJoinPublicChoppedLeague', () => {
  it('returns a user already in an open public league of the sport to it, taking no second seat', async () => {
    db.L1 = { settings: marker(), filled: 4 }
    h.prisma.roster.findMany.mockImplementationOnce(async () => [{ leagueId: 'L1' }])
    const res = await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'nba', now: NOW })
    expect(res).toMatchObject({ ok: true, leagueId: 'L1', alreadyMember: true, created: false })
    expect(h.assignLeagueSeat).not.toHaveBeenCalled()
    expect(h.executeCanonicalLeagueCreation).not.toHaveBeenCalled()
  })

  it('joins the fullest open league', async () => {
    db.few = { settings: marker(), filled: 2 }
    db.most = { settings: marker(), filled: 9 }
    const res = await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'NBA', now: NOW })
    expect(res).toMatchObject({ ok: true, leagueId: 'most', filled: 10, created: false, draftScheduled: false })
  })

  it('schedules the draft ten minutes out when the join fills the league', async () => {
    db.almost = { settings: marker(), filled: 11 }
    const res = await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'NBA', now: NOW })
    expect(res).toMatchObject({ ok: true, leagueId: 'almost', filled: 12, draftScheduled: true })
    const at = new Date(NOW.getTime() + 10 * 60 * 1000)
    expect(h.prisma.leagueSettings.update).toHaveBeenCalledWith({ where: { leagueId: 'almost' }, data: { draftDateUtc: at, autostart: true } })
    expect(db.almost!.settings.public_quick_join).toMatchObject({ draftScheduledAt: at.toISOString(), scheduledReason: 'full' })
  })

  it('creates a league from the template as the system account when every league is full, releasing its seat', async () => {
    db.full = { settings: marker(), filled: 12 }
    h.executeCanonicalLeagueCreation.mockImplementationOnce(async ({ appUserId, body }: any) => {
      expect(appUserId).toBe(SYSTEM)
      expect(body).toMatchObject({ concept: 'guillotine', sport: 'NBA', teamCount: 12, draftType: 'snake' })
      expect(body).not.toHaveProperty('conceptSetup')
      db.fresh = { settings: {}, filled: 0 }
      return { ok: true, response: { league: { id: 'fresh' } } }
    })
    // The system account holds seat 1 right after creation.
    h.prisma.roster.findMany.mockImplementation(async ({ where }: any) => {
      if (where?.OR && where.leagueId === 'fresh') return [{ id: 'r-sys' }]
      if (where?.OR) return []
      return [{ id: 'r-sys', platformUserId: 'orphan-r-sys' }]
    })
    h.prisma.appUser.findMany.mockResolvedValue([])
    h.prisma.leagueEntrySlot.findMany.mockResolvedValue([{ rosterId: 'r-sys', slotNumber: 1 }])
    const res = await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'NBA', now: NOW })
    expect(res).toMatchObject({ ok: true, leagueId: 'fresh', created: true })
    expect(h.releaseLeagueSeat).toHaveBeenCalledWith(h.prisma, { leagueId: 'fresh', rosterId: 'r-sys' })
    expect(db.fresh!.settings.public_quick_join).toMatchObject({ sport: 'NBA', createdBy: 'system', size: 12, draftScheduledAt: null })
    expect(Date.parse(db.fresh!.settings.public_quick_join.fillDeadline)).toBe(Date.parse('2026-12-08T05:00:00.000Z') - 8 * 60 * 60 * 1000)
  })

  it('refuses an unsupported sport and a sport whose calendar is closed', async () => {
    expect(await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'CRICKET', now: NOW })).toMatchObject({ ok: false, status: 400 })
    h.resolveQuickJoinSportWindow.mockResolvedValueOnce({ available: false, sport: 'NFL', reason: 'too_late_in_season' })
    expect(await quickJoinPublicChoppedLeague({ userId: 'u1', sport: 'NFL', now: NOW })).toMatchObject({ ok: false, status: 409, code: 'sport_unavailable' })
    expect(h.executeCanonicalLeagueCreation).not.toHaveBeenCalled()
  })
})

describe('runPublicQuickJoinTick', () => {
  it('at the deadline shrinks to the people who joined and schedules the draft; under four waits a week', async () => {
    const past = '2026-12-02T00:00:00.000Z'
    db.seven = { settings: marker({ fillDeadline: past }), filled: 7 }
    db.three = { settings: marker({ fillDeadline: past }), filled: 3 }
    db.waiting = { settings: marker(), filled: 5 }
    const summary = await runPublicQuickJoinTick(NOW)
    expect(summary).toMatchObject({ scanned: 3, scheduled: 1, extended: 1, errors: [] })
    expect(h.removeUnclaimedGuillotineSeats).toHaveBeenCalledTimes(1)
    expect(h.removeUnclaimedGuillotineSeats).toHaveBeenCalledWith(h.prisma, 'seven', 7)
    expect(db.seven!.settings.public_quick_join.scheduledReason).toBe('deadline')
    expect(db.three!.settings.public_quick_join.fillDeadline).toBe('2026-12-09T00:00:00.000Z')
    expect(db.waiting!.settings.public_quick_join.draftScheduledAt ?? null).toBeNull()
  })
})
