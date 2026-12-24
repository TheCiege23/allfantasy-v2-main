/**
 * A trade stays with the manager who made it when the team changes hands (2026-12-24).
 *
 * Production: 11 Sleeper leagues credited one side of a trade to two managers. The writer used the roster's
 * owner today, so each sync after a handover added the new manager and kept the old one. The verification
 * behind the four-hourly history refresh then failed those leagues on every run.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; historyId: string; transactionId: string; createdAt: Date; platform: string } & Record<string, unknown>
const h = vi.hoisted(() => ({ rows: [] as unknown[], proof: null as unknown, clock: 0, failOn: null as string | null, owners: new Map<string, string>() }))
const rows = () => h.rows as Row[]

vi.mock('server-only', () => ({}))
vi.mock('@/lib/rankings-engine/hall-of-fame', () => ({ upsertSeasonResults: vi.fn() }))
vi.mock('@/lib/prisma', () => {
  const all = () => h.rows as Row[]
  return { prisma: {
    league: { findUnique: async () => ({ id: 'L', platform: 'sleeper', platformLeagueId: 'S', userId: 'u', isDynasty: true }) },
    seasonResult: { findFirst: async () => null },
    dynastyBackfillStatus: { upsert: async () => ({}), update: async () => ({}) },
    leagueDynastySeason: {
      findUnique: async () => ({ metadata: {} }),
      upsert: async ({ update }: { update: { metadata?: { historyProof?: unknown } } }) => { if (update.metadata?.historyProof) h.proof = update.metadata.historyProof },
    },
    leagueTradeHistory: { upsert: async ({ create }: { create: { sleeperUsername: string } }) => ({ id: 'h:' + create.sleeperUsername }) },
    leagueTrade: {
      findMany: async ({ where }: { where: { transactionId: { in: string[] }; platform: string } }) => all()
        .filter((r) => where.transactionId.in.includes(r.transactionId) && r.platform === where.platform)
        .map((r) => ({ ...r, history: { sleeperUsername: r.historyId.slice(2) } })),
      upsert: async ({ where, create, update }: { where: { historyId_transactionId: { historyId: string; transactionId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const key = where.historyId_transactionId
        if (h.failOn === key.historyId) throw new Error('write failed')
        const found = all().find((r) => r.historyId === key.historyId && r.transactionId === key.transactionId)
        if (found) Object.assign(found, update)
        else h.rows.push({ id: 'row' + h.rows.length + ':' + h.clock, createdAt: new Date(h.clock), ...create })
      },
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => { h.rows = all().filter((r) => !where.id.in.includes(r.id)) },
    },
  } }
})
vi.mock('@/lib/dynasty-import/sleeper-historical', async (original) => ({
  ...(await original<typeof import('@/lib/dynasty-import/sleeper-historical')>()),
  fetchSleeperStandings: async () => ({ rows: [{ rosterId: '1', wins: 1, losses: 0, pointsFor: 1, pointsAgainst: 0, champion: false }], championRosterId: null }),
  fetchSleeperRosterToOwner: async () => h.owners,
}))

import { persistTradesForSeason } from '@/lib/dynasty-import/normalize-historical'
import { managerAtTrade, resolveTradeManagers } from '@/lib/dynasty-import/tradeManagers'
import { runDynastyBackfill } from '@/lib/dynasty-import/backfill-orchestrator'
import { historyDigest } from '@/lib/league-import/sleeper/SleeperHistoryVerification'
import type { NormalizedTradeFact } from '@/lib/dynasty-import/types'

const day = (n: number) => Date.UTC(2026, 8, 1) + n * 86_400_000
/** Roster 1 sends p1 to roster 2 for p2. */
const trade = (id: string, at: number, extra: Partial<NormalizedTradeFact> = {}): NormalizedTradeFact => ({
  transactionId: id, season: 2026, week: 1, rosterIds: ['1', '2'], adds: { p1: '2', p2: '1' }, drops: { p1: '1', p2: '2' },
  draftPicks: [], created: at, creator: '', ...extra })
const owners = (one?: string) => new Map([...(one ? [['1', one] as const] : []), ['2', 'partner']])
const credited = (id: string) => rows().filter((r) => r.transactionId === id).map((r) => r.historyId.slice(2)).sort()
async function sync(at: number, trades: NormalizedTradeFact[], map: Map<string, string>, platform?: string) {
  h.clock = at
  vi.setSystemTime(at)
  return persistTradesForSeason('S', 2026, trades, map, platform)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  h.rows = []; h.proof = null; h.failOn = null; h.owners = owners('new')
})

describe('a sync after the team changed hands', () => {
  it('keeps the trade with the manager on record and credits nobody twice', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'))
    await sync(day(40), [trade('t1', day(2)), trade('t2', day(39))], owners('new'))
    expect(credited('t1')).toEqual(['old', 'partner'])
    expect(credited('t2')).toEqual(['new', 'partner'])
  })

  it('keeps it when nobody took the team over', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'))
    expect(await sync(day(40), [trade('t1', day(2))], owners())).toBe(2)
    expect(credited('t1')).toEqual(['old', 'partner'])
  })

  it('removes nothing itself: a row already credited twice waits for the history refresh', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'))
    h.rows.push({ ...rows()[0]!, id: 'dup', historyId: 'h:new', createdAt: new Date(day(30)) })
    await sync(day(40), [trade('t1', day(2))], owners('new'))
    expect(credited('t1')).toEqual(['new', 'old', 'partner'])
  })

  it('leaves other providers on the owner they send, whose id can be renamed', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'), 'espn')
    await sync(day(40), [trade('t1', day(2))], owners('renamed'), 'espn')
    expect(credited('t1')).toEqual(['old', 'partner', 'renamed'])
  })
})

