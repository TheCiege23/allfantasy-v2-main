import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const m = vi.hoisted(() => {
  const state = { settings: {} as Record<string, unknown>, platform: 'allfantasy', league: {} as Record<string, unknown> }
  const tx = {
    $queryRaw: vi.fn(async () => []),
    league: {
      findUnique: vi.fn(async () => ({ settings: state.settings })),
      update: vi.fn(async ({ data }: { data: { settings: Record<string, unknown> } }) => { state.settings = data.settings; return {} }),
    },
  }
  return {
    state,
    tx,
    prisma: {
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      $queryRaw: vi.fn(async () => [{ id: 'L' }]),
      league: { findUnique: vi.fn(async (args: { select?: unknown }) => (args.select ? { platform: state.platform, settings: state.settings } : { ...state.league, settings: state.settings, platform: state.platform })) },
      redraftSeason: { findUnique: vi.fn() },
      roster: { findFirst: vi.fn(), findMany: vi.fn(async () => [] as Array<{ id: string; platformUserId: string | null }>) },
      leagueAuditLog: { findMany: vi.fn(async () => [] as Array<{ entityId: string }>) },
      survivorNotification: { findMany: vi.fn(async () => [] as Array<{ title: string; body: string; createdAt: Date }>) },
    },
    elevated: vi.fn(async () => true),
    log: vi.fn(async () => ({ id: 'a' })),
    health: vi.fn(),
    lock: vi.fn(),
    players: vi.fn(),
    forecasts: vi.fn(),
    persist: vi.fn(),
    template: vi.fn(async () => ({ slots: [] })),
    notify: vi.fn(async () => ({})),
    welcome: vi.fn(),
  }
})
const forcedBench = vi.hoisted(() => ({ list: vi.fn(async () => [] as unknown[]) }))
vi.mock('@/lib/survivor/survivorRewardEngine', () => ({ listSurvivorRewards: forcedBench.list }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: m.notify }))
vi.mock('@/lib/inactive-manager/welcomeBackService', () => ({ buildWelcomeBack: m.welcome }))
vi.mock('@/lib/prisma', () => ({ prisma: m.prisma }))
vi.mock('@/server/services/permissionService', () => ({ isElevatedCommissioner: m.elevated }))
vi.mock('@/server/services/auditService', () => ({ logAction: m.log }))
vi.mock('@/lib/commissioner-hub/managerHealth', () => ({ getLeagueManagerHealth: m.health }))
vi.mock('@/lib/roster-lineup-engine/lineupLockService', () => ({ resolveFullLineupLockContext: m.lock }))
vi.mock('@/lib/roster-lineup-engine/lineupService', () => ({ persistRosterLineupWithEngine: m.persist }))
vi.mock('@/lib/af-projections/leagueRosterForecasts', () => ({ leagueRosterForecasts: m.forecasts }))
vi.mock('@/lib/player-data/getNormalizedPlayerData', () => ({ getNormalizedPlayerData: m.players }))
vi.mock('@/lib/player-data/serializeUnifiedPlayerForApi', () => ({ serializeUnifiedPlayerForApi: (r: unknown) => r }))
vi.mock('@/lib/multi-sport/MultiSportRosterService', () => ({ getRosterTemplateForLeague: m.template }))
vi.mock('@/lib/sport-defaults/LeagueVariantRegistry', () => ({ getFormatTypeForVariant: () => 'standard' }))
vi.mock('@/lib/league/lineupStarterSlots', () => ({
  resolveLineupStarterSlots: (league: { sport: string }) => league.sport === 'MLB' ? [
    { index: 0, label: '1B', allowedPositions: ['1B'], isFlexible: false },
  ] : [
    { index: 0, label: 'QB', allowedPositions: ['QB'], isFlexible: false },
    { index: 1, label: 'RB', allowedPositions: ['RB'], isFlexible: false },
  ],
}))

import {
  ENDED_ACTION,
  endInactiveManagerModeOnOwnerSave,
  OFF_ACTION,
  ON_ACTION,
  readInactiveManagerView,
  runInactiveManagerLineups,
  setInactiveManagerMode,
} from '@/lib/inactive-manager/inactiveManagerService'

const managedMap = () => (m.state.settings.af_managed_lineups ?? {}) as Record<string, unknown>
const playerData = {
  lineup_sections: { starters: [{ id: 'qb', position: 'QB', slotIndex: 0 }, { id: 'rb-out', position: 'RB', slotIndex: 1 }], bench: [{ id: 'rb-good', position: 'RB' }], ir: [], taxi: [], devy: [] },
  starters: ['qb', 'rb-out'],
}

