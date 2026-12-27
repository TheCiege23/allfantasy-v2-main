// @vitest-environment node
/**
 * A sealed tribe swap never opens under a vote. Who votes, and who can be voted out, is read from live
 * tribe membership, and by default an NBA league's lineup lock (Monday 6 PM ET) falls an hour before
 * its vote closes. A swap still sealed at the merge is dropped: there are no tribes left to swap.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  survivorTribeSwap: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
  survivorTribe: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  survivorTribeMember: { findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  survivorTribeChatMember: { deleteMany: vi.fn(), create: vi.fn() },
  survivorTribalCouncil: { findFirst: vi.fn(), findMany: vi.fn() },
  survivorPlayer: { findMany: vi.fn(), update: vi.fn() },
  survivorChatChannel: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  survivorChatMessage: { create: vi.fn() },
  survivorAuditEntry: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
  survivorGameState: { findUnique: vi.fn(), updateMany: vi.fn() },
  survivorNotification: { updateMany: vi.fn() },
  league: { findUnique: vi.fn(), update: vi.fn() },
  roster: { findMany: vi.fn() },
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('@/lib/survivor/SurvivorLeagueConfig', () => ({ getSurvivorConfig: vi.fn(async () => ({ configId: 'cfg' })) }))
vi.mock('@/lib/survivor/SurvivorRosterState', () => ({ getActiveRosterIdsForLeague: vi.fn(async () => ['r1', 'r2', 'r3', 'r4']) }))
vi.mock('@/lib/survivor/survivorSetupTransaction', () => ({ withSurvivorSetupTransaction: vi.fn(async (_id: string, fn: (d: typeof db) => unknown) => fn(db)) }))
vi.mock('@/lib/survivor/survivorTribeChatProvisioning', () => ({ provisionSurvivorChats: vi.fn(async () => ({ leagueChannelId: 'lc' })) }))
vi.mock('@/lib/survivor/SurvivorAuditLog', () => ({ appendSurvivorAudit: vi.fn(async () => undefined) }))
vi.mock('@/lib/survivor/hostEngine', () => ({ postHostMessage: vi.fn(async () => undefined) }))

import { buildSurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { executeMerge } from '@/lib/survivor/tribeEngine'
import { getTribeShuffleView, revealDueTribeSwap } from '@/lib/survivor/tribeSwapService'

const plan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 16, draftAt: new Date('2026-10-18T00:00:00Z'), now: new Date('2026-10-18T00:00:00Z') })
const doublePlan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 24, draftAt: new Date('2027-01-10T00:00:00Z'), now: new Date('2027-01-10T00:00:00Z') })
const week = plan.eliminationWeeks[0]!
const doubleWeek = doublePlan.eliminationWeeks.find((w, i) => doublePlan.eliminationWeeks[i + 1] === w)!

const lock = new Date('2026-11-02T23:00:00Z') // Monday 6 PM ET
const beforeVoteCloses = new Date('2026-11-02T23:30:00Z')
const sealed = {
  id: 'swap-1', week, swapType: 'random_shuffle', revealAt: lock, revealedAt: null, newTribes: null,
  beforeSnapshot: [{ tribeId: 'vela', rosterIds: ['r1', 'r2'] }, { tribeId: 'koa', rosterIds: ['r3', 'r4'] }],
  afterSnapshot: [{ tribeId: 'vela', rosterIds: ['r1', 'r3'] }, { tribeId: 'koa', rosterIds: ['r2', 'r4'] }],
}

function arrange(game: Record<string, unknown>, settings: Record<string, unknown> = { survivor_full_season_plan: plan }) {
  db.survivorGameState.findUnique.mockResolvedValue({ currentWeek: week, mergeTriggeredAt: null, activeCouncilId: null, weekScoringFinalAt: null, needsTribalLock: true, ...game })
  db.league.findUnique.mockResolvedValue({ sport: 'NBA', language: 'en', settings })
}

beforeEach(() => {
  vi.clearAllMocks()
  db.survivorTribeSwap.findFirst.mockResolvedValue(sealed)
  db.survivorTribeSwap.findUnique.mockResolvedValue(sealed)
  db.survivorTribeSwap.findMany.mockResolvedValue([sealed])
  db.survivorTribeSwap.deleteMany.mockResolvedValue({ count: 1 })
  db.survivorTribe.findFirst.mockResolvedValue(null)
  db.survivorTribe.findMany.mockResolvedValue([
    { id: 'vela', members: [{ rosterId: 'r1' }, { rosterId: 'r2' }] },
    { id: 'koa', members: [{ rosterId: 'r3' }, { rosterId: 'r4' }] },
  ])
  db.survivorTribe.create.mockResolvedValue({ id: 'merged' })
  db.survivorTribeMember.findMany.mockResolvedValue([])
  db.survivorTribalCouncil.findFirst.mockResolvedValue(null)
  db.survivorTribalCouncil.findMany.mockResolvedValue([])
  db.survivorAuditEntry.findMany.mockResolvedValue([])
  db.survivorChatChannel.findFirst.mockResolvedValue({ id: 'league-chat' })
  db.survivorChatChannel.findMany.mockResolvedValue([])
  db.survivorPlayer.findMany.mockResolvedValue([1, 2, 3, 4].map((n) => ({ userId: `u${n}`, redraftRosterId: `r${n}` })))
})

const nobodyMoved = () => {
  expect(db.survivorTribeMember.deleteMany).not.toHaveBeenCalled()
  expect(db.survivorPlayer.update).not.toHaveBeenCalled()
  expect(db.survivorTribeSwap.update).not.toHaveBeenCalled()
}

describe('a due swap during a vote', () => {
  it('waits while the council is open, then opens on the first check after it', async () => {
    arrange({ activeCouncilId: 'c1', weekScoringFinalAt: new Date('2026-10-27T12:00:00Z') })
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses })).toEqual({ revealed: false, waitsForVote: true })
    nobodyMoved()

    // The vote is read and someone went home.
    arrange({ weekScoringFinalAt: new Date('2026-10-27T12:00:00Z'), needsTribalLock: false })
    db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'vela' }])
    db.survivorAuditEntry.findMany.mockResolvedValue([{ action: 'player_eliminated' }])
    db.survivorTribalCouncil.findFirst.mockResolvedValue({ isRevealed: true })
    expect(await revealDueTribeSwap('L', { now: new Date('2026-11-03T00:05:00Z') })).toEqual({ revealed: true, swapId: 'swap-1' })
    expect(db.survivorPlayer.update).toHaveBeenCalledWith({ where: { leagueId_userId: { leagueId: 'L', userId: 'u3' } }, data: { tribeId: 'vela', canAccessTribeChat: true } })
  })

  it('waits once the final scores have picked who attends, before the council opens', async () => {
    arrange({ weekScoringFinalAt: new Date('2026-11-02T22:00:00Z') })
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses })).toEqual({ revealed: false, waitsForVote: true })
    nobodyMoved()
  })

  it('waits between the two councils of a double week', async () => {
    expect(doubleWeek).toBeDefined()
    arrange({ currentWeek: doubleWeek, weekScoringFinalAt: new Date('2026-11-02T22:00:00Z') }, { survivor_full_season_plan: doublePlan })
    db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'vela' }])
    db.survivorAuditEntry.findMany.mockResolvedValue([{ action: 'player_eliminated' }])
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses })).toEqual({ revealed: false, waitsForVote: true })
    nobodyMoved()
  })

  it('waits for a vote the host has not read yet, so the new tribes cannot give away who left', async () => {
    arrange({ weekScoringFinalAt: new Date('2026-11-02T22:00:00Z'), needsTribalLock: false })
    db.survivorTribalCouncil.findMany.mockResolvedValue([{ attendingTribeId: 'vela' }])
    db.survivorAuditEntry.findMany.mockResolvedValue([{ action: 'player_eliminated' }])
    db.survivorTribalCouncil.findFirst.mockResolvedValue({ isRevealed: false })
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses })).toEqual({ revealed: false, waitsForVote: true })
    nobodyMoved()
  })

  it('also waits when the commissioner asks to open it now', async () => {
    arrange({ activeCouncilId: 'c1' })
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses, force: true, actorUserId: 'host' })).toEqual({ revealed: false, waitsForVote: true })
    nobodyMoved()
  })

  it('opening the swap screen does not open it either, and the screen is told why it is late', async () => {
    arrange({ activeCouncilId: 'c1' })
    db.survivorTribe.findMany.mockResolvedValue([{ id: 'vela', name: 'Vela', isMerged: false }, { id: 'koa', name: 'Koa', isMerged: false }])
    db.roster.findMany.mockResolvedValue([])
    const during = await getTribeShuffleView('L', 'u1', beforeVoteCloses)
    expect(during).toMatchObject({ sealed: true, swapWaitsForVote: true, swap: { sealed: true, after: null } })
    nobodyMoved()
    // Before the lock it is only sealed, vote or no vote.
    expect(await getTribeShuffleView('L', 'u1', new Date('2026-11-02T20:00:00Z'))).toMatchObject({ sealed: true, swapWaitsForVote: false })
  })

  it('opens at the lock as before while the games are still being played, and in a week without a vote', async () => {
    arrange({})
    expect(await revealDueTribeSwap('L', { now: lock })).toEqual({ revealed: true, swapId: 'swap-1' })
    const rest = plan.eliminationWeeks[0]! - 1
    arrange({ currentWeek: rest, weekScoringFinalAt: new Date('2026-11-02T22:00:00Z'), needsTribalLock: false })
    expect(await revealDueTribeSwap('L', { now: lock })).toEqual({ revealed: true, swapId: 'swap-1' })
  })

  it('without a season plan, waits from the final scores until the council has been settled', async () => {
    arrange({ weekScoringFinalAt: new Date('2026-11-02T22:00:00Z'), needsTribalLock: true }, {})
    expect(await revealDueTribeSwap('L', { now: lock })).toEqual({ revealed: false, waitsForVote: true })
    arrange({ weekScoringFinalAt: new Date('2026-11-02T22:00:00Z'), needsTribalLock: false }, {})
    expect(await revealDueTribeSwap('L', { now: lock })).toEqual({ revealed: true, swapId: 'swap-1' })
  })
})

describe('a swap still sealed at the merge', () => {
  const dropped = () => {
    expect(db.survivorTribeSwap.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['swap-1'] }, revealedAt: null } })
    expect(db.survivorNotification.updateMany).toHaveBeenCalledWith({ where: { leagueId: 'L', type: 'tribe_swap', status: 'pending' }, data: { status: 'expired' } })
    expect(db.survivorAuditEntry.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'tribe_swap_cancelled', data: { swapId: 'swap-1', swapType: 'random_shuffle', reason: 'merged' } }) })
    // The draw stays secret even though it will never be used.
    expect(JSON.stringify(db.survivorAuditEntry.create.mock.calls)).not.toContain('"r1"')
  }

  it('is dropped by the merge', async () => {
    arrange({})
    await executeMerge('L', week)
    dropped()
  })

  it('never pulls the merged cast back into the old tribes', async () => {
    arrange({ mergeTriggeredAt: new Date('2026-11-01T00:00:00Z') })
    db.survivorTribe.findFirst.mockResolvedValue({ id: 'merged' })
    expect(await revealDueTribeSwap('L', { now: beforeVoteCloses })).toEqual({ revealed: false })
    nobodyMoved()
    dropped()
  })
})
