// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * AN ESPN TRADE IS SAVED AS ONE TRADE.
 *
 * ESPN's activity feed sends one message per player in a trade. Each message used to be imported as its own
 * transaction, so on production 171 saved ESPN "trades" were really 58, and 154 of the 171 read as one player
 * for nothing (measured 2026-12-23 by grouping the saved rows on league and timestamp). Nothing that reads a
 * trade could use them: no grade, no market price, no collusion check.
 *
 * What these pin:
 *   1. the reader joins a topic's trade messages into one trade, every leg kept;
 *   2. the per-player fact rows keep the ids they have always had (590 are already stored);
 *   3. the one-player rows the whole trade replaces are removed, and ONLY once it is stored.
 */

const persistTradesForSeasonMock = vi.hoisted(() =>
  vi.fn(async (_league: string, _season: number, _trades: unknown[], _owners: Map<string, string>, _platform?: string, _sport?: string): Promise<number> => 2),
)
const prismaMock = vi.hoisted(() => ({
  leagueTrade: {
    deleteMany: vi.fn(async (_args: unknown) => ({ count: 0 })),
    findMany: vi.fn(async (_args: unknown): Promise<Array<{ historyId: string; transactionId: string }>> => []),
  },
}))
vi.mock('@/lib/dynasty-import/normalize-historical', () => ({ persistTradesForSeason: persistTradesForSeasonMock }))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))

import { mergeEspnTradeMessages, parseEspnTransactions } from '@/lib/league-import/espn/EspnLeagueFetchService'
import { supersededEspnTradePieceIds, type EspnImportTransaction } from '@/lib/league-import/adapters/espn/types'
import { espnTransactionFactRows } from '@/lib/league-import/espn/espnTransactionFacts'
import { deterministicTransactionFactId } from '@/lib/league-import/persistProviderTransactionFacts'
import { persistLiveTrades, removeSupersededEspnTradeRows } from '@/lib/import-os/collector/persistLiveTrades'
import { buildManagerIdentityIndex, deriveActivityNaturalKey } from '@/lib/decision-os/ingestion/importedActivityNormalizer'
import { InMemoryImportedActivityStore } from '@/lib/decision-os/ingestion/importedActivityStore'
import { buildPlatformManagerMapping, emitEspnTransactionActivity, ingestPlatformImportedActivity } from '@/lib/decision-os/ingestion/platformActivityEmitter'
import type { NormalizedImportResult, NormalizedTransaction } from '@/lib/league-import/types'

const DATE = 1761061591147 // one topic date: every message of a trade carries it
const msg = (id: string, player: string, from: string, to: string) => ({ id, messageTypeId: 244, targetId: player, from, to })
// Team 1 sends two players to team 2 and gets one back. Message ids are out of order on purpose.
const threeForTwo = [msg('m-c', '4429059', '1', '2'), msg('m-a', '4567048', '1', '2'), msg('m-b', '4890973', '2', '1')]
const feed = (...topics: Array<{ id?: string; date?: number; messages: Array<Record<string, unknown>> }>) => ({
  topics: topics.map((t, i) => ({ id: t.id ?? `topic-${i}`, date: t.date ?? DATE + i, messages: t.messages })),
})
const parse = (raw: unknown) => parseEspnTransactions(raw, new Map())