beforeEach(() => {
  vi.clearAllMocks()
  m.state.settings = { other: 1 }
  m.state.platform = 'allfantasy'
  m.state.league = { id: 'L', sport: 'NFL', season: 2026, status: 'in_season', lifecycleState: 'in_season', bestBallMode: false, lockAllMoves: false, leagueType: 'redraft', leagueVariant: null }
  m.elevated.mockResolvedValue(true)
  m.prisma.redraftSeason.findUnique.mockResolvedValue(null)
  m.prisma.roster.findFirst.mockResolvedValue({ id: 'r1', platformUserId: 'owner', playerData })
  m.lock.mockResolvedValue({ locked: false, lockedPlayerIds: [] })
  m.players.mockResolvedValue([{ id: 'qb', position: 'QB', projectedPoints: 20 }, { id: 'rb-out', position: 'RB', projectedPoints: 0 }, { id: 'rb-good', position: 'RB', projectedPoints: 12 }])
  m.persist.mockResolvedValue({ ok: true })
})

describe('the commissioner switch', () => {
  it('turns a team on, keeps other settings, and logs it', async () => {
    expect(await setInactiveManagerMode('L', 'commish', 'r1', true)).toEqual({ ok: true, managed: true })
    expect(m.state.settings.other).toBe(1)
    expect(managedMap().r1).toMatchObject({ byUserId: 'commish' })
    expect(m.tx.$queryRaw).toHaveBeenCalled()
    expect(m.log).toHaveBeenCalledWith(expect.objectContaining({ actionType: ON_ACTION, entityId: 'r1', userId: 'commish' }))
  })

  it('does nothing and logs nothing when the team is already in that state', async () => {
    await setInactiveManagerMode('L', 'commish', 'r1', true)
    m.log.mockClear()
    expect(await setInactiveManagerMode('L', 'commish', 'r1', true)).toEqual({ ok: true, managed: true })
    expect(m.log).not.toHaveBeenCalled()
  })

  it('turns it off, removing the key when no team is left', async () => {
    await setInactiveManagerMode('L', 'commish', 'r1', true)
    await setInactiveManagerMode('L', 'commish', 'r1', false)
    expect(m.state.settings).not.toHaveProperty('af_managed_lineups')
    expect(m.log).toHaveBeenLastCalledWith(expect.objectContaining({ actionType: OFF_ACTION }))
  })

  it('refuses a member, a bad request, an imported league and another league’s team', async () => {
    m.elevated.mockResolvedValueOnce(false)
    expect(await setInactiveManagerMode('L', 'm1', 'r1', true)).toMatchObject({ ok: false, status: 403 })
    expect(await setInactiveManagerMode('L', 'commish', 'r1', 'yes')).toMatchObject({ ok: false, status: 400 })
    m.state.platform = 'sleeper'
    expect(await setInactiveManagerMode('L', 'commish', 'r1', true)).toMatchObject({ ok: false, status: 409 })
    m.state.platform = 'allfantasy'
    m.prisma.roster.findFirst.mockResolvedValueOnce(null)
    expect(await setInactiveManagerMode('L', 'commish', 'r9', true)).toMatchObject({ ok: false, status: 404 })
    expect(m.state.settings).not.toHaveProperty('af_managed_lineups')
  })
})

describe('the owner coming back', () => {
  it('ends it and logs that the manager is back', async () => {
    m.state.settings = { af_managed_lineups: { r1: { since: 'x', byUserId: 'c' }, r2: { since: 'x', byUserId: 'c' } } }
    expect(await endInactiveManagerModeOnOwnerSave('L', 'r1', 'owner')).toBe(true)
    expect(Object.keys(managedMap())).toEqual(['r2'])
    expect(m.log).toHaveBeenCalledWith(expect.objectContaining({ actionType: ENDED_ACTION, userId: 'owner', entityId: 'r1', metadata: { rosterId: 'r1', reason: 'owner_saved_lineup', since: 'x', autopilot: false } }))
  })

  it('sends one welcome-back notice with what was done while they were away', async () => {
    m.state.settings = { af_managed_lineups: { r1: { since: '2026-10-01T00:00:00.000Z', byUserId: 'c', autopilot: { style: 'balanced', since: '2026-10-01T00:00:00.000Z', byUserId: 'c' } } } }
    m.welcome.mockResolvedValue({ lineupChanges: 3, claims: 1, en: { headline: 'Welcome back. In the 28 days you were away, Chimmy autopilot set your lineup 3 times and made 1 waiver claim.' } })
    expect(await endInactiveManagerModeOnOwnerSave('L', 'r1', 'owner')).toBe(true)
    expect(m.welcome).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L', rosterId: 'r1', since: new Date('2026-10-01T00:00:00.000Z'), autopilot: true }))
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['owner'], type: 'inactive_manager_welcome_back', body: expect.stringContaining('set your lineup 3 times') }))
    expect(m.log).toHaveBeenCalledWith(expect.objectContaining({ actionType: ENDED_ACTION, metadata: expect.objectContaining({ since: '2026-10-01T00:00:00.000Z', autopilot: true }) }))
  })

  it("never fails the owner's return when the notice cannot be built", async () => {
    m.state.settings = { af_managed_lineups: { r1: { since: '2026-10-01T00:00:00.000Z', byUserId: 'c' } } }
    m.welcome.mockRejectedValue(new Error('db down'))
    expect(await endInactiveManagerModeOnOwnerSave('L', 'r1', 'owner')).toBe(true)
    expect(m.notify).not.toHaveBeenCalled()
  })

  it('does nothing for a team that is not managed', async () => {
    expect(await endInactiveManagerModeOnOwnerSave('L', 'r1', 'owner')).toBe(false)
    expect(m.prisma.$transaction).not.toHaveBeenCalled()
    expect(m.log).not.toHaveBeenCalled()
  })
})

