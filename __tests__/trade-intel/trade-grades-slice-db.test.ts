// @vitest-environment node
/**
 * The home page's two reads of the graded-trade ledger, cut down in the database (`lib/trade-intel/tradeGradesSlice.ts`).
 * Against a real PostgreSQL, because the cut is SQL and a mocked one proves nothing about it. The question asked
 * throughout: is it the same as reading every ledger whole and filtering afterwards, which is what the page did?
 *
 * Runs only when RUN_SEASON_RECORDS_DB=1 and DATABASE_URL names the disposable local `seasonrecords` database
 * (.github/workflows/season-roster-records-db.yml). It removes the ledger rows it finds there.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const enabled = process.env.RUN_SEASON_RECORDS_DB === '1'
if (enabled) {
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/seasonrecords') {
    throw new Error('The trade grades slice test needs the disposable local seasonrecords database')
  }
}

vi.mock('server-only', () => ({}))

import { prisma } from '@/lib/prisma'
import { readTradeGradesSlice, type TradeGradesSliceRow } from '@/lib/trade-intel/tradeGradesSlice'

const PREFIX = 'trade-grades:v2:'
const CUTOFF = new Date('2026-12-12T00:35:00.000Z')
const iso = (msFromCutoff: number) => new Date(CUTOFF.getTime() + msFromCutoff).toISOString()

type Trade = { id: string; createdIso?: unknown; sides?: unknown }
const trade = (id: string, createdIso: unknown, owners: unknown[]): Trade => ({
  id,
  createdIso,
  sides: owners.map((ownerId, i) => ({
    rosterId: i + 1, ownerId, managerName: `Zoë "Z" ${i} — ñ`,
    playersIn: [{ name: "D'Andre", creditedBySeason: { '2026': 12.35 } }],
  })),
})

async function ledger(id: string, data: unknown) {
  await prisma.sportsDataCache.create({ data: { cacheKey: `${PREFIX}${id}`, data: data as never, expiresAt: new Date(0) } })
}

/** What the page did before: every ledger whole, then a filter. */
async function wholeThenFilter(ids: string[], keep: (t: Trade) => boolean): Promise<Record<string, unknown>> {
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { in: ids.map((id) => `${PREFIX}${id}`) } },
    select: { cacheKey: true, data: true },
  })
  const out: Record<string, unknown> = {}
  for (const row of rows) {
    const data = row.data as { version?: unknown; sport?: unknown; trades?: unknown }
    const trades = (Array.isArray(data.trades) ? (data.trades as Trade[]) : []).filter(keep)
    if (trades.length) out[row.cacheKey] = { version: data.version ?? null, sport: data.sport ?? null, trades }
  }
  return out
}

const byKey = (rows: TradeGradesSliceRow[]) => Object.fromEntries(rows.map((r) => [r.cacheKey, r.data]))
const inWindow = (t: Trade) => {
  const at = new Date(t.createdIso as string).getTime()
  return Number.isFinite(at) && at >= CUTOFF.getTime()
}
const mine = (me: string) => (t: Trade) =>
  Array.isArray(t.sides) && t.sides.some((s) => (s as { ownerId?: unknown } | null)?.ownerId === me)

