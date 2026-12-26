import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * What `runRivalryEngine` stores. It used to look up every pair's record and every event one at a time: about a
 * dozen queries a pair, which the scheduled refresh could not afford across 1,150 waiting leagues (2026-12-25).
 * It now reads what is stored once per league. Pinned: the rows written are the same, nothing is duplicated on a
 * second run, and the number of reads does not grow with the league.
 *
 * The fake database also answers the one-at-a-time lookups, so every test here but the last passes on the old
 * writer too. That is what shows the two store the same rows.
 */

type Rec = { id: string; leagueId: string; managerAId: string; managerBId: string; rivalryScore: number }
type Ev = { rivalryId: string; eventType: string; season: number | null; description: string | null }
const db = vi.hoisted(() => ({ records: [] as Rec[], events: [] as Ev[], reads: 0, summaries: [] as unknown[] }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    rivalryRecord: {
      findMany: async ({ where }: { where: { leagueId: string } }) => (db.reads++, db.records.filter((r) => r.leagueId === where.leagueId)),
      findUnique: async ({ where }: { where: { leagueId_managerAId_managerBId: Omit<Rec, 'id' | 'rivalryScore'> } }) => {
        db.reads++
        const k = where.leagueId_managerAId_managerBId
        return db.records.find((r) => r.leagueId === k.leagueId && r.managerAId === k.managerAId && r.managerBId === k.managerBId) ?? null
      },
      create: async ({ data }: { data: Omit<Rec, 'id'> }) => {
        const row = { id: `r${db.records.length}`, ...data }
        db.records.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Rec> }) => Object.assign(db.records.find((r) => r.id === where.id)!, data),
    },
    rivalryEvent: {
      findMany: async ({ where }: { where: { rivalry: { leagueId: string }; season: number } }) => {
        db.reads++
        const ids = db.records.filter((r) => r.leagueId === where.rivalry.leagueId).map((r) => r.id)
        return db.events.filter((e) => ids.includes(e.rivalryId) && e.season === where.season)
      },
      findFirst: async ({ where }: { where: Ev }) => {
        db.reads++
        return db.events.find((e) => e.rivalryId === where.rivalryId && e.eventType === where.eventType && e.season === where.season && e.description === where.description) ?? null
      },
      create: async ({ data }: { data: Ev }) => (db.events.push(data), data),
      createMany: async ({ data }: { data: Ev[] }) => (db.events.push(...data), { count: data.length }),
    },
  },
}))
vi.mock('@/lib/rivalry-engine/HeadToHeadAggregator', () => ({ aggregateHeadToHeadForLeague: async () => db.summaries }))

import { runRivalryEngine } from '@/lib/rivalry-engine/RivalryEngine'

const pair = (a: string, b: string, over = {}) => ({
  managerAId: a, managerBId: b, totalMatchups: 6, winsA: 5, winsB: 1, closeGameCount: 2, upsetWins: 1, matchups: [], ...over,
})
const run = () => runRivalryEngine({ leagueId: 'lg', sport: 'NFL', seasons: [2025], tradeCountByPair: new Map([['1|2', 3]]) })

beforeEach(() => Object.assign(db, { records: [], events: [], reads: 0, summaries: [pair('1', '2')] }))

describe('runRivalryEngine writes', () => {
  it('stores a new pair and its events', async () => {
    expect(await run()).toMatchObject({ processed: 1, created: 1, updated: 0, rivalryIds: ['r0'] })
    expect(db.events.map((e) => `${e.eventType}: ${e.description}`)).toEqual([
      'h2h_matchup: 6 total head-to-head matchups',
      'close_game: 2 close contests',
      'upset_win: 1 upset wins',
      'trade: 3 trade interactions',
      'streak: 1 holds an H2H win advantage (5-1)',
    ])
    expect(db.events.every((e) => e.rivalryId === 'r0' && e.season === 2025)).toBe(true)
  })

  it('writes nothing twice, and adds only what changed', async () => {
    await run()
    const before = db.events.length
    expect(await run()).toMatchObject({ created: 0, updated: 1, rivalryIds: ['r0'] })
    expect(db.records).toHaveLength(1)
    expect(db.events).toHaveLength(before)

    db.summaries = [pair('1', '2', { closeGameCount: 3 })]
    await run()
    expect(db.events.slice(before).map((e) => e.description)).toEqual(['3 close contests'])
  })

  it('leaves another league with the same managers alone', async () => {
    db.records.push({ id: 'other', leagueId: 'elsewhere', managerAId: '1', managerBId: '2', rivalryScore: 1 })
    expect(await run()).toMatchObject({ created: 1, updated: 0 })
    expect(db.records.find((r) => r.id === 'other')!.rivalryScore).toBe(1)
  })

  it('reads the same number of times for a large league as for a small one', async () => {
    db.summaries = Array.from({ length: 300 }, (_, i) => pair(`a${i}`, `b${i}`))
    await run()
    db.reads = 0
    await run()
    expect(db.reads).toBe(2)
    expect(db.records).toHaveLength(300)
  })
})