describe('the view', () => {
  it('lists every team, suggests inactive ones not yet managed', async () => {
    m.state.settings = { af_managed_lineups: { r2: { since: 's', byUserId: 'c' } } }
    m.health.mockResolvedValue({ rows: [
      { rosterId: 'r1', teamName: 'A', managerName: 'a', status: 'inactive', lastActionAt: null },
      { rosterId: 'r2', teamName: 'B', managerName: 'b', status: 'inactive', lastActionAt: null },
      { rosterId: 'r3', teamName: 'C', managerName: 'c', status: 'active', lastActionAt: null },
    ] })
    m.prisma.roster.findMany.mockResolvedValueOnce([{ id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'u2' }, { id: 'r3', platformUserId: 'orphan-r3' }])
    const view = await readInactiveManagerView('L')
    expect(view.teams.map((t) => [t.rosterId, t.suggested, Boolean(t.managed)])).toEqual([['r1', true, false], ['r2', false, true], ['r3', false, false]])
    // Chimmy as a manager: empty seats are marked, and the commissioner sees the limit.
    expect(view.teams.map((t) => t.emptySeat)).toEqual([false, false, true])
    // Nobody ever ran this empty seat, so there is no history to offer.
    expect(view.teams.map((t) => t.formerManager)).toEqual([false, false, false])
    expect(view.chimmyLimit).toBe(4)
    expect(view.chimmyFreeTeams).toBe(1)
    expect(view.chimmyReports).toEqual([])
  })

  it('says which empty seats somebody left, so only those offer their history', async () => {
    m.health.mockResolvedValue({ rows: ['r1', 'r2', 'r3'].map((rosterId) => ({ rosterId, teamName: rosterId, managerName: null, status: 'unknown', lastActionAt: null })) })
    m.prisma.roster.findMany.mockResolvedValueOnce([{ id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'orphan-r2' }, { id: 'r3', platformUserId: 'open-slot-L-3' }])
    m.prisma.leagueAuditLog.findMany.mockResolvedValueOnce([{ entityId: 'r2' }])
    expect((await readInactiveManagerView('L')).teams.map((t) => t.formerManager)).toEqual([false, true, false])
    expect(m.prisma.leagueAuditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L', actionType: 'chimmy.former_manager_seat_released', entityId: { in: ['r2', 'r3'] } } }))
  })

  it('shows the commissioner the Chimmy reports already sent, newest first', async () => {
    m.health.mockResolvedValue({ rows: [] })
    m.prisma.survivorNotification.findMany.mockResolvedValueOnce([
      { title: "Chimmy's week 6", body: 'Here is what Chimmy did.\nTeam 9 (Chimmy): still in the game.', createdAt: new Date('2026-10-20T12:00:00Z') },
    ])
    const view = await readInactiveManagerView('L')
    expect(view.chimmyReports).toEqual([{ title: "Chimmy's week 6", body: 'Here is what Chimmy did.\nTeam 9 (Chimmy): still in the game.', sentAt: '2026-10-20T12:00:00.000Z' }])
    expect(m.prisma.survivorNotification.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { leagueId: 'L', type: 'commissioner_chimmy_weekly_report' }, orderBy: { createdAt: 'desc' }, take: 8,
    }))
    // A read failure never breaks the Chimmy section.
    m.prisma.survivorNotification.findMany.mockRejectedValueOnce(new Error('down'))
    expect((await readInactiveManagerView('L')).chimmyReports).toEqual([])
  })
})

