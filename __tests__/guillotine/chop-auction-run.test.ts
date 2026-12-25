/**
 * The chop-night auction's server side (lib/guillotine/chopAuctionRun.ts): opening once per chop in board order, the
 * clock awarding a closed lot through the waiver award's writes (roster + FAAB debit, RedraftRosterPlayer, the
 * transaction row, the FAAB mirror, the release row's winner), falling to the next bid when the top one cannot be
 * honoured, calling the auction off when the chop is undone, and who may bid.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => {
  const NOW = new Date('2026-12-03T12:00:00.000Z')
  const db = {
    settings: {} as Record<string, unknown>,
    waiverType: 'faab',
    events: [] as Array<{ id: string; leagueId: string; eventType: string; metadata: unknown; createdAt: Date }>,
    rosters: [] as Array<{ id: string; leagueId: string; platformUserId: string; playerData: unknown; faabRemaining: number; redraftRosterId: string | null }>,
    chopped: new Set<string>(),
    released: [] as Array<{ playerId: string; playerName: string; position: string; team: string | null; scoringPeriod: number; seasonId: string; availableAt: Date }>,
    viewer: new Map<string, string>(),
    dropRefusal: null as string | null,
  }
  const calls: Record<string, unknown[]> = {}
  const rec = (name: string, v: unknown) => {
    ;(calls[name] ??= []).push(v)
  }
  let seq = 0
  const prisma: Record<string, unknown> = {
    $queryRaw: async () => {
      rec('lock', 1)
      return []
    },
    redraftSeason: { findUnique: async () => ({ leagueId: 'L1', status: 'active' }) },
    league: {
      findUnique: async () => ({ settings: db.settings, name: 'Chop Shop', userId: 'owner', sport: 'NFL', rosterSize: 3, platform: 'allfantasy', irSlots: 0, leagueVariant: null, leagueType: 'redraft', season: 2026, bestBallMode: false }),
    },
    guillotineSeason: { findFirst: async () => ({ id: 'G1' }) },
    guillotineWaiverRelease: {
      findFirst: async (a: { where: { playerId?: string; scoringPeriod?: number } }) => {
        const rows = db.released.filter((r) => (a.where.playerId ? r.playerId === a.where.playerId : true) && (a.where.scoringPeriod != null ? r.scoringPeriod === a.where.scoringPeriod : true))
        const r = [...rows].sort((x, y) => y.availableAt.getTime() - x.availableAt.getTime())[0]
        return r ? { ...r, id: `rel-${r.playerId}` } : null
      },
      findMany: async (a: { where: { scoringPeriod?: number } }) => db.released.filter((r) => a.where.scoringPeriod == null || r.scoringPeriod === a.where.scoringPeriod),
    },
    guillotineEventLog: {
      findMany: async (a: { where: { leagueId?: string } }) =>
        [...db.events].filter((e) => !a.where.leagueId || e.leagueId === a.where.leagueId).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()),
      findUnique: async (a: { where: { id: string } }) => db.events.find((e) => e.id === a.where.id) ?? null,
      create: async (a: { data: { leagueId: string; eventType: string; metadata: unknown } }) => {
        seq += 1
        db.events.push({ id: `ev${seq}`, ...a.data, createdAt: new Date(NOW.getTime() + seq) })
      },
      update: async (a: { where: { id: string }; data: { metadata: unknown } }) => {
        const e = db.events.find((x) => x.id === a.where.id)!
        e.metadata = a.data.metadata
      },
    },
    roster: {
      findMany: async (a: { where: { leagueId?: string } }) => db.rosters.filter((r) => !a.where.leagueId || r.leagueId === a.where.leagueId).map((r) => ({ ...r })),
      findFirst: async (a: { where: { id: string } }) => {
        const r = db.rosters.find((x) => x.id === a.where.id)
        return r ? { ...r } : null
      },
      update: async (a: { where: { id: string }; data: { playerData: unknown; faabRemaining: number } }) => {
        const r = db.rosters.find((x) => x.id === a.where.id)!
        r.playerData = a.data.playerData
        r.faabRemaining = a.data.faabRemaining
        rec('rosterUpdate', a)
      },
    },
    redraftRoster: { findUnique: async () => ({ isEliminated: false }) },
    redraftRosterPlayer: { findMany: async () => [] },
    guillotineRosterState: {
      findFirst: async (a: { where: { rosterId: string } }) => (db.chopped.has(a.where.rosterId) ? { rosterId: a.where.rosterId } : null),
      findMany: async () => [...db.chopped].map((rosterId) => ({ rosterId })),
    },
    waiverTransaction: { create: async (a: unknown) => rec('txn', a) },
  }
  prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)
  return { NOW, db, calls, rec, prisma }
})

vi.mock('@/lib/prisma', () => ({ prisma: h.prisma }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({
  getEffectiveLeagueWaiverSettings: async () => ({ normalizedWaiverType: h.db.waiverType, faabMinBid: 0, allowZeroFaabBid: false, waiverEngineConfig: {}, maxDropsPerWeek: null }),
}))
vi.mock('@/lib/waiver-wire/transaction-eligibility', () => ({ waiverRunDropRefusal: async () => h.db.dropRefusal }))
vi.mock('@/lib/waiver-wire/leagueWaiverLock', () => ({
  withLeagueWaiverLock: async (_l: string, label: string, fn: () => Promise<unknown>) => {
    h.rec('waiverLock', label)
    return { ran: true, value: await fn() }
  },
}))
vi.mock('@/lib/waiver-wire/redraftRosterHolder', () => ({ redraftHolderOtherThan: async () => null }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ applyRedraftRosterMoves: async (_tx: unknown, input: unknown) => h.rec('redraftMoves', input) }))
vi.mock('@/lib/league-runtime/reconcileRosterRedraftLinks', () => ({ ensureSeasonRosterLinksBeforeMove: async () => undefined }))
vi.mock('@/lib/league/faabMirror', () => ({ copyGenericFaabToRedraft: async (_tx: unknown, ids: string[]) => h.rec('faabMirror', ids) }))
vi.mock('@/lib/league/rosterLimit', () => ({
  leagueRosterLimit: () => ({ limit: 3, counts: {} }),
  countTowardRosterLimit: (playerData: { players?: string[] }) => playerData?.players?.length ?? 0,
  reservePlayerIds: () => new Set<string>(),
}))
// Everyone on a roster and on the block is a running back, but for b1 and b2.
vi.mock('@/lib/waiver-wire/dropped-player-waivers', () => ({
  loadDroppedPlayerPositions: async (ids: string[]) => new Map(ids.map((id) => [id, id === 'b1' || id === 'b2' ? 'WR' : 'RB'])),
}))
vi.mock('@/lib/orphan-ai-manager/orphanRosterResolver', () => ({ isOrphanPlatformUserId: () => false }))
vi.mock('@/lib/guillotine/choppedReleases', () => ({
  claimedPlayerIds: async () => new Set(['p-taken']),
  recordChopReleaseClaim: async (input: unknown) => {
    h.rec('releaseClaim', input)
    return true
  },
}))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({ findViewerRosterId: async (_l: string, userId: string) => h.db.viewer.get(userId) ?? null }))
vi.mock('@/lib/guillotine/importedLeagueGuard', () => ({ isImportedLeague: async () => false }))
vi.mock('@/lib/guillotine/rosterDisplayNames', () => ({ resolveRosterDisplayNames: async (_l: string, ids: string[]) => new Map(ids.map((id) => [id, `Team ${id}`])) }))
vi.mock('@/lib/draft-room/getResolvedDraftPoolForLeague', () => ({
  getResolvedDraftPoolForLeague: async () => ({ entries: [{ playerId: 'p3' }, { playerId: 'p1' }, { playerId: 'p2' }] }),
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: async (...a: unknown[]) => h.rec('chat', a) }))
vi.mock('@/lib/notifications/resolveAppUserIds', () => ({ resolveRecipients: async (ids: string[]) => ({ userIds: ids.map((i) => `app-${i}`) }) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: async (a: unknown) => h.rec('notify', a) }))

import { CHOP_AUCTION_KEY, readAuctionState } from '@/lib/guillotine/chopAuction'
import { advanceChopAuction, loadChopAuctionView, openChopAuctionForSeason, placeChopAuctionBid } from '@/lib/guillotine/chopAuctionRun'

const { NOW, db, calls } = h
const at = (sec: number) => new Date(NOW.getTime() + sec * 1000)
const state = () => readAuctionState(db.events[db.events.length - 1]!.metadata)!

beforeEach(() => {
  for (const k of Object.keys(calls)) delete calls[k]
  db.settings = { [CHOP_AUCTION_KEY]: { enabled: true, minutesPerPlayer: 1, startDelayMinutes: 0 } }
  db.waiverType = 'faab'
  db.events = []
  db.chopped = new Set(['rDead'])
  db.dropRefusal = null
  db.viewer = new Map([['u1', 'r1'], ['u2', 'r2'], ['uDead', 'rDead']])
  db.rosters = [
    { id: 'r1', leagueId: 'L1', platformUserId: 'u1', playerData: { players: ['a1'] }, faabRemaining: 50, redraftRosterId: 'rr1' },
    { id: 'r2', leagueId: 'L1', platformUserId: 'u2', playerData: { players: ['b1', 'b2', 'b3'] }, faabRemaining: 30, redraftRosterId: 'rr2' },
    { id: 'rDead', leagueId: 'L1', platformUserId: 'uDead', playerData: { players: [] }, faabRemaining: 99, redraftRosterId: 'rr3' },
  ]
  db.released = ['p1', 'p2', 'p3', 'p-taken'].map((playerId) => ({ playerId, playerName: playerId.toUpperCase(), position: 'RB', team: 'BUF', scoringPeriod: 5, seasonId: 'G1', availableAt: at(-60) }))
})

describe('openChopAuctionForSeason', () => {
  it('opens one auction for the chop, in board order, without players already picked up, and announces it', async () => {
    const out = await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
    expect(out).toEqual({ outcome: 'opened', week: 5, lots: 3 })
    const s = state()
    expect(s.lots.map((l) => l.playerId)).toEqual(['p3', 'p1', 'p2'])
    expect(s.status).toBe('live')
    expect(s.lots[0]!.status).toBe('open')
    expect(calls.chat).toHaveLength(1)
    // Survivors only: the chopped team is not told to bid.
    expect((calls.notify![0] as { userIds: string[] }).userIds.sort()).toEqual(['app-u1', 'app-u2'])
    // A second tick for the same chop opens nothing.
    expect(await openChopAuctionForSeason({ seasonId: 'S1', now: at(5) })).toEqual({ outcome: 'done' })
    expect(db.events).toHaveLength(1)
  })

  it('does nothing when the rule is off', async () => {
    db.settings = {}
    expect(await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })).toEqual({ outcome: 'off' })
    expect(db.events).toHaveLength(0)
  })

  it('records the week as skipped in a league that is not on FAAB, so nothing is held', async () => {
    db.waiverType = 'rolling'
    expect(await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })).toEqual({ outcome: 'skipped', week: 5, reason: 'not_faab' })
    expect(state().status).toBe('done')
    expect(calls.chat).toBeUndefined()
  })

  it('never opens for a chop older than a day', async () => {
    for (const r of db.released) r.availableAt = at(-25 * 3600)
    expect(await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })).toEqual({ outcome: 'stale' })
  })
})

describe('bidding', () => {
  beforeEach(async () => {
    await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
  })

  it('takes a surviving manager’s bid on the player on the block', async () => {
    const out = await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 7, now: at(5) })
    expect(out.ok).toBe(true)
    expect(state().lots[0]!.bids).toEqual([{ rosterId: 'r1', amount: 7, at: at(5).toISOString(), dropPlayerId: null }])
    expect(calls.lock?.length).toBeGreaterThan(0)
    if (out.ok) expect(out.view.current?.highBid).toEqual({ amount: 7, name: 'Team r1', isMe: true })
  })

  it('refuses a chopped team, a full roster with no drop, more than its FAAB, and a non-manager', async () => {
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'uDead', playerId: 'p3', amount: 1, now: at(5) })).toMatchObject({ ok: false, status: 403, code: 'not_alive' })
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 1, now: at(5) })).toMatchObject({ ok: false, code: 'drop_required' })
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 1, dropPlayerId: 'zzz', now: at(5) })).toMatchObject({ ok: false, code: 'bad_drop' })
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 51, now: at(5) })).toMatchObject({ ok: false, code: 'over_faab' })
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'stranger', playerId: 'p3', amount: 1, now: at(5) })).toMatchObject({ ok: false, status: 403, code: 'not_manager' })
    expect(state().lots[0]!.bids).toEqual([])
  })

  it('a full roster may bid by naming a drop', async () => {
    const out = await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 4, dropPlayerId: 'b3', now: at(5) })
    expect(out.ok).toBe(true)
    expect(state().lots[0]!.bids[0]!.dropPlayerId).toBe('b3')
  })
})

describe('position limits', () => {
  const limitRunningBacks = () => {
    db.settings = { ...db.settings, position_limits: { RB: 1 } }
  }

  it('refuses a bid that would put a team over, unless its drop makes the room', async () => {
    limitRunningBacks()
    await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
    const bid = { leagueId: 'L1', playerId: 'p3', amount: 4, now: at(5) }
    expect(await placeChopAuctionBid({ ...bid, userId: 'u1' })).toMatchObject({
      ok: false, code: 'position_limit', error: 'Position limit: You would have 2 at RB, and this league allows 1.',
    })
    expect(await placeChopAuctionBid({ ...bid, userId: 'u2', dropPlayerId: 'b1' })).toMatchObject({ ok: false, code: 'position_limit' })
    expect(await placeChopAuctionBid({ ...bid, userId: 'u2', dropPlayerId: 'b3' })).toMatchObject({ ok: true })
  })

  it('falls to the next bid when the winner is over a limit by the time the clock runs out', async () => {
    await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 4, dropPlayerId: 'b3', now: at(5) })
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 9, now: at(10) })
    limitRunningBacks()
    await advanceChopAuction('L1', at(61))
    expect(state().lots[0]).toMatchObject({ status: 'sold', winner: { rosterId: 'r2', amount: 4, dropPlayerId: 'b3' } })
    expect(db.rosters.find((r) => r.id === 'r1')).toMatchObject({ playerData: { players: ['a1'] }, faabRemaining: 50 })
  })
})

describe('the clock and the award', () => {
  beforeEach(async () => {
    await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
  })

  it('does nothing (takes no lock) before the clock runs out', async () => {
    const out = await advanceChopAuction('L1', at(30))
    expect(out.advanced).toBe(false)
    expect(calls.waiverLock).toBeUndefined()
  })

  it('awards the high bid through the waiver writes and opens the next player', async () => {
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 4, dropPlayerId: 'b3', now: at(5) })
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 9, now: at(10) })
    const out = await advanceChopAuction('L1', at(61))
    expect(out.advanced).toBe(true)
    expect(calls.waiverLock).toEqual(['chop-auction'])
    const s = state()
    expect(s.lots[0]).toMatchObject({ status: 'sold', winner: { rosterId: 'r1', amount: 9, dropPlayerId: null } })
    expect(s.lots[1]!.status).toBe('open')
    expect(s.lots[1]!.endsAt).toBe(at(61 + 60).toISOString())
    const r1 = db.rosters.find((r) => r.id === 'r1')!
    expect(r1.faabRemaining).toBe(41)
    expect(r1.playerData).toEqual({ players: ['a1', 'p3'] })
    expect(calls.txn).toEqual([{ data: expect.objectContaining({ leagueId: 'L1', rosterId: 'r1', addPlayerId: 'p3', dropPlayerId: null, faabSpent: 9, claimId: null }) }])
    expect(calls.redraftMoves).toEqual([expect.objectContaining({ acquisitionType: 'waiver', moves: [{ playerId: 'p3', fromRosterId: null, toRosterId: 'r1' }] })])
    expect(calls.faabMirror).toEqual([['r1']])
    expect(calls.releaseClaim).toEqual([expect.objectContaining({ playerId: 'p3', rosterId: 'r1', winningBid: 9 })])
  })

  it('falls to the next bid when the winner can no longer pay, and that team pays its own bid with its drop', async () => {
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u2', playerId: 'p3', amount: 4, dropPlayerId: 'b3', now: at(5) })
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 9, now: at(10) })
    db.rosters.find((r) => r.id === 'r1')!.faabRemaining = 3 // spent elsewhere before the clock ran out
    await advanceChopAuction('L1', at(61))
    const lot = state().lots[0]!
    expect(lot.winner).toEqual({ rosterId: 'r2', amount: 4, dropPlayerId: 'b3' })
    expect(lot.note).toMatch(/Passed over a \$9 bid \(not enough FAAB left\)/)
    expect(db.rosters.find((r) => r.id === 'r2')!.playerData).toEqual({ players: ['b1', 'b2', 'p3'] })
    expect(db.rosters.find((r) => r.id === 'r1')!.faabRemaining).toBe(3)
  })

  it('a player with no bids is not sold and is released to waivers', async () => {
    await advanceChopAuction('L1', at(61))
    expect(state().lots[0]).toMatchObject({ status: 'unsold', winner: null, note: 'No bids' })
    expect(calls.rosterUpdate).toBeUndefined()
  })

  it('a late bid keeps the lot open past its original end', async () => {
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 2, now: at(55) })
    expect((await advanceChopAuction('L1', at(61))).advanced).toBe(false)
    expect(state().lots[0]!.status).toBe('open')
    await advanceChopAuction('L1', at(71))
    expect(state().lots[0]!.status).toBe('sold')
  })

  it('a bid after the clock ran out is refused, even before the clock is moved', async () => {
    expect(await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 2, now: at(61) })).toMatchObject({ ok: false, code: 'closed' })
  })

  it('calls the auction off when the chop was undone, selling nothing', async () => {
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p3', amount: 9, now: at(5) })
    db.released = []
    const out = await advanceChopAuction('L1', at(61))
    expect(out.finished).toBe(true)
    expect(state()).toMatchObject({ status: 'done', cancelledReason: 'chop_undone' })
    expect(calls.rosterUpdate).toBeUndefined()
    // The summary is posted once the auction ends.
    expect(calls.chat).toHaveLength(2)
  })

  it('posts the summary when the last player closes', async () => {
    await advanceChopAuction('L1', at(61))
    await advanceChopAuction('L1', at(122))
    await placeChopAuctionBid({ leagueId: 'L1', userId: 'u1', playerId: 'p2', amount: 3, now: at(130) })
    const out = await advanceChopAuction('L1', at(183))
    expect(out.finished).toBe(true)
    const chat = calls.chat![1] as [string, string, string]
    expect(chat[2]).toMatch(/1 sold, 2 to waivers\. P2 → Team r1 \(\$3\)/)
  })
})

describe('the room', () => {
  it('shows a full roster its drop choices and moves the clock on read', async () => {
    await openChopAuctionForSeason({ seasonId: 'S1', now: NOW })
    const view = await loadChopAuctionView('L1', 'u2', { now: at(61) })
    expect(view?.results[0]).toMatchObject({ playerId: 'p3', sold: false })
    expect(view?.current?.playerId).toBe('p1')
    expect(view?.me).toMatchObject({ rosterId: 'r2', canBid: true, rosterFull: true, faabRemaining: 30 })
    expect(view?.me?.dropOptions.map((d) => d.playerId)).toEqual(['b1', 'b2', 'b3'])
  })
})
