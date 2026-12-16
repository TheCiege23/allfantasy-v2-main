// @vitest-environment node
/**
 * Undoing a chop, against the waiver engine leagues run on (`WaiverClaim`).
 *
 * 🛑 Undo read only `RedraftWaiverClaim`, the retired engine's table. So a waiver run after the chop never stopped it,
 * a released player already won was missed once his new team dropped him, and pending claims on the players it gave
 * back stayed pending. It also took no league waiver lock, so a run could award a player while he was being restored.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const h = vi.hoisted(() => ({
  locks: new Map<string, string>(),
  claims: [] as Array<Record<string, any>>,
  releases: [] as Array<Record<string, any>>,
  players: [] as Array<Record<string, any>>,
  audit: [] as Array<Record<string, any>>,
  chopped: true,
}))

vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: vi.fn(async (key: string, { owner }: { owner: string }) => {
    const held = h.locks.get(key)
    if (held && held !== owner) return { ok: false, reason: 'Lock held (postgres)' }
    h.locks.set(key, owner)
    return { ok: true, backend: 'postgres' }
  }),
  releaseAutomationLock: vi.fn(async (key: string, owner: string) => {
    if (h.locks.get(key) === owner) h.locks.delete(key)
  }),
}))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: vi.fn() }))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: vi.fn() }))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ resolveRedraftRosterIds: vi.fn(async () => new Map([['R-out', 'rr-out']])) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn() }))
vi.mock('@/lib/notifications/resolveAppUserIds', () => ({ resolveRecipients: vi.fn(async () => ({ userIds: [] })) }))
vi.mock('@/lib/guillotine/GuillotineEliminationEngine', () => ({ runElimination: vi.fn() }))
vi.mock('@/lib/guillotine/GuillotineEventLog', () => ({ appendEvent: vi.fn() }))
vi.mock('@/lib/guillotine/importedLeagueGuard', () => ({ isImportedLeague: vi.fn(async () => false) }))
vi.mock('@/lib/guillotine/nativeChopRelease', () => ({ releaseNativeChoppedPlayers: vi.fn() }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: vi.fn(async () => new Map()) }))
vi.mock('@/lib/guillotine/guillotineTrades', () => ({ syncGuillotineTradeClose: vi.fn() }))

const db = vi.hoisted(() => ({}) as Record<string, any>)
vi.mock('@/lib/prisma', () => ({ prisma: db }))

const CHOPPED_AT = new Date('2026-12-09T03:00:00Z')
const later = (hours: number) => new Date(CHOPPED_AT.getTime() + hours * 3_600_000)

/** The two filters undo uses, evaluated for real so a wrong status or date shows up here. */
const matches = (where: Row) => (c: Row) =>
  c.leagueId === where.leagueId &&
  (typeof where.status === 'string' ? c.status === where.status : !where.status || where.status.in.includes(c.status)) &&
  (!where.processedAt || (c.processedAt && c.processedAt > where.processedAt.gt)) &&
  (!where.addPlayerId || where.addPlayerId.in.includes(c.addPlayerId))

Object.assign(db, {
  guillotineSeason: {
    findFirst: vi.fn(async () => ({ id: 'g1', season: 2026, status: 'active', isInFinalStage: false, currentScoringPeriod: 14, redraftSeasonId: 's1', createdAt: new Date('2026-09-01') })),
    update: vi.fn(async () => ({})),
  },
  guillotineRosterState: {
    findMany: vi.fn(async () => (h.chopped ? [{ rosterId: 'R-out', choppedAt: CHOPPED_AT, choppedInPeriod: 14 }] : [])),
    updateMany: vi.fn(async () => { h.chopped = false; return { count: 1 } }),
  },
  guillotineWaiverRelease: {
    findMany: vi.fn(async () => h.releases.map((r) => ({ ...r }))),
    deleteMany: vi.fn(async () => { const count = h.releases.length; h.releases = []; return { count } }),
  },
  guillotineElimination: { findFirst: vi.fn(async () => null), deleteMany: vi.fn(async () => ({ count: 1 })) },
  guillotineSurvivalLog: { updateMany: vi.fn(async () => ({ count: 1 })) },
  guillotinePeriodScore: { findMany: vi.fn(async () => [{ rosterId: 'R-out', periodPoints: 60, seasonPointsCumul: 900 }, { rosterId: 'R-in', periodPoints: 99, seasonPointsCumul: 990 }]) },
  guillotineEventLog: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []), create: vi.fn(async () => ({})) },
  redraftSeason: { findFirst: vi.fn(async () => ({ id: 's1' })) },
  redraftRoster: { updateMany: vi.fn(async () => ({ count: 1 })) },
  redraftRosterPlayer: {
    groupBy: vi.fn(async () => [{ rosterId: 'rr-out', _count: { _all: 2 } }]),
    findMany: vi.fn(async ({ where }: { where: Row }) =>
      h.players.filter((p) => where.playerId.in.includes(p.playerId) && (where.droppedAt === null ? !p.droppedAt : p.droppedAt && p.rosterId === where.rosterId))),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = h.players.filter((p) => where.id.in.includes(p.id))
      for (const p of hit) Object.assign(p, data)
      return { count: hit.length }
    }),
  },
  redraftWaiverClaim: { count: vi.fn(async () => 0), updateMany: vi.fn(async () => ({ count: 0 })) },
  waiverClaim: {
    count: vi.fn(async ({ where }: { where: Row }) => h.claims.filter(matches(where)).length),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = h.claims.filter(matches(where))
      for (const c of hit) Object.assign(c, data)
      return { count: hit.length }
    }),
  },
  leagueTeam: { updateMany: vi.fn(async () => ({ count: 1 })) },
  leagueAuditLog: { create: vi.fn(async ({ data }: { data: Row }) => { h.audit.push(data); return {} }) },
  league: { findUnique: vi.fn(async () => ({ userId: null, name: 'Chop Shop' })) },
  roster: {
    findMany: vi.fn(async () => []),
    findUnique: vi.fn(async () => ({ playerData: { players: [] } })),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
})