describe('the hourly run', () => {
  beforeEach(() => {
    m.state.settings = { current_week: 7, af_managed_lineups: { r1: { since: 'x', byUserId: 'c' } } }
  })

  it('skips a league with no current week', async () => {
    m.state.settings = { af_managed_lineups: { r1: { since: 'x', byUserId: 'c' } } }
    expect((await runInactiveManagerLineups()).skipped.no_week).toBe(1)
    expect(m.persist).not.toHaveBeenCalled()
  })

  it("sets the projected-best lineup as AllFantasy's own system save, on the owner's behalf", async () => {
    const r = await runInactiveManagerLineups()
    expect(r).toMatchObject({ leagues: 1, teams: 1, set: 1 })
    const args = m.persist.mock.calls[0][0]
    expect(args).toMatchObject({ leagueId: 'L', rosterId: 'r1', source: 'system', actorUserId: 'owner', expectedOwnerUserId: 'owner', expectedStarters: ['qb', 'rb-out'], season: 2026, week: 7 })
    expect(args.automationAudit).toMatchObject({ action: 'inactive_manager.lineup_set', metadata: { changes: [{ slot: 'RB', in: 'rb-good', out: 'rb-out' }] } })
    expect(m.players).toHaveBeenCalledWith(expect.objectContaining({ surface: 'roster', leagueId: 'L', userId: 'owner' }))
  })

  it('says Chimmy set the lineup on a team Chimmy runs, and AllFantasy on one it only manages', async () => {
    m.state.settings = { current_week: 7, af_managed_lineups: { r1: { since: 's', byUserId: 'c', autopilot: { style: 'dynasty_owner', since: 's', byUserId: 'c' } } } }
    await runInactiveManagerLineups()
    expect(m.persist.mock.calls[0][0].automationAudit.message).toMatch(/^Chimmy set the best lineup/)
    m.persist.mockClear()
    m.state.settings = { current_week: 7, af_managed_lineups: { r1: { since: 's', byUserId: 'c' } } }
    await runInactiveManagerLineups()
    expect(m.persist.mock.calls[0][0].automationAudit.message).toMatch(/^AllFantasy set the best lineup/)
  })

  it('prices an empty team Chimmy runs under the league’s own scoring', async () => {
    m.state.league.sport = 'MLB'
    m.state.settings = { current_week: 7, af_managed_lineups: {
      r1: { since: 's', byUserId: 'c', ownerUserId: 'orphan-r1',
        autopilot: { style: 'win_now', since: 's', byUserId: 'c' } },
    } }
    m.prisma.roster.findFirst.mockResolvedValue({ id: 'r1', platformUserId: 'orphan-r1', playerData: {
      starters: ['one'], lineup_sections: {
        starters: [{ id: 'one', position: '1B', slotIndex: 0 }], bench: [{ id: 'two', position: '1B' }], ir: [], taxi: [], devy: [],
      },
    } })
    m.players.mockResolvedValue([{ id: 'one', position: '1B', projectedPoints: 20 }, { id: 'two', position: '1B', projectedPoints: 5 }])
    m.forecasts.mockResolvedValueOnce([{ id: 'one', position: '1B', projectedPoints: 2 }, { id: 'two', position: '1B', projectedPoints: 8 }])
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 1 })
    expect(m.forecasts).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ sport: 'MLB' }), ['one', 'two'])
    expect(m.persist.mock.calls[0][0].automationAudit.metadata.changes).toEqual([{ slot: '1B', in: 'two', out: 'one' }])

    // A league those numbers do not cover keeps the plain projections: `one` stays, and the team is not skipped.
    m.persist.mockClear()
    m.forecasts.mockResolvedValueOnce([{ id: 'one', position: '1B', projectedPoints: null }, { id: 'two', position: '1B', projectedPoints: null }])
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 0, unchanged: 1, skipped: {} })
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('never starts a player ruled out over a healthy one, whatever his projection says', async () => {
    m.players.mockResolvedValue([{ id: 'qb', position: 'QB', projectedPoints: 20 }, { id: 'rb-out', position: 'RB', projectedPoints: 15, injuryStatus: 'Out' }, { id: 'rb-good', position: 'RB', projectedPoints: 6 }])
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 1 })
    expect(m.persist.mock.calls[0][0].automationAudit.metadata.changes).toEqual([{ slot: 'RB', in: 'rb-good', out: 'rb-out' }])
  })

  it('writes nothing when the lineup is already the best', async () => {
    m.players.mockResolvedValue([{ id: 'qb', position: 'QB', projectedPoints: 20 }, { id: 'rb-out', position: 'RB', projectedPoints: 15 }, { id: 'rb-good', position: 'RB', projectedPoints: 12 }])
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 0, unchanged: 1 })
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('benches a starter whose bye week is this week, though his projection says he will score', async () => {
    m.players.mockResolvedValue([
      { id: 'qb', position: 'QB', projectedPoints: 20 },
      { id: 'rb-out', position: 'RB', projectedPoints: 15, product: { byeWeek: 7 } },
      { id: 'rb-good', position: 'RB', projectedPoints: 12, product: { byeWeek: 9 } },
    ])
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 1 })
    expect(m.persist.mock.calls[0][0].automationAudit.metadata.changes).toEqual([{ slot: 'RB', in: 'rb-good', out: 'rb-out' }])
  })

  it('never moves a player whose game has started', async () => {
    m.lock.mockResolvedValue({ locked: false, lockedPlayerIds: ['rb-out'] })
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 0, unchanged: 1 })
  })

  it.each([
    ['imported league', () => { m.state.platform = 'sleeper' }, 'not_native'],
    ['best ball', () => { m.state.league.bestBallMode = true }, 'automatic_lineups'],
    ['offseason', () => { m.state.league.status = 'offseason'; m.state.league.lifecycleState = 'offseason' }, 'not_in_season'],
    ['moves locked', () => { m.state.league.lockAllMoves = true }, 'moves_locked'],
  ])('skips a league that is an %s', async (_label, set, reason) => {
    set()
    const r = await runInactiveManagerLineups()
    expect(r.skipped[reason]).toBe(1)
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('skips a locked lineup, and counts a refused save', async () => {
    m.lock.mockResolvedValueOnce({ locked: true, lockedPlayerIds: [] })
    expect((await runInactiveManagerLineups()).skipped.lineup_locked).toBe(1)
    m.persist.mockResolvedValueOnce({ ok: false, error: 'locked by commissioner', status: 403 })
    expect((await runInactiveManagerLineups()).skipped['save_refused:403']).toBe(1)
  })

  it('records a failure for one team and carries on', async () => {
    m.players.mockRejectedValueOnce(new Error('db down'))
    expect((await runInactiveManagerLineups()).failures).toEqual([{ leagueId: 'L', rosterId: 'r1', error: 'db down' }])
  })
})