describe('who ran the roster', () => {
  const row = (managerId: string, at: number) => ({ id: managerId, managerId, recordedAt: at, transactionId: 't', partnerRosterId: 2,
    playersGiven: [], playersReceived: [], picksGiven: [], picksReceived: [] })
  const ask = (sightings?: Array<[string, number]>) => managerAtTrade({ rosterId: '1', tradedAt: day(10), now: day(100), owner: 'b',
    recorded: [row('a', day(60)), row('b', day(70))], sightings: sightings?.map(([managerId, at]) => ({ rosterId: '1', managerId, at })) })

  it('is whoever was seen running it closest to the trade, not whoever was recorded first', () => {
    // Production 1352873819194273792: imported while `a` held a team `b` ran before and after.
    expect(ask()).toBe('a')
    expect(ask([['b', day(9)], ['a', day(55)]])).toBe('b')
    expect(ask([['a', day(8)], ['b', day(40)]])).toBe('a')
  })

  it('ignores someone else acting on the roster, and activity on another roster', () => {
    expect(ask([['commissioner', day(10)]])).toBe('a')
    expect(managerAtTrade({ rosterId: '1', tradedAt: day(10), now: day(100), owner: 'b', recorded: [row('a', day(60))],
      sightings: [{ rosterId: '7', managerId: 'b', at: day(10) }] })).toBe('a')
  })

  it('never matches sides it cannot tell apart', async () => {
    // A commissioner trade across four teams: rosters 3 and 4 move nothing and share a partner.
    const big = trade('big', day(2), { rosterIds: ['1', '2', '3', '4'] })
    const map = new Map([['1', 'a'], ['2', 'b'], ['3', 'c'], ['4', 'd']])
    await sync(day(3), [big], map)
    const managers = await resolveTradeManagers({ platformLeagueId: 'S', trades: [big], owners: map, sightings: [], now: day(50) })
    expect(['1', '2', '3', '4'].map((r) => managers.of('big', r))).toEqual(['a', 'b', 'c', 'd'])
    expect(managers.supersededRowIds).toEqual([])
  })
})

describe('the history refresh', () => {
  const tx = (id: string, type: string, at: number, creator: string, roster_ids: number[], assets = {}) => ({ transaction_id: id, type, status: 'complete',
    creator, roster_ids, created: at, status_updated: at, adds: null, drops: null, draft_picks: [], ...assets })
  const run = (moves: unknown[]) => {
    const feeds = Array.from({ length: 18 }, (_, i) => ({ week: i + 1, transactions: i ? [] : moves.filter((m) => (m as { type: string }).type === 'trade') }))
    h.clock = day(50)
    vi.setSystemTime(day(50))
    return runDynastyBackfill({ leagueId: 'L', force: true, canSealArchive: true,
      archive: new Map([['S', { season: 2026, status: 'in_season', sport: 'nfl', expectedTeams: 1, feeds, moves }]]) } as never)
  }
  const sent = tx('t1', 'trade', day(2), 'partner', [1, 2], { adds: { p1: 2, p2: 1 }, drops: { p1: 1, p2: 2 } })
  const proof = () => h.proof as { unresolved: number; managerHash: string }
  const ledger = () => historyDigest(rows().map((r) => r.transactionId + ':' + r.historyId.slice(2)))

  it('removes the second credit, and the proof matches what is stored', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'))
    h.rows.push({ ...rows()[0]!, id: 'dup', historyId: 'h:new', createdAt: new Date(day(30)) })
    expect((await run([sent, tx('w1', 'waiver', day(1), 'old', [1]), tx('w2', 'waiver', day(45), 'new', [1])])).success).toBe(true)
    expect(credited('t1')).toEqual(['old', 'partner'])
    expect(proof()).toMatchObject({ unresolved: 0, managerHash: ledger() })
  })

  it('moves a trade the import credited to a temporary manager', async () => {
    await sync(day(30), [trade('t1', day(2))], owners('temporary'))
    await run([sent, tx('w1', 'waiver', day(1), 'new', [1]), tx('w2', 'waiver', day(29), 'temporary', [1])])
    expect(credited('t1')).toEqual(['new', 'partner'])
    expect(proof().managerHash).toBe(ledger())
  })

  it('counts a trade as resolved when its manager left and is on record', async () => {
    await sync(day(3), [trade('t1', day(2))], owners('old'))
    h.owners = owners()
    await run([sent])
    expect(credited('t1')).toEqual(['old', 'partner'])
    expect(proof()).toMatchObject({ unresolved: 0, managerHash: ledger() })
  })

  it('still reports a trade nobody can be credited with', async () => {
    h.owners = owners()
    await run([sent])
    expect(proof().unresolved).toBe(1)
  })

  it('removes nothing when the write that replaces it fails', async () => {
    await sync(day(30), [trade('t1', day(2))], owners('temporary'))
    h.failOn = 'h:new'
    expect((await run([sent, tx('w1', 'waiver', day(1), 'new', [1])])).success).toBe(false)
    expect(credited('t1')).toEqual(['partner', 'temporary'])
  })
})
