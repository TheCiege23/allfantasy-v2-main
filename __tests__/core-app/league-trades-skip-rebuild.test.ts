// @vitest-environment node
/**
 * The league page's recent trades do not wait for a full history rebuild that has nothing to add (2027-01-01).
 *
 * With no usable saved history, the read rebuilt every season a league has played before it could say "nothing traded in
 * the last 14 days". 1,110 of this season's 1,195 Sleeper leagues had none saved, and 23 of those had a recent trade.
 *
 * `fetch` is stubbed, not the readers, so the real weekly-list reader, the real rebuild and the real page loader all
 * run. The rebuild is PARKED at its first step until a test lets it go: an answer that arrives while it is parked did
 * not wait for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Wire = Record<string, unknown>
type FakeLeague = { sport?: string; previous?: string | null; weeks?: Record<number, Wire[]> }

const h = vi.hoisted(() => ({
  row: null as null | { data: unknown; expiresAt: Date },
  slice: [] as Array<{ cacheKey: string; data: unknown }>,
  written: [] as Array<Record<string, unknown>>,
  builds: 0,
  parked: [] as Array<() => void>,
  leagues: {} as Record<string, FakeLeague>,
  /** Paths Sleeper refuses. */
  refused: new Set<string>(),
  /** Paths whose FIRST request never answers. */
  hangOnce: new Set<string>(),
  asked: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: async () => h.slice,
    sportsDataCache: {
      findUnique: async () => h.row,
      // Only a saved history counts: the weekly lists the page read are saved here too, as `transactions:` rows.
      upsert: async (args: { create: { cacheKey: string; data: Record<string, unknown> } }) => {
        if (args.create.cacheKey.startsWith('trade-grades:')) h.written.push(args.create.data)
        return {}
      },
    },
    league: { findFirst: async () => ({ sport: 'NFL' }) },
    sportsPlayer: { findMany: async () => [] },
  },
}))
vi.mock('@/lib/league-context/leagueContextService', () => ({
  getLeagueContext: () => {
    h.builds += 1
    return new Promise((resolve) => h.parked.push(() => resolve({
      name: 'League', season: '2026', variant: { idp: false, dynasty: true, keeper: false }, scoring: { settings: {} }, houseRules: {},
    })))
  },
}))
vi.mock('@/lib/sports-data/sleeperMarketService', () => ({
  getSeasonStatsBoard: async () => ({ players: {} }),
  getWeekStatsBoard: async () => ({ players: {} }),
  scoreStatLine: () => ({ points: 0 }),
}))
vi.mock('@/lib/import-os/collector/archiveFeedTrades', () => ({ archiveCompletedFeedTrades: async () => ({ written: 0, trades: 0 }) }))
vi.mock('@/lib/provider-trades/scanPendingSleeperTrades', () => ({ scanPendingSleeperTrades: vi.fn() }))
vi.mock('@/lib/player-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/player-media')>()),
  attachPlayerMediaBatch: async () => new Map(),
}))
// What a trade is worth is not this file's question.
vi.mock('@/lib/trade-intel/tradeExpectationLoader', () => ({ loadTradeExpectation: async () => null, tradeExpectationShared: () => ({ memo: new Map() }) }))
vi.mock('@/lib/decision-os/trade/completedTradeGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/completedTradeGrade')>()),
  completedTradeGraderFor: async () => null,
  oneGradeForCompletedTrade: async () => null,
  gradeArchivedTrade: async () => null,
}))
vi.mock('@/lib/decision-os/trade/frozenCompletedGrade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-os/trade/frozenCompletedGrade')>()),
  loadFrozenCompletedGrades: async () => new Map(),
  saveFrozenCompletedGrades: async () => true,
}))
vi.mock('@/lib/core-app/recentTradeGradeCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-app/recentTradeGradeCache')>()),
  readCoreTradeGrades: async () => new Map(),
  writeCoreTradeGrades: async () => undefined,
}))

const { getRecentTrades } = await import('@/lib/core-app/recentTrades')

const DAY = 86_400_000
const ago = (days: number) => Date.now() - days * DAY
const trade = (id: string, completed: number, over: Wire = {}): Wire => ({
  transaction_id: id, type: 'trade', status: 'complete', created: completed - DAY, status_updated: completed, leg: 1,
  adds: { '11': 1, '22': 2 }, drops: { '11': 2, '22': 1 }, roster_ids: [1, 2], draft_picks: [], waiver_budget: [], ...over,
})

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Let every parked rebuild, and any the release starts, run to the end. */
const release = async () => {
  for (let i = 0; i < 50; i += 1) {
    while (h.parked.length) h.parked.shift()!()
    await pause(1)
  }
}
const open = () => getRecentTrades(
  [{ id: 'af-1', name: 'League', platformLeagueId: 'L1', platform: 'sleeper', sport: 'NFL' }],
  new Date(), 6, { viewerUserId: 'u1', reconcileLive: true },
)
const ids = (trades: Awaited<ReturnType<typeof open>>) => trades.map((t) => t.id.split(':').pop())
/** Opens the page with the rebuild parked and says whether it answered, then lets the rebuild finish. */
const openWhileParked = async () => {
  let answered = false
  const read = open().then((trades) => { answered = true; return trades })
  await vi.waitFor(() => expect(h.parked.length).toBeGreaterThan(0))
  await pause(120)
  const waited = !answered
  await release()
  return { waited, shown: ids(await read) }
}

