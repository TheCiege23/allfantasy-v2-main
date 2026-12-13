import { describe, expect, it, vi } from 'vitest'

import { bookKey, faabBudgetFromSettings, faabForTradeRow, gatherFormatObservations, resolveLeague, seasonLeagueRow, stampTradeFormats, TRADE_GATHER_PAGE } from '@/lib/trade-market/formatMarkets'
import { attributeTrade } from '@/lib/trade-market/completedTradeObservations'

/**
 * 🛑 The point of the format split: a superflex trade is measured on the SUPERFLEX chart and lands in the
 * superflex book; a 1QB trade on the 1QB chart; a trade whose league cannot be identified is left out.
 */
function fakePrisma() {
  const trades = [
    // Superflex dynasty league: QB 1 for RB 2.
    { transactionId: 'sf-1', historyId: 'h-sf', season: 2026, tradeDate: null, playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
    { transactionId: 'sf-1', historyId: 'h-sf-other-side', season: 2026, tradeDate: null, playersGiven: ['2'], playersReceived: ['1'], picksGiven: [], picksReceived: [] },
    // 1QB dynasty league (found only through league_seasons): the same two players.
    { transactionId: 'one-1', historyId: 'h-1qb', season: 2025, tradeDate: null, playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
    // Unknown league.
    { transactionId: 'x-1', historyId: 'h-unknown', season: 2026, tradeDate: null, playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
    // 2024 season of the league that is 1QB TODAY — but that season started four QBs.
    { transactionId: 'old-4qb', historyId: 'h-2024', season: 2024, tradeDate: null, playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] },
  ]
  const histories = [
    { id: 'h-sf', sleeperLeagueId: 'P-SF' },
    { id: 'h-sf-other-side', sleeperLeagueId: 'P-SF' },
    { id: 'h-1qb', sleeperLeagueId: 'P-OLD-1QB' },
    { id: 'h-unknown', sleeperLeagueId: 'P-GONE' },
    { id: 'h-2024', sleeperLeagueId: 'P-2024' },
  ]
  const leagues = [
    { id: 'L-SF', platformLeagueId: 'P-SF', leagueType: 'dynasty', settings: { roster_positions: ['QB', 'SUPER_FLEX', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX'] } },
    { id: 'L-1QB', platformLeagueId: 'P-NOW-1QB', leagueType: 'dynasty', settings: { roster_positions: ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX'] } },
  ]
  const snapshots = [
    { sleeperId: '1', value: 2000, format: 'DYNASTY', qbFormat: 'ONE_QB' },
    { sleeperId: '2', value: 3000, format: 'DYNASTY', qbFormat: 'ONE_QB' },
    { sleeperId: '1', value: 6000, format: 'DYNASTY', qbFormat: 'SUPERFLEX' },
    { sleeperId: '2', value: 2800, format: 'DYNASTY', qbFormat: 'SUPERFLEX' },
  ]
  type W = { where: Record<string, { in?: string[] }> }
  const inList = (w: W, key: string) => w.where[key]?.in ?? []
  return {
    leagueTrade: { findMany: async () => trades },
    leagueTradeHistory: { findMany: async (a: W) => histories.filter((h) => inList(a, 'id').includes(h.id)) },
    league: {
      findMany: async (a: W) =>
        a.where.platformLeagueId ? leagues.filter((l) => inList(a, 'platformLeagueId').includes(l.platformLeagueId)) : leagues.filter((l) => inList(a, 'id').includes(l.id)),
    },
    leagueSeason: { findMany: async (a: W) => (inList(a, 'platformLeagueId').includes('P-OLD-1QB') ? [{ platformLeagueId: 'P-OLD-1QB', leagueId: 'L-1QB' }] : []) },
    leagueDynastySeason: {
      findMany: async (a: W) =>
        inList(a, 'platformLeagueId').includes('P-2024')
          ? [{ platformLeagueId: 'P-2024', leagueId: 'L-1QB', metadata: { rosterPositions: ['QB', 'QB', 'QB', 'QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'BN'], rawSettings: { type: 2, max_keepers: 0 } } }]
          : [],
    },
    /*
     * The bounded latest-snapshot read (`loadLatestPlayerValueSnapshots`) and the FAAB read both go through
     * `$queryRaw`; answer the snapshot query per book from its bound values, and nothing else by default.
     */
    $queryRaw: async (q: { sql: string; values: unknown[] }) => {
      if (!q.sql.includes('PlayerValueSnapshot')) return []
      const [ids, , format, qbFormat] = q.values as [string[], string, string, string]
      return snapshots.filter((s) => ids.includes(s.sleeperId) && s.format === format && s.qbFormat === qbFormat)
    },
    sportsPlayer: {
      findMany: async () => [
        { sleeperId: '1', name: 'A Quarterback', position: 'QB', source: 'sleeper', fetchedAt: new Date() },
        { sleeperId: '2', name: 'A Running Back', position: 'RB', source: 'sleeper', fetchedAt: new Date() },
      ],
    },
  }
}

describe('gatherFormatObservations', () => {
  it('measures each trade on its own league’s chart, counts the trade once, and leaves an unknown league out', async () => {
    const g = await gatherFormatObservations(fakePrisma() as never, { sinceSeason: 2024 })
    expect(g.tradesConsidered).toBe(4)
    expect(g.tradesUsed).toBe(3)
    expect(g.skipped).toMatchObject({ unknown_league_format: 1 })

    const sf = g.byBook.get(bookKey({ format: 'DYNASTY', qbFormat: 'SUPERFLEX' }))!
    const one = g.byBook.get(bookKey({ format: 'DYNASTY', qbFormat: 'ONE_QB' }))!
    // Superflex chart: QB 6000 for RB 2800 — the QB's base is his SUPERFLEX value.
    expect(sf.byPlayer.get('1')).toMatchObject({ baseValue: 6000 })
    expect(sf.byPlayer.get('1')!.observations[0]!.observedValue).toBe(2800)
    // 1QB chart: the same QB is 2000 there, and that trade never reached the superflex book.
    expect(one.byPlayer.get('1')).toMatchObject({ baseValue: 2000 })
    // The 2024 trade is read on ITS season's four-QB lineup — superflex chart — not on today's 1QB one.
    expect(sf.byPlayer.get('1')!.observations.map((o) => o.transactionId).sort()).toEqual(['old-4qb', 'sf-1'])
    expect(one.byPlayer.get('1')!.observations.map((o) => o.transactionId)).toEqual(['one-1'])

    const lineupBooks = g.lineupObservations.map((o) => `${o.book.qbFormat}:${o.position}:${o.lineup.qbClass}`).sort()
    expect(lineupBooks).toEqual([
      'ONE_QB:QB:ONE_QB', 'ONE_QB:RB:ONE_QB',
      'SUPERFLEX:QB:QB_HEAVY', 'SUPERFLEX:QB:SUPERFLEX', 'SUPERFLEX:RB:QB_HEAVY', 'SUPERFLEX:RB:SUPERFLEX',
    ])
  })
})

describe('seasonLeagueRow — a past season on its own settings', () => {
  const current = { id: 'L', platformLeagueId: 'P-NOW', leagueType: 'redraft', settings: { roster_positions: ['QB', 'RB'], max_keepers: 3, scoring_settings: { rec: 1 } } }
  it('takes that season’s lineup and Sleeper type, keeps everything else from the league', () => {
    const row = seasonLeagueRow(current, 'P-2024', { rosterPositions: ['QB', 'SUPER_FLEX', 'RB'], rawSettings: { type: 2, max_keepers: 0 } })!
    expect(row).toMatchObject({ id: 'L', platformLeagueId: 'P-2024', leagueType: 'dynasty' })
    expect(row.settings).toMatchObject({ roster_positions: ['QB', 'SUPER_FLEX', 'RB'], max_keepers: 0, isDynasty: true, scoring_settings: { rec: 1 } })
  })
  it('reads the `{ position, count }` shape other importers store', () => {
    const row = seasonLeagueRow(current, 'P', { rosterPositions: [{ position: 'QB', count: 2 }, { position: 'TE', count: 2 }] })!
    expect((row.settings as Record<string, unknown>).roster_positions).toEqual(['QB:2', 'TE:2'])
    expect(row.leagueType).toBe('redraft')
  })
  it('is null without a lineup, so the resolver falls through to the next source', () => {
    expect(seasonLeagueRow(current, 'P', { rawSettings: { type: 2 } })).toBeNull()
    expect(seasonLeagueRow(current, 'P', null)).toBeNull()
  })
})

describe('FAAB in the trade market', () => {
  const sides = [
    { faabIn: 35, faabOut: 0, playersInIds: [], playersOutIds: ['7'] },
    { faabIn: 0, faabOut: 35, playersInIds: ['7'], playersOutIds: [] },
  ]

  it('finds this row’s own side by its players and reads its FAAB each way', () => {
    expect(faabForTradeRow({ playersGiven: ['7'], playersReceived: [] }, sides)).toEqual({ given: 0, received: 35 })
    expect(faabForTradeRow({ playersGiven: [], playersReceived: ['7'] }, sides)).toEqual({ given: 35, received: 0 })
  })

  it('makes no claim when FAAB was not recorded or the side cannot be told apart', () => {
    expect(faabForTradeRow({ playersGiven: ['7'], playersReceived: [] }, undefined)).toBeNull()
    expect(faabForTradeRow({ playersGiven: ['9'], playersReceived: [] }, sides)).toBeNull()
    const twins = [{ faabIn: 5, faabOut: 0, playersInIds: [], playersOutIds: [] }, { faabIn: 0, faabOut: 5, playersInIds: [], playersOutIds: [] }]
    expect(faabForTradeRow({ playersGiven: [], playersReceived: [] }, twins)).toBeNull()
  })

  it('a "player for FAAB" trade, once a side worth nothing, now prices the player', () => {
    const t = { playersGiven: ['7'], playersReceived: [], picksGiven: [], picksReceived: [] }
    const chart = new Map([['7', 600]])
    expect(attributeTrade(t, chart)).toEqual({ kind: 'skip', reason: 'side_worth_nothing' })
    const priced = attributeTrade(t, chart, { extraReceived: 630 })
    expect(priced).toEqual({ kind: 'ok', records: [{ id: '7', own: 600, observedValue: 630 }] })
  })

  it('FAAB counts toward its side but is never attributed to a player', () => {
    const t = { playersGiven: ['1'], playersReceived: ['2'], picksGiven: [], picksReceived: [] }
    const r = attributeTrade(t, new Map([['1', 3000], ['2', 2000]]), { extraReceived: 1000 })
    expect(r).toMatchObject({ kind: 'ok' })
    // Player 2 is half of a 3000 side (2000 + 1000 FAAB), so he is credited with half of 3000, not all of it.
    expect((r as { records: Array<{ id: string; observedValue: number }> }).records.find((x) => x.id === '2')!.observedValue).toBe(2000)
  })

  it('reads the league’s budget under any importer’s name', () => {
    expect(faabBudgetFromSettings({ waiver_budget: 200 })).toBe(200)
    expect(faabBudgetFromSettings({ faabBudget: 1000 })).toBe(1000)
    expect(faabBudgetFromSettings({ waiver_budget: 0 })).toBeNull()
    expect(faabBudgetFromSettings(null)).toBeNull()
  })

  it('the gather prices recorded FAAB and counts what was not recorded', async () => {
    const base = fakePrisma()
    const prisma = {
      ...base,
      leagueTrade: { findMany: async () => [{ transactionId: 'faab-1', historyId: 'h-sf', season: 2026, tradeDate: null, playersGiven: ['2'], playersReceived: [], picksGiven: [], picksReceived: [] }, ...(await base.leagueTrade.findMany())] },
      $queryRaw: async (q: { sql: string; values: unknown[] }) =>
        q.sql.includes('dw_transaction_facts')
          ? [
              { tx: 'faab-1', payload: { faabIn: 50, faabOut: 0, playersInIds: [], playersOutIds: ['2'] } },
              { tx: 'faab-1', payload: { faabIn: 0, faabOut: 50, playersInIds: ['2'], playersOutIds: [] } },
            ]
          : base.$queryRaw(q),
    }
    const g = await gatherFormatObservations(prisma as never, { sinceSeason: 2024 })
    expect(g.skipped).toMatchObject({ faab_priced: 1 })
    expect(g.skipped.faab_not_recorded).toBeGreaterThan(0)
    const sf = g.byBook.get(bookKey({ format: 'DYNASTY', qbFormat: 'SUPERFLEX' }))!
    // $50 of a $100 budget is half of the full-budget value (1800) = 900 for the RB.
    expect(sf.byPlayer.get('2')!.observations.find((o) => o.transactionId === 'faab-1')!.observedValue).toBe(900)
  })
})

describe('stamping each trade’s league format for trade learning', () => {
  it('derives the format from the BOOK, so a keeper league on the redraft chart is written redraft', () => {
    expect(resolveLeague({ id: 'a', platformLeagueId: 'p', leagueType: 'dynasty', settings: { roster_positions: ['QB', 'SUPER_FLEX', 'RB'] } }, false)).toMatchObject({ tradeFormat: 'dynasty', book: { qbFormat: 'SUPERFLEX' } })
    expect(resolveLeague({ id: 'b', platformLeagueId: 'p', leagueType: 'redraft', settings: { roster_positions: ['QB', 'RB'] } }, false)).toMatchObject({ tradeFormat: 'redraft' })
    const keeperFew = resolveLeague({ id: 'c', platformLeagueId: 'p', leagueType: 'keeper', settings: { roster_positions: ['QB', 'RB', 'WR', 'TE', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN'], max_keepers: 1 } }, false)!
    expect(keeperFew.book.format).toBe('REDRAFT')
    expect(keeperFew.tradeFormat).toBe('redraft')
  })

  it('the gather records a stamp for every trade whose league resolved, and none for an unknown league', async () => {
    const g = await gatherFormatObservations(fakePrisma() as never, { sinceSeason: 2024 })
    expect(g.formatStamps.map((s) => `${s.transactionId}:${s.tradeFormat}:${s.isSuperFlex}`).sort()).toEqual([
      'old-4qb:dynasty:true',
      'one-1:dynasty:false',
      'sf-1:dynasty:true',
    ])
  })

  it('writes only EMPTY rows, grouped by format, never overwriting a set value', async () => {
    const updateMany = vi.fn(async () => ({ count: 2 }))
    const n = await stampTradeFormats({ leagueTrade: { updateMany } } as never, [
      { transactionId: 't1', tradeFormat: 'dynasty', isSuperFlex: true },
      { transactionId: 't2', tradeFormat: 'dynasty', isSuperFlex: true },
      { transactionId: 't3', tradeFormat: 'redraft', isSuperFlex: false },
    ])
    expect(updateMany).toHaveBeenCalledTimes(2)
    expect(updateMany.mock.calls[0]![0]).toEqual({ where: { transactionId: { in: ['t1', 't2'] }, leagueFormat: null }, data: { leagueFormat: 'dynasty', isSuperFlex: true } })
    expect(updateMany.mock.calls[1]![0]).toEqual({ where: { transactionId: { in: ['t3'] }, leagueFormat: null }, data: { leagueFormat: 'redraft', isSuperFlex: false } })
    expect(n).toBe(4)
  })
})

/**
 * 🛑 A SLEEPER ID IS ONLY AN NFL PLAYER INSIDE THE NFL. Sleeper numbers each sport's players separately,
 * so `SportsPlayer` holds NFL 1466 Travis Kelce (TE) AND NBA 1466 JaVale McGee (C), both `source='sleeper'`.
 * The label lookup read every sport, the fresher row won, and on 2026-11-26 the market published Kelce's
 * DYNASTY·SF row as "JaVale McGee C". The grade's quote then refused it on position (TE ≠ C) and a 2028
 * 2nd for Kelce emailed as "1 asset has no value on this league's chart". Shapes are the production rows.
 */
describe('gatherFormatObservations — player labels are NFL rows', () => {
  it('labels a Sleeper id from its NFL row, never a fresher NBA row with the same number', async () => {
    const rows = [
      { sport: 'NFL', sleeperId: '1', name: 'Travis Kelce', position: 'TE', source: 'sleeper', fetchedAt: new Date('2026-11-25T08:40:53Z') },
      { sport: 'NBA', sleeperId: '1', name: 'JaVale McGee', position: 'C', source: 'sleeper', fetchedAt: new Date('2026-11-25T18:04:05Z') },
      { sport: 'NFL', sleeperId: '2', name: 'Saquon Barkley', position: 'RB', source: 'sleeper', fetchedAt: new Date('2026-11-25T08:40:53Z') },
      { sport: 'NBA', sleeperId: '2', name: 'AJ Dybantsa', position: 'PF', source: 'sleeper', fetchedAt: new Date('2026-11-25T18:04:05Z') },
    ]
    const prisma = {
      ...fakePrisma(),
      sportsPlayer: {
        findMany: async (a: { where: { sport?: string; sleeperId?: { in?: string[] } } }) =>
          rows.filter((r) => (!a.where.sport || r.sport === a.where.sport) && (a.where.sleeperId?.in ?? []).includes(r.sleeperId)),
      },
    }
    const g = await gatherFormatObservations(prisma as never, { sinceSeason: 2024 })
    const sf = g.byBook.get(bookKey({ format: 'DYNASTY', qbFormat: 'SUPERFLEX' }))!
    expect(sf.byPlayer.get('1')).toMatchObject({ name: 'Travis Kelce', position: 'TE' })
    expect(sf.byPlayer.get('2')).toMatchObject({ name: 'Saquon Barkley', position: 'RB' })
    // And the lineup learner sees them at their real positions (an NBA "C" was dropped from it).
    expect(g.lineupObservations.some((o) => o.position === 'TE')).toBe(true)
  })
})

describe('gatherFormatObservations reads trades in pages (worker OOM, 2026-12-12)', () => {
  it('walks every page and keeps one row per trade even when its two sides straddle a page boundary', async () => {
    const base = fakePrisma()
    const real = await base.leagueTrade.findMany()
    // Filler rows with no transactionId are skipped by the dedupe, so only the five real rows count.
    const filler = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `r${String(from + i).padStart(6, '0')}`, transactionId: '', historyId: 'h-x', season: 2026, tradeDate: null, playersGiven: [], playersReceived: [], picksGiven: [], picksReceived: [] }))
    const id = (n: number) => `r${String(n).padStart(6, '0')}`
    const all = [
      ...filler(TRADE_GATHER_PAGE - 1, 0),
      { ...real[0]!, id: id(TRADE_GATHER_PAGE - 1) }, // sf-1, last row of page 1
      { ...real[1]!, id: id(TRADE_GATHER_PAGE) }, // sf-1's other side, first row of page 2
      ...filler(TRADE_GATHER_PAGE - 1, TRADE_GATHER_PAGE + 1),
      ...real.slice(2).map((t, i) => ({ ...t, id: id(2 * TRADE_GATHER_PAGE + i) })),
    ]
    const calls: Array<{ take?: number; cursor?: { id: string }; skip?: number }> = []
    const findMany = async (a: { take?: number; cursor?: { id: string }; skip?: number }) => {
      calls.push(a)
      const sorted = [...all].sort((x, y) => x.id.localeCompare(y.id))
      const start = a.cursor ? sorted.findIndex((r) => r.id === a.cursor!.id) + (a.skip ?? 0) : 0
      return sorted.slice(start, start + (a.take ?? sorted.length))
    }
    const g = await gatherFormatObservations({ ...base, leagueTrade: { findMany } } as never, { sinceSeason: 2024 })
    expect(calls).toHaveLength(3)
    expect(calls.every((c) => c.take === TRADE_GATHER_PAGE)).toBe(true)
    // Same answer as the single-read fixture above: four trades considered, three used.
    expect(g.tradesConsidered).toBe(4)
    expect(g.tradesUsed).toBe(3)
  })
})
