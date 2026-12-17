// @vitest-environment node
/**
 * A supplemental or re-entry draft pick takes a FREE AGENT, so it holds the league waiver lock like every other path
 * that awards or adds one (lib/waiver-wire/leagueWaiverLock.ts). Before, a waiver run could award the player between
 * the pick's "is he held?" read and its write, and two teams held him. A pick from a dissolved team's pool is not a
 * free agent and takes no lock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
const h = vi.hoisted(() => ({
  locks: new Map<string, string>(),
  acquired: [] as string[],
  rows: [] as Array<{ rosterId: string; playerId: string; droppedAt: Date | null }>,
  draft: {} as Record<string, any>,
  picks: [] as Array<Record<string, any>>,
  /** The pick pauses here: after its "is he held?" read, before its write. */
  gate: null as null | Promise<void>,
  atGate: null as null | (() => void),
}))

vi.mock('@/lib/automation/locks', () => ({
  acquireAutomationLock: vi.fn(async (key: string, { owner }: { owner: string }) => {
    const held = h.locks.get(key)
    if (held && held !== owner) return { ok: false, reason: 'Lock held (postgres)' }
    h.locks.set(key, owner)
    h.acquired.push(key)
    return { ok: true, backend: 'postgres' }
  }),
  releaseAutomationLock: vi.fn(async (key: string, owner: string) => {
    if (h.locks.get(key) === owner) h.locks.delete(key)
  }),
}))

const db = vi.hoisted(() => ({}) as Record<string, any>)
vi.mock('@/lib/prisma', () => ({ prisma: db }))
const draftRow = () => ({ ...structuredClone(h.draft), picks: h.picks.map((p) => ({ ...p })) })
Object.assign(db, {
  dispersalDraft: {
    findUnique: vi.fn(async () => draftRow()),
    findMany: vi.fn(async () => [draftRow()]),
    update: vi.fn(async ({ data }: { data: Row }) => {
      for (const [k, v] of Object.entries(data)) if (v !== undefined) h.draft[k] = v
      return draftRow()
    }),
  },
  dispersalDraftPick: {
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `p${h.picks.length + 1}`, ...data }
      h.picks.push(row)
      return row
    }),
  },
  dispersalAssetPool: { updateMany: vi.fn(async () => ({ count: 1 })) },
  dispersalDraftParticipant: { updateMany: vi.fn(async () => ({ count: 1 })) },
  leagueTeam: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
  league: { findUnique: vi.fn(async () => ({ sport: 'NFL', settings: {}, rosterSize: 20, platform: 'allfantasy', irSlots: 0 })) },
  redraftSeason: { findFirst: vi.fn(async () => ({ id: 's1' })) },
  redraftRoster: {
    findMany: vi.fn(async () => [{ id: 'rr-back', ownerId: 'u-back' }, { id: 'rr-old', ownerId: 'u-old' }]),
    findUnique: vi.fn(async () => ({ seasonId: 's1' })),
  },
  redraftRosterPlayer: {
    findFirst: vi.fn(async ({ where }: { where: { playerId: string } }) => h.rows.find((r) => r.playerId === where.playerId && !r.droppedAt) ?? null),
    findMany: vi.fn(async () => []),
    create: vi.fn(async ({ data }: { data: { rosterId: string; playerId: string } }) => {
      h.rows.push({ rosterId: data.rosterId, playerId: data.playerId, droppedAt: null })
      return {}
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { rosterId: string; playerId: string }; data: { rosterId?: string } }) => {
      const row = h.rows.find((r) => r.rosterId === where.rosterId && r.playerId === where.playerId && !r.droppedAt)
      if (!row) return { count: 0 }
      if (data.rosterId) row.rosterId = data.rosterId
      return { count: 1 }
    }),
  },
  roster: {
    findMany: vi.fn(async () => [{ id: 'back', platformUserId: 'u-back' }, { id: 'old', platformUserId: 'u-old' }]),
    findUnique: vi.fn(async () => {
      h.atGate?.()
      if (h.gate) await h.gate
      return { playerData: { players: [] } }
    }),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
})
vi.mock('@/lib/dispersal-draft/reentryAutoPick', () => ({
  orderReentryAutoPicks: vi.fn(async (_league: string, _roster: string, players: unknown[]) => players),
}))
vi.mock('@/lib/league-trade-engine/nativeFuturePicks', () => ({ loadNativeFuturePicks: vi.fn(), transferNativeFuturePick: vi.fn() }))
vi.mock('@/lib/league/faabMirror', () => ({ copyRedraftFaabToGeneric: vi.fn() }))

import { DispersalDraftEngine } from '@/lib/dispersal-draft/DispersalDraftEngine'
import { processExpiredDispersalPicks } from '@/lib/dispersal-draft/expiredDispersalPicks'
import { leagueWaiverLockKey, WAIVER_RUN_IN_PROGRESS_MESSAGE, withLeagueWaiverLock } from '@/lib/waiver-wire/leagueWaiverLock'