import { loadChopUndoState, undoLatestChop } from '@/lib/guillotine/chopUndoService'
import { leagueWaiverLockKey } from '@/lib/waiver-wire/leagueWaiverLock'

const claim = (id: string, over: Row = {}) => ({ id, leagueId: 'L', rosterId: 'R-in', addPlayerId: 'star', status: 'pending', processedAt: null, resultMessage: null, ...over })
const undo = () => undoLatestChop({ leagueId: 'L', userId: 'commish', week: 14 })
const restored = () => h.players.filter((p) => p.rosterId === 'rr-out' && !p.droppedAt).map((p) => p.playerId)

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  h.locks = new Map()
  h.chopped = true
  h.claims = []
  h.audit = []
  h.releases = ['star', 'kicker'].map((playerId) => ({ eliminatedRosterId: 'rr-out', playerId, claimedAt: null }))
  h.players = ['star', 'kicker'].map((playerId) => ({ id: `row-${playerId}`, rosterId: 'rr-out', playerId, droppedAt: CHOPPED_AT }))
})

describe('undoing a chop sees the live waiver engine', () => {
  it.each(['processed', 'failed'])('🛑 a run since the chop (a claim it marked %s) stops the undo, on the card and at the button', async (status) => {
    h.claims = [claim('c1', { status, processedAt: later(30), addPlayerId: 'someone-else' })]
    expect((await loadChopUndoState('L')).blockers.map((b) => b.code)).toEqual(['waivers_ran'])
    expect(await undo()).toMatchObject({ ok: false, status: 409, blockers: ['waivers_ran'] })
    expect(restored()).toEqual([])
  })

  it('🛑 a released player already won is found even after his new team dropped him', async () => {
    // A chop-night auction award, then a drop: no waiver claim was run, and no roster holds him now.
    h.releases[0]!.claimedAt = later(2)
    expect(await undo()).toMatchObject({ ok: false, status: 409, blockers: ['players_claimed'] })
    expect(restored()).toEqual([])
  })

  it('🛑 pending claims on the players who go back are cancelled, with the reason, and counted', async () => {
    h.claims = [claim('c1'), claim('c2', { rosterId: 'R-third', addPlayerId: 'kicker' }), claim('other', { addPlayerId: 'someone-else' })]
    expect(await undo()).toMatchObject({ ok: true, playersRestored: 2, claimsDenied: 2 })
    expect(restored()).toEqual(['star', 'kicker'])
    for (const id of ['c1', 'c2']) {
      expect(h.claims.find((c) => c.id === id)).toMatchObject({
        status: 'cancelled', processedAt: expect.any(Date), resultMessage: expect.stringMatching(/undid the chop/),
      })
    }
    // A bid on anybody else is still a bid.
    expect(h.claims.find((c) => c.id === 'other')).toMatchObject({ status: 'pending', processedAt: null })
    expect(h.audit[0]!.afterState).toMatchObject({ claimsDenied: 2 })
  })

  it('[control] a run BEFORE the chop, and a claim its manager withdrew since, do not stop it', async () => {
    h.claims = [claim('old', { status: 'processed', processedAt: later(-20) }), claim('withdrawn', { status: 'cancelled', processedAt: later(1) })]
    expect(await undo()).toMatchObject({ ok: true, playersRestored: 2 })
  })

  it('🛑 while a waiver run holds the league, undo is refused and writes nothing', async () => {
    vi.useFakeTimers()
    h.locks.set(leagueWaiverLockKey('L'), 'waiver-process:run-1')
    const out = undo()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await out).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/Waivers are processing/) })
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(restored()).toEqual([])
    // The chop locks are given back; the run keeps its own.
    expect([...h.locks.entries()]).toEqual([[leagueWaiverLockKey('L'), 'waiver-process:run-1']])
  })
})