describe('Survivor forced bench (Chimmy respects it)', () => {
  beforeEach(() => {
    m.state.settings = { current_week: 7, af_managed_lineups: { r1: { since: 'x', byUserId: 'c' } } }
    // rb-good would start over rb-out on projection; the forced bench on rb-good keeps him out.
    forcedBench.list.mockResolvedValue([{ spec: { type: 'forced_bench', chooserRosterId: 'r9', targetRosterId: 'r1', playerId: 'rb-good' }, status: 'applied', applyWeek: 7 }])
  })

  it('a Survivor league: the benched player is never put in the lineup', async () => {
    m.state.league = { ...m.state.league, survivorMode: true }
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 0, unchanged: 1 })
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('a league that is not Survivor never reads the ledger and plays as before', async () => {
    m.state.league = { ...m.state.league, survivorMode: false }
    expect(await runInactiveManagerLineups()).toMatchObject({ set: 1 })
    expect(forcedBench.list).not.toHaveBeenCalled()
  })
})

describe('native season week for managed lineups', () => {
  it('uses MLB Week 7 from the active season, then checks the existing lineup locks', async () => {
    m.state.league.sport = 'MLB'
    await setInactiveManagerMode('L', 'commish', 'r1', true)
    m.prisma.redraftSeason.findUnique.mockResolvedValue({ status: 'active', currentWeek: 7, totalWeeks: 24 })
    m.lock.mockResolvedValueOnce({ locked: true, lockedPlayerIds: [] })

    expect(await runInactiveManagerLineups()).toMatchObject({ teams: 1, set: 0, skipped: { lineup_locked: 1 } })
    expect(m.lock).toHaveBeenCalledWith(expect.objectContaining({ season: 2026, sport: 'MLB', leagueWeek: 7, editingWeek: 7 }))
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('does not use stale settings to write into a completed native season', async () => {
    m.state.settings.current_week = 7
    await setInactiveManagerMode('L', 'commish', 'r1', true)
    m.prisma.redraftSeason.findUnique.mockResolvedValue({ status: 'completed', currentWeek: 7, totalWeeks: 16 })

    expect(await runInactiveManagerLineups()).toMatchObject({ set: 0, skipped: { no_week: 1 } })
    expect(m.lock).not.toHaveBeenCalled()
    expect(m.persist).not.toHaveBeenCalled()
  })
})