const T0 = new Date('2026-12-16T12:00:00Z')
const LOCK = leagueWaiverLockKey('L')
const RUN = 'waiver-process:run-1'
const freeAgent = (id: string) => ({
  id: `a-${id}`, assetType: 'player', sourceRosterId: '', freeAgent: true, playerId: id, playerName: id, playerPosition: 'RB', playerTeam: 'KC', isAvailable: true,
})
const holders = (playerId: string) => h.rows.filter((r) => r.playerId === playerId && !r.droppedAt).map((r) => r.rosterId)
/** What a waiver run does for one player: under the league lock, award him only if nobody holds him. */
const waiverAward = (playerId: string) =>
  withLeagueWaiverLock('L', 'waiver-process', async () => {
    if (holders(playerId).length) return false
    h.rows.push({ rosterId: 'rr-winner', playerId, droppedAt: null })
    return true
  })

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  h.locks = new Map()
  h.acquired = []
  h.rows = []
  h.picks = []
  h.gate = null
  h.atGate = null
  h.draft = {
    id: 'D', leagueId: 'L', scenario: 'reentry', status: 'in_progress', participantRosterIds: ['back'], sourceRosterIds: [], passedRosterIds: [],
    draftOrder: ['back', 'back', 'back'], currentPickIndex: 0, totalRounds: 3, picksPerRound: 1, pickTimeSeconds: 60, autoPickOnTimeout: true,
    assetPool: ['P', 'Q', 'R', 'S'].map(freeAgent), startedAt: T0, completedAt: null, updatedAt: T0,
  }
})

describe('a free-agent draft pick and a waiver run take turns', () => {
  it('🛑 an award that lands between the pick’s read and its write cannot put the player on two teams', async () => {
    let release!: () => void
    h.gate = new Promise<void>((r) => { release = r })
    const reached = new Promise<void>((r) => { h.atGate = r })

    const pick = DispersalDraftEngine.makePick('D', 'back', 'a-P')
    await reached
    const award = waiverAward('P')
    await new Promise((r) => setTimeout(r, 25)) // without the lock the award has landed by now
    release()

    await pick
    expect(await award).toEqual({ ran: true, value: false })
    expect(holders('P')).toEqual(['rr-back'])
  })

  it('a player the run awarded first is refused, and the turn stays', async () => {
    await waiverAward('P')
    await expect(DispersalDraftEngine.makePick('D', 'back', 'a-P')).rejects.toMatchObject({ code: 'PLAYER_GONE' })
    expect(holders('P')).toEqual(['rr-winner'])
    expect(h.draft.currentPickIndex).toBe(0)
  })

  it('🛑 while the league is held: refused with "try again", nothing written, the turn does not move', async () => {
    vi.useFakeTimers()
    h.locks.set(LOCK, RUN)
    const refused = expect(DispersalDraftEngine.makePick('D', 'back', 'a-P')).rejects.toThrow(WAIVER_RUN_IN_PROGRESS_MESSAGE)
    await vi.advanceTimersByTimeAsync(60_000)
    await refused
    expect(db.$transaction).not.toHaveBeenCalled()
    expect(h.draft).toMatchObject({ currentPickIndex: 0, status: 'in_progress' })
    expect(h.picks).toEqual([])
    expect(holders('P')).toEqual([])
    // A refused pick must not free the run's lock.
    expect(h.locks.get(LOCK)).toBe(RUN)
  })

  it('🛑 the clock’s auto-pick waits for the next tick instead of skipping or passing the turn', async () => {
    vi.useFakeTimers()
    const tick = async () => {
      const run = processExpiredDispersalPicks({ now: new Date(T0.getTime() + 61_000) })
      await vi.advanceTimersByTimeAsync(60_000)
      return run
    }
    h.locks.set(LOCK, RUN)
    expect(await tick()).toEqual({ scanned: 1, advanced: 0, errors: [{ draftId: 'D', error: WAIVER_RUN_IN_PROGRESS_MESSAGE }] })
    expect(h.draft).toMatchObject({ currentPickIndex: 0, passedRosterIds: [], status: 'in_progress', updatedAt: T0 })
    expect(h.picks).toEqual([])

    h.locks.clear()
    expect(await tick()).toEqual({ scanned: 1, advanced: 1, errors: [] })
    expect(h.picks).toEqual([expect.objectContaining({ rosterId: 'back', assetId: 'P', isPassed: false, isAutoPick: true })])
    expect(h.draft.currentPickIndex).toBe(1)
    expect(holders('P')).toEqual(['rr-back'])
  })

  it('[control] passing takes no lock: it adds nobody', async () => {
    h.locks.set(LOCK, RUN)
    h.draft.participantRosterIds = ['back', 'old']
    h.draft.draftOrder = ['back', 'old', 'back', 'old']
    await DispersalDraftEngine.makePick('D', 'back', 'PASS')
    expect(h.draft.passedRosterIds).toEqual(['back'])
    expect(h.acquired).toEqual([])
  })
})

describe('a pick from a dissolved team’s pool', () => {
  it('[control] takes no lock, and lands even while a waiver run holds the league', async () => {
    h.locks.set(LOCK, RUN)
    Object.assign(h.draft, {
      scenario: 'orphan_teams', sourceRosterIds: ['old'],
      assetPool: ['P', 'Q'].map((id) => ({ ...freeAgent(id), freeAgent: undefined, sourceRosterId: 'old' })),
    })
    h.rows = [{ rosterId: 'rr-old', playerId: 'P', droppedAt: null }]
    await DispersalDraftEngine.makePick('D', 'back', 'a-P')
    expect(h.acquired).toEqual([])
    expect(holders('P')).toEqual(['rr-back'])
    expect(h.draft.currentPickIndex).toBe(1)
  })
})