describe('reading ESPN trades', () => {
  it('joins the messages of one trade into one trade, with every player and both directions', () => {
    const out = parse(feed({ messages: threeForTwo }))
    expect(out).toHaveLength(1)
    const trade = out[0]!
    expect(trade.type).toBe('trade')
    expect(trade.teamIds).toEqual(['1', '2'])
    // adds = who received the player, drops = who gave him up
    expect(trade.adds).toEqual({ '4429059': '2', '4567048': '2', '4890973': '1' })
    expect(trade.drops).toEqual({ '4429059': '1', '4567048': '1', '4890973': '2' })
    expect(trade.playerId).toBeNull()
    expect(trade.pieces?.map((p) => p.transactionId)).toEqual(['m-c', 'm-a', 'm-b'])
  })

  it('names the trade by its smallest message id, whatever order ESPN sends the messages in', () => {
    const a = parse(feed({ messages: threeForTwo }))[0]!
    const b = parse(feed({ messages: [...threeForTwo].reverse() }))[0]!
    expect(a.transactionId).toBe('m-a')
    expect(b.transactionId).toBe('m-a')
    // The topic's own id is never the trade's id: it has never been stored, so its uniqueness is unknown.
    expect(parse(feed({ id: 'shared-topic-id', messages: threeForTwo }))[0]!.transactionId).toBe('m-a')
  })

  it('keeps two trades apart, even at the same instant with the same topic id', () => {
    const out = parse({
      topics: [
        { id: 'same', date: DATE, messages: [msg('x-2', 'p1', '1', '2'), msg('x-1', 'p2', '2', '1')] },
        { id: 'same', date: DATE, messages: [msg('y-2', 'p3', '3', '4'), msg('y-1', 'p4', '4', '3')] },
      ],
    })
    expect(out.map((t) => t.transactionId)).toEqual(['x-1', 'y-1'])
    expect(out.map((t) => t.teamIds)).toEqual([['1', '2'], ['3', '4']])
  })

  it('keeps each leg of a trade between three teams', () => {
    const trade = parse(feed({ messages: [msg('m1', 'p1', '1', '2'), msg('m2', 'p2', '2', '3'), msg('m3', 'p3', '3', '1')] }))[0]!
    expect(trade.teamIds).toEqual(['1', '2', '3'])
    expect(trade.adds).toEqual({ p1: '2', p2: '3', p3: '1' })
    expect(trade.drops).toEqual({ p1: '1', p2: '2', p3: '3' })
  })

  it('leaves a one-player trade exactly as it was imported before', () => {
    const out = parse(feed({ messages: [msg('solo', 'p1', '1', '2')] }))
    expect(out).toEqual([
      expect.objectContaining({ transactionId: 'solo', type: 'trade', adds: { p1: '2' }, drops: { p1: '1' }, playerId: 'p1', tradePartnerTeamId: '2', messageTypeId: 244 }),
    ])
    expect(out[0]!.pieces).toBeUndefined()
    expect(supersededEspnTradePieceIds(out[0]!)).toEqual([])
  })

  it('leaves adds, drops and waivers one per message, and puts the trade where its first message stood', () => {
    const out = parse(
      feed({
        messages: [
          { id: 'd1', messageTypeId: 239, targetId: 'p9', for: '1' }, // a drop to make room
          ...threeForTwo,
          { id: 'a1', messageTypeId: 178, targetId: 'p8', to: '2' },
        ],
      }),
    )
    expect(out.map((t) => [t.transactionId, t.type])).toEqual([['d1', 'drop'], ['m-a', 'trade'], ['a1', 'free_agent']])
  })

  it('says which one-player rows a whole trade replaces, never its own id', () => {
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    expect(supersededEspnTradePieceIds(trade).sort()).toEqual(['m-b', 'm-c'])
    expect(supersededEspnTradePieceIds(mergeEspnTradeMessages(trade.pieces!))).not.toContain(trade.transactionId)
  })
})

describe('the per-player fact rows', () => {
  const league = { league: { sport: 'NFL', season: 2026 } }

  it('keep the ids they had when each message was its own transaction', () => {
    const whole = parse(feed({ messages: threeForTwo }))
    const before = whole[0]!.pieces! // each message as it used to be imported
    const idsOf = (transactions: EspnImportTransaction[]) => espnTransactionFactRows('af-league', { ...league, transactions }).map(deterministicTransactionFactId).sort()
    expect(idsOf(whole)).toEqual(idsOf(before))
    expect(idsOf(whole)).toHaveLength(6) // three players, one row for each team they touched
  })

  it('say which trade they belong to', () => {
    const rows = espnTransactionFactRows('af-league', { ...league, transactions: parse(feed({ messages: threeForTwo })) })
    expect(new Set(rows.map((r) => (r.payload as { espnTradeId?: string }).espnTradeId))).toEqual(new Set(['m-a']))
    expect(new Set(rows.map((r) => r.upstreamTransactionId))).toEqual(new Set(['m-a', 'm-b', 'm-c']))
    // A one-player trade is untouched: no trade id is added to it.
    const solo = espnTransactionFactRows('af-league', { ...league, transactions: parse(feed({ messages: [msg('solo', 'p1', '1', '2')] })) })
    expect(solo.every((r) => !('espnTradeId' in (r.payload as object)))).toBe(true)
  })
})