beforeEach(() => {
  h.row = null
  h.slice = []
  h.written = []
  h.builds = 0
  h.leagues = { L1: { sport: 'nfl', previous: 'L0' }, L0: { sport: 'nfl', previous: null } }
  h.refused.clear()
  h.hangOnce.clear()
  h.asked = []
  vi.stubGlobal('fetch', async (input: string) => {
    const path = new URL(String(input)).pathname.replace('/v1', '')
    h.asked.push(path)
    if (h.hangOnce.delete(path)) return new Promise(() => undefined)
    if (h.refused.has(path)) return new Response('{}', { status: 503 })
    const [, , id, what, week] = path.split('/')
    const league = h.leagues[id!]
    const body = path.startsWith('/league/') && league
      ? what === undefined
        ? { league_id: id, name: 'League', season: id === 'L1' ? '2026' : '2025', status: id === 'L1' ? 'in_season' : 'complete', sport: league.sport, previous_league_id: league.previous ?? null }
        : what === 'transactions' ? league.weeks?.[Number(week)] ?? []
        : what === 'rosters' ? [{ roster_id: 1, owner_id: 'U1' }, { roster_id: 2, owner_id: 'U2' }]
        : what === 'users' ? [{ user_id: 'U1', display_name: 'One' }, { user_id: 'U2', display_name: 'Two' }]
        : []
      : []
    return new Response(JSON.stringify(body), { status: 200 })
  })
})
afterEach(async () => {
  await release()
  vi.unstubAllGlobals()
})

describe('a league with no saved history and no recent trade', () => {
  it('🛑 answers while the full history is still being rebuilt', async () => {
    // Never released before the answer: a read that waits for the rebuild times out here.
    expect(await open()).toEqual([])
    expect(h.builds).toBe(1)
    expect(h.written).toEqual([])
  })

  it('still rebuilds and saves the history for the screens that only read it', async () => {
    h.leagues.L1!.weeks = { 3: [trade('old', ago(60))] }
    expect(await open()).toEqual([])
    await release()
    expect(h.written).toHaveLength(1)
    expect((h.written[0]!.trades as Array<{ id: string }>).map((t) => t.id)).toEqual(['L1:old'])
  })

  it('a second open joins the rebuild already running instead of starting another', async () => {
    await open()
    await open()
    expect(h.builds).toBe(1)
  })

  it('drops an old saved copy naming a recent trade Sleeper no longer lists', async () => {
    const undone = { id: 'L1:undone', season: '2026', week: 1, createdIso: new Date(ago(9)).toISOString(), sides: [
      { rosterId: 1, managerName: 'One', teamName: null, playersIn: [{ playerId: '11', name: 'A', position: 'WR' }], picksIn: [] },
      { rosterId: 2, managerName: 'Two', teamName: null, playersIn: [{ playerId: '22', name: 'B', position: 'WR' }], picksIn: [] },
    ] }
    const data = { version: 2, sport: 'nfl', trades: [undone], missing: [] }
    h.row = { data, expiresAt: new Date(ago(8)) }
    h.slice = [{ cacheKey: 'trade-grades:v2:L1', data }]
    expect(await open()).toEqual([])
  })
})

describe('🛑 anything short of proof waits for the rebuild, and the trade is shown', () => {
  it('a trade this season inside the 14 days', async () => {
    h.leagues.L1!.weeks = { 17: [trade('new', ago(2))] }
    expect(await openWhileParked()).toEqual({ waited: true, shown: ['new'] })
  })

  it('a trade offered before the 14 days and accepted inside them', async () => {
    h.leagues.L1!.weeks = { 16: [trade('late', ago(1), { created: ago(20) })] }
    expect(await openWhileParked()).toEqual({ waited: true, shown: ['late'] })
  })

  it('a trade made in last season’s league just before this season’s began', async () => {
    h.leagues.L0!.weeks = { 18: [trade('before-rollover', ago(5))] }
    expect(await openWhileParked()).toEqual({ waited: true, shown: ['before-rollover'] })
  })

  it('a basketball trade after week 18, past the lists the page already reads', async () => {
    h.leagues = { L1: { sport: 'nba', previous: null, weeks: { 20: [trade('nba', ago(3))] } } }
    expect(await openWhileParked()).toEqual({ waited: true, shown: ['nba'] })
  })

  it.each([
    ['one weekly list this season', '/league/L1/transactions/9'],
    ['one weekly list last season', '/league/L0/transactions/18'],
    ['the league itself', '/league/L1'],
  ])('%s that could not be read is not "no trades"', async (_what, path) => {
    h.refused.add(path)
    expect((await openWhileParked()).waited).toBe(true)
  })

  it('a completed trade with no date on it', async () => {
    h.leagues.L1!.weeks = { 9: [trade('undated', 0, { created: null, status_updated: 0 })] }
    expect((await openWhileParked()).waited).toBe(true)
  })
})

it('is never slower than before: a check that hangs gives way to the rebuild', async () => {
  h.hangOnce.add('/league/L1')
  expect(await openWhileParked()).toEqual({ waited: true, shown: [] })
})

it('a league with a saved history asks Sleeper for nothing more than it did', async () => {
  h.row = { data: { version: 2, sport: 'nfl', trades: [], missing: [] }, expiresAt: new Date(Date.now() + DAY) }
  expect(await open()).toEqual([])
  expect(h.builds).toBe(0)
  expect(h.asked.sort()).toEqual(Array.from({ length: 18 }, (_, i) => `/league/L1/transactions/${i + 1}`).sort())
})