describe.runIf(enabled)('the graded-trade ledger, cut down in the database', () => {
  const clear = () => prisma.sportsDataCache.deleteMany({ where: { cacheKey: { startsWith: PREFIX } } })
  beforeEach(async () => { await clear() })
  afterAll(async () => { await clear(); await prisma.$disconnect() })

  it('keeps a trade at the exact cutoff, drops the one a millisecond older, and keeps their stored order', async () => {
    await ledger('a', { version: 2, trades: [trade('new', iso(5_000), ['me']), trade('edge', iso(0), ['x']), trade('old', iso(-1), ['me'])] })
    const rows = await readTradeGradesSlice(['a'], { since: CUTOFF })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.cacheKey).toBe(`${PREFIX}a`)
    expect(rows[0]!.data.version).toBe(2)
    expect(rows[0]!.data.trades.map((t) => t.id)).toEqual(['new', 'edge'])
  })

  it('says which sport a ledger is for, and says nothing for one saved before it knew', async () => {
    await ledger('hoops', { version: 2, sport: 'nba', trades: [trade('1', iso(1), ['me'])] })
    await ledger('older', { version: 2, trades: [trade('2', iso(1), ['me'])] })
    for (const filter of [{ since: CUTOFF }, { ownerId: 'me' }]) {
      const rows = await readTradeGradesSlice(['hoops', 'older'], filter)
      expect(rows.map((r) => r.data.sport)).toEqual(['nba', null])
    }
  })

  it('finds you on any side of a trade, by your exact id', async () => {
    await ledger('a', {
      version: 2,
      trades: [
        trade('first', iso(-9e9), ['me', 'x']), trade('second', iso(-9e9), ['x', 'me']), trade('third', iso(-9e9), ['x', 'y', 'me']),
        trade('longer id', iso(0), ['me2', 'x']), trade('nobody', iso(0), [null, 'x']), trade('someone else', iso(0), ['x', 'y']),
      ],
    })
    const rows = await readTradeGradesSlice(['a'], { ownerId: 'me' })
    expect(rows[0]!.data.trades.map((t) => t.id)).toEqual(['first', 'second', 'third'])
  })

  it('reads only the leagues asked for, once each, and nothing when none are', async () => {
    await ledger('a', { version: 2, trades: [trade('1', iso(1), ['me'])] })
    await ledger('b', { version: 2, trades: [trade('2', iso(1), ['me'])] })
    const rows = await readTradeGradesSlice(['a', 'a', '', 'missing'], { since: CUTOFF })
    expect(rows.map((r) => r.cacheKey)).toEqual([`${PREFIX}a`])
    expect(await readTradeGradesSlice([], { since: CUTOFF })).toEqual([])
  })

  it('returns the leagues in one fixed order, however they were saved or asked for', async () => {
    for (const id of ['c', 'a', 'd', 'b']) await ledger(id, { version: 2, trades: [trade(id, iso(1), ['me'])] })
    for (const ids of [['d', 'b', 'c', 'a'], ['a', 'c', 'b', 'd']]) {
      const rows = await readTradeGradesSlice(ids, { ownerId: 'me' })
      expect(rows.map((r) => r.cacheKey)).toEqual(['a', 'b', 'c', 'd'].map((id) => `${PREFIX}${id}`))
    }
  })

  it('🛑 is the same as reading everything and filtering, over ordinary and odd ledgers', async () => {
    let seed = 11
    const rnd = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
    }
    const people = ['me', 'me2', 'x', 'y', 'z', null]
    const ids: string[] = []
    for (let i = 0; i < 40; i++) {
      ids.push(`r${i}`)
      await ledger(`r${i}`, {
        version: 2, fetchedAt: iso(0), missing: [],
        trades: Array.from({ length: rnd(60) }, (_, n) =>
          trade(`r${i}:${n}`, iso((rnd(41) - 30) * 43_200_000 + (rnd(3) - 1)), Array.from({ length: 2 + rnd(2) }, () => people[rnd(people.length)]))),
      })
    }
    const odd: Array<[string, unknown]> = [
      ['v1', { version: 1, trades: [trade('v1', iso(1), ['me'])] }],
      ['no-version', { trades: [trade('nv', iso(1), ['me'])] }],
      ['with-sport', { version: 2, sport: 'nba', trades: [trade('ws', iso(1), ['me'])] }],
      ['no-trades', { version: 2 }],
      ['null-trades', { version: 2, trades: null }],
      ['object-trades', { version: 2, trades: { 0: 'x' } }],
      ['list', [1, 2]],
      ['text', 'nothing'],
      ['odd-trades', {
        version: 2,
        trades: [
          trade('no date', undefined, ['me']), trade('null date', null, ['me']), { id: 'no sides', createdIso: iso(1) },
          { id: 'null sides', createdIso: iso(1), sides: null }, trade('fine', iso(2), ['me']),
        ],
      }],
    ]
    for (const [id, data] of odd) { ids.push(id); await ledger(id, data) }

    const recent = await wholeThenFilter(ids, inWindow)
    expect(byKey(await readTradeGradesSlice(ids, { since: CUTOFF }))).toEqual(recent)
    const yours = await wholeThenFilter(ids, mine('me'))
    expect(byKey(await readTradeGradesSlice(ids, { ownerId: 'me' }))).toEqual(yours)
    // Worth something only if each filter both kept and dropped plenty.
    expect(Object.keys(recent).length).toBeGreaterThan(20)
    expect(JSON.stringify(yours)).not.toBe(JSON.stringify(recent))
  }, 60_000)
})