describe('saving the whole trade over its one-player rows', () => {
  const normalizedTrade = (espn: EspnImportTransaction, over: Partial<NormalizedTransaction> = {}): NormalizedTransaction => ({
    source_transaction_id: espn.transactionId,
    espn_transaction: espn,
    type: 'trade',
    status: 'processed',
    created_at: new Date(DATE).toISOString(),
    adds: espn.adds,
    drops: espn.drops,
    roster_ids: espn.teamIds,
    ...over,
  })
  const result = (transactions: NormalizedTransaction[], teams: Array<[string, string]>): NormalizedImportResult =>
    ({
      source: { source_provider: 'espn' },
      league: { sport: 'NFL' },
      transactions,
      rosters: teams.map(([team, owner]) => ({ source_team_id: team, source_manager_id: owner })),
    }) as unknown as NormalizedImportResult

  type DeleteWhere = { platform: string; history: { sleeperLeagueId: string }; OR: Array<{ transactionId: { in: string[] }; historyId: { in: string[] } }> }
  const deleteWhere = (fn: { mock: { calls: unknown[][] } }) => (fn.mock.calls[0]![0] as { where: DeleteWhere }).where
  /** A table stand-in: `saved` is the whole-trade rows that a read finds. */
  const table = (saved: Array<{ historyId: string; transactionId: string }>, removed = 9) => ({
    leagueTrade: { findMany: vi.fn(async (_args: unknown) => saved), deleteMany: vi.fn(async (_args: unknown) => ({ count: removed })) },
  })

  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.leagueTrade.deleteMany.mockResolvedValue({ count: 4 })
    // Both managers hold the whole trade after the write.
    prismaMock.leagueTrade.findMany.mockResolvedValue([{ historyId: 'hist-a', transactionId: 'm-a' }, { historyId: 'hist-b', transactionId: 'm-a' }])
  })

  it('writes one trade with both sides, reads it back, then removes the other one-player rows from those managers', async () => {
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    const out = await persistLiveTrades({ platformLeagueId: '1842856290', season: 2026, normalized: result([normalizedTrade(trade)], [['1', 'owner-a'], ['2', 'owner-b']]) })

    const facts = persistTradesForSeasonMock.mock.calls[0]![2] as Array<{ transactionId: string; rosterIds: string[]; adds: Record<string, string>; drops: Record<string, string> }>
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({ transactionId: 'm-a', rosterIds: ['1', '2'], adds: trade.adds, drops: trade.drops })

    // The read asks for the WHOLE trade's rows, in this league only.
    expect(prismaMock.leagueTrade.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { platform: 'espn', history: { sleeperLeagueId: '1842856290' }, transactionId: { in: ['m-a'] } } }),
    )
    expect(prismaMock.leagueTrade.deleteMany).toHaveBeenCalledTimes(1)
    const where = deleteWhere(prismaMock.leagueTrade.deleteMany)
    expect(where.platform).toBe('espn')
    expect(where.history).toEqual({ sleeperLeagueId: '1842856290' })
    expect(where.OR).toHaveLength(1)
    expect([...where.OR[0]!.transactionId.in].sort()).toEqual(['m-b', 'm-c'])
    expect([...where.OR[0]!.historyId.in].sort()).toEqual(['hist-a', 'hist-b'])
    expect(out.piecesReplaced).toBe(4)
    // Write, then read back, then remove.
    const order = [persistTradesForSeasonMock, prismaMock.leagueTrade.findMany, prismaMock.leagueTrade.deleteMany].map((f) => f.mock.invocationCallOrder[0]!)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('a manager who does not hold the whole trade keeps every one-player row they have', async () => {
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    // Only manager A's side was written: B has no whole trade, so B's pieces are the only record B has.
    const db = table([{ historyId: 'hist-a', transactionId: 'm-a' }])
    await removeSupersededEspnTradeRows('L', [normalizedTrade(trade)], db)
    expect(deleteWhere(db.leagueTrade.deleteMany).OR).toEqual([{ transactionId: { in: ['m-c', 'm-b'] }, historyId: { in: ['hist-a'] } }])
  })

  it('two trades in one sync are each removed only from their own managers', async () => {
    const one = parse(feed({ messages: threeForTwo }))[0]!
    const two = parse(feed({ messages: [msg('z-2', 'p8', '3', '4'), msg('z-1', 'p9', '4', '3')] }))[0]!
    const db = table([{ historyId: 'hist-a', transactionId: 'm-a' }, { historyId: 'hist-c', transactionId: 'z-1' }, { historyId: 'hist-d', transactionId: 'z-1' }])
    await removeSupersededEspnTradeRows('L', [normalizedTrade(one), normalizedTrade(two)], db)
    expect(deleteWhere(db.leagueTrade.deleteMany).OR).toEqual([
      { transactionId: { in: ['m-c', 'm-b'] }, historyId: { in: ['hist-a'] } },
      { transactionId: { in: ['z-2'] }, historyId: { in: ['hist-c', 'hist-d'] } },
    ])
  })

  it('removes nothing when the write fails', async () => {
    persistTradesForSeasonMock.mockRejectedValueOnce(new Error('db down'))
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    await expect(persistLiveTrades({ platformLeagueId: 'L', season: 2026, normalized: result([normalizedTrade(trade)], [['1', 'owner-a']]) })).rejects.toThrow('db down')
    expect(prismaMock.leagueTrade.findMany).not.toHaveBeenCalled()
    expect(prismaMock.leagueTrade.deleteMany).not.toHaveBeenCalled()
  })

  it('removes nothing when the whole trade is not in the table, for a one-player trade, or for another platform', async () => {
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    // The whole trade was not saved for anyone (no known owner on either team): its pieces stay.
    const unsaved = table([])
    expect(await removeSupersededEspnTradeRows('L', [normalizedTrade(trade)], unsaved)).toBe(0)
    expect(unsaved.leagueTrade.findMany).toHaveBeenCalledTimes(1)
    expect(unsaved.leagueTrade.deleteMany).not.toHaveBeenCalled()

    // One message: there is nothing to replace, so the table is not even read.
    const saved = table([{ historyId: 'hist-a', transactionId: 'solo' }])
    const solo = parse(feed({ messages: [msg('solo', 'p1', '1', '2')] }))[0]!
    expect(await removeSupersededEspnTradeRows('L', [normalizedTrade(solo)], saved)).toBe(0)
    // A Sleeper trade carries no ESPN messages.
    expect(await removeSupersededEspnTradeRows('L', [normalizedTrade(trade, { espn_transaction: undefined })], saved)).toBe(0)
    expect(saved.leagueTrade.findMany).not.toHaveBeenCalled()
    expect(saved.leagueTrade.deleteMany).not.toHaveBeenCalled()

    await persistLiveTrades({
      platformLeagueId: 'L',
      season: 2026,
      normalized: { ...result([normalizedTrade(trade, { status: 'complete' })], [['1', 'owner-a']]), source: { source_provider: 'sleeper' } } as unknown as NormalizedImportResult,
    })
    expect(prismaMock.leagueTrade.deleteMany).not.toHaveBeenCalled()
  })

  it('a failed read-back or removal does not fail the sync', async () => {
    const trade = parse(feed({ messages: threeForTwo }))[0]!
    const sync = () => persistLiveTrades({ platformLeagueId: 'L', season: 2026, normalized: result([normalizedTrade(trade)], [['1', 'owner-a']]) })
    prismaMock.leagueTrade.deleteMany.mockRejectedValueOnce(new Error('timeout'))
    expect(await sync()).toMatchObject({ rowsWritten: 2 })
    prismaMock.leagueTrade.findMany.mockRejectedValueOnce(new Error('timeout'))
    const out = await sync()
    expect(out.rowsWritten).toBe(2)
    expect(out.piecesReplaced).toBeUndefined()
  })
})

describe('league activity', () => {
  const LEAGUE = '1842856290'
  const owners = new Map<string, string | null>([['1', 'swid-a'], ['2', 'swid-b']])
  const index = buildManagerIdentityIndex([buildPlatformManagerMapping('espn', 'swid-a', 'af-a'), buildPlatformManagerMapping('espn', 'swid-b', null)])
  const key = (id: string) => deriveActivityNaturalKey('espn', LEAGUE, 'trade', id)
  const ingest = (transactions: EspnImportTransaction[], store: InMemoryImportedActivityStore) =>
    ingestPlatformImportedActivity({ provider: 'espn', providerLeagueId: LEAGUE, afLeagueId: 'af-league', teamOwnerMap: owners, transactions }, index, store)

  it('counts a whole trade once, for both managers', () => {
    const { raws } = emitEspnTransactionActivity(parse(feed({ messages: threeForTwo })), { leagueId: LEAGUE, teamOwnerMap: owners })
    expect(raws).toHaveLength(1)
    expect(raws[0]).toMatchObject({ activityType: 'trade', providerEventId: 'm-a', managerSourceIds: ['swid-a', 'swid-b'] })
  })

  it('replaces the three one-player trades already stored with the one trade', async () => {
    const store = new InMemoryImportedActivityStore()
    const whole = parse(feed({ messages: threeForTwo }))
    // What production holds today: one stored "trade" per message.
    await ingest(whole[0]!.pieces!, store)
    expect(await store.count()).toBe(3)

    const run = await ingest(whole, store)
    expect(run.supersededRemoved).toBe(2)
    expect(await store.count()).toBe(1)
    expect((await store.getByNaturalKey(key('m-a')))?.managerKeys).toEqual(['af-a', 'espn:swid-b'])
    expect(await store.getByNaturalKey(key('m-b'))).toBeNull()

    // A second sync finds nothing left to remove and stores nothing new.
    const again = await ingest(whole, store)
    expect(again.supersededRemoved).toBeUndefined()
    expect(await store.count()).toBe(1)
  })

  it('keeps the old rows when the whole trade could not be stored', async () => {
    const store = new InMemoryImportedActivityStore()
    const whole = parse(feed({ messages: threeForTwo }))
    await ingest(whole[0]!.pieces!, store)
    // No date on the topic: the trade is skipped, so its old rows are the only record of it.
    const undated = whole.map((t) => ({ ...t, createdAt: null }))
    const run = await ingest(undated, store)
    expect(run.supersededRemoved).toBeUndefined()
    expect(await store.count()).toBe(3)
  })

  it('keeps the old rows when the store refuses the whole trade, or cannot be read back', async () => {
    const whole = parse(feed({ messages: threeForTwo }))
    // A store that holds the three old rows and will not take the whole trade (its row is already there
    // as a one-player trade, so refuse the update): the batch contains it, the store does not hold it as written.
    class Refusing extends InMemoryImportedActivityStore {
      refuse = false
      async upsertByNaturalKey(record: Parameters<InMemoryImportedActivityStore['upsertByNaturalKey']>[0]) {
        return this.refuse ? ({ status: 'skipped', reason: 'refused' } as const) : super.upsertByNaturalKey(record)
      }
      async getByNaturalKey(key: string) {
        return this.refuse ? null : super.getByNaturalKey(key)
      }
    }
    const store = new Refusing()
    await ingest(whole[0]!.pieces!, store)
    store.refuse = true
    const run = await ingest(whole, store)
    expect(run.writer.skipped).toBe(1)
    expect(run.supersededRemoved).toBeUndefined()
    expect(await store.count()).toBe(3)

    // A read that throws is treated the same way: nothing is removed, and the sync does not fail.
    class Unreadable extends InMemoryImportedActivityStore {
      broken = false
      async getByNaturalKey(key: string) {
        if (this.broken) throw new Error('timeout')
        return super.getByNaturalKey(key)
      }
    }
    const unreadable = new Unreadable()
    await ingest(whole[0]!.pieces!, unreadable)
    unreadable.broken = true
    const second = await ingest(whole, unreadable)
    expect(second.supersededRemoved).toBeUndefined()
    unreadable.broken = false
    expect(await unreadable.count()).toBe(3)
  })

  it('never removes another league’s rows or another kind of activity', async () => {
    const store = new InMemoryImportedActivityStore()
    const whole = parse(feed({ messages: threeForTwo }))
    const other = (league: string) => ingestPlatformImportedActivity({ provider: 'espn', providerLeagueId: league, teamOwnerMap: owners, transactions: whole[0]!.pieces! }, index, store)
    await other('another-league')
    await ingest([{ ...whole[0]!.pieces![1]!, type: 'waiver', transactionId: 'm-b' }], store) // same id, a waiver
    await ingest(whole, store)
    expect(await store.getByNaturalKey(deriveActivityNaturalKey('espn', 'another-league', 'trade', 'm-b'))).not.toBeNull()
    expect(await store.getByNaturalKey(deriveActivityNaturalKey('espn', LEAGUE, 'waiver', 'm-b'))).not.toBeNull()
  })
})
