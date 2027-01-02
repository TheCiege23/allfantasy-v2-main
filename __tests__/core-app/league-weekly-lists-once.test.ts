// @vitest-environment node
/**
 * Opening a league page asks Sleeper for the league's 18 weekly lists ONCE (2027-01-01).
 *
 * The page checks the trade history against the 18 lists, then scans the same 18 for offers. The scan used to ask for
 * all of them again, six at a time, on every open. The first read now leaves its lists where the scan already looks.
 *
 * 🛑 THE SCAN IS THE CODE THAT FINDS OFFERS, so the speed is one test here and the rest are about offers: still
 * recorded, still alerted, an unread week still unread, and the current weeks never older than 45 seconds.
 *
 * `fetch` is stubbed, not the readers: the page loader, the history check, the scan and the Sleeper cache are all real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PendingTradeScan } from '@/lib/provider-trades/scanPendingSleeperTrades'

type Wire = Record<string, unknown>

const h = vi.hoisted(() => ({
  /** Rows of `sportsDataCache`, by key. */
  saved: new Map<string, { data: unknown; expiresAt: Date }>(),
  weeks: {} as Record<number, Array<Record<string, unknown>>>,
  /** How many more times each week refuses to answer. */
  refusals: new Map<number, number>(),
  asked: [] as number[],
  /** Everything asked of Sleeper, in order. */
  paths: [] as string[],
  /** How many more times the teams list refuses to answer. */
  teamRefusals: 0,
  account: 'me' as string | null,
  scans: [] as unknown[],
  offers: vi.fn(),
  alert: vi.fn(),
  /** Runs while the saved history is being opened: after the first read was sent, before the scan. */
  whileHistoryLoads: null as null | (() => void | Promise<void>),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const fallback = (method: string) => (method === 'count' ? 0 : method === 'findMany' ? [] : null)
  const tables: Record<string, Record<string, (args: never) => Promise<unknown>>> = {
    userProfile: { findUnique: async () => ({ sleeperUserId: h.account }) },
    sportsDataCache: {
      findUnique: async (args: { where: { cacheKey: string } }) => h.saved.get(args.where.cacheKey) ?? null,
      upsert: async (args: { where: { cacheKey: string }; create: { data: unknown; expiresAt: Date } }) => {
        h.saved.set(args.where.cacheKey, { data: args.create.data, expiresAt: args.create.expiresAt })
        return {}
      },
    },
  }
  const prisma = new Proxy({}, {
    get: (_t, table: string) => {
      if (table === 'then') return undefined
      if (table.startsWith('$')) return async () => []
      return new Proxy({}, { get: (_m, method: string) => tables[table]?.[method] ?? (async () => fallback(method)) })
    },
  })
  return { prisma, default: prisma }
})
vi.mock('@/lib/trade-intel/sleeperTradeGradeService', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openTradeGrades: async () => {
    await h.whileHistoryLoads?.()
    return { saved: { version: 2, sport: 'nfl', trades: [], missing: [] } }
  },
}))
vi.mock('@/lib/provider-trades/scanPendingSleeperTrades', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/provider-trades/scanPendingSleeperTrades')>()
  return {
    ...actual,
    scanPendingSleeperTrades: async (args: Parameters<typeof actual.scanPendingSleeperTrades>[0]) => {
      const scan = await actual.scanPendingSleeperTrades(args)
      h.scans.push(scan)
      return scan
    },
  }
})
vi.mock('@/lib/trade-intel/screenTradeAlerts', () => ({ triggerAlertFromScreenRead: h.alert }))
vi.mock('@/lib/core-app/urgencyBadges', async (importOriginal) => ({ ...(await importOriginal<object>()), recordPendingOffers: h.offers }))
vi.mock('@/lib/core-app/leagueActivity', async (importOriginal) => ({ ...(await importOriginal<object>()), getLeagueActivity: async () => null }))

import { getLeagueHomeData } from '@/lib/core-app/leagueHome'
import { getReconciledTradeGrades } from '@/lib/core-app/sleeperTradeHistory'
import { currentTradeIds } from '@/lib/trade-intel/sleeperTradeSync'
import { memoryCacheKeysForTest } from '@/lib/api-cache/SleeperCacheLayer'
import { RECENT_WEEK_MAX_AGE_MS, scanPendingSleeperTrades } from '@/lib/provider-trades/scanPendingSleeperTrades'

const T0 = new Date('2026-12-10T15:00:00Z').getTime()
const ALL = Array.from({ length: 18 }, (_, i) => i + 1)
/** Sleeper's clock says week 14, so an offer made now is filed under 13, 14 or 15. */
const CURRENT = [13, 14, 15]
/** A new league each time: the Sleeper cache lives as long as the process. */
let n = 0
let PL = ''

const offer = (id: string, over: Wire = {}): Wire => ({
  transaction_id: id, type: 'trade', status: 'pending', creator: 'them', created: T0 - 60_000, status_updated: T0 - 60_000, leg: 14,
  roster_ids: [1, 2], adds: { '11': 1, '22': 2 }, drops: { '11': 2, '22': 1 }, draft_picks: [], waiver_budget: [], ...over,
})

/** Opens the league page and waits for its trades. */
async function openLeague(): Promise<void> {
  const league = {
    id: 'af-1', name: 'League', platform: 'sleeper', platformLeagueId: PL, sport: 'NFL', season: 2026,
    status: 'in_season', settings: {}, leagueSize: 2, lastSyncedAt: new Date(),
  }
  const ctx = { leagueId: 'af-1', userId: 'u1', league: async () => league, claimedTeam: async () => null, claimedTeams: async () => [] }
  const page = await getLeagueHomeData('af-1', 'u1', null, ctx as never) as unknown as { buzzWithTrades: Promise<unknown> }
  await page.buzzWithTrades
}
/** The same, and returns what the offer scan said. */
async function openPage(): Promise<PendingTradeScan> {
  await openLeague()
  expect(h.scans).toHaveLength(1)
  return h.scans[0] as PendingTradeScan
}
const sorted = (weeks: number[]) => [...weeks].sort((a, b) => a - b)

beforeEach(() => {
  PL = `9000${(n += 1)}`
  h.saved.clear()
  h.weeks = {}
  h.refusals.clear()
  h.asked = []
  h.paths = []
  h.teamRefusals = 0
  h.account = 'me'
  h.scans = []
  h.whileHistoryLoads = null
  h.offers.mockReset().mockResolvedValue(undefined)
  h.alert.mockReset().mockResolvedValue('ran')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  vi.stubGlobal('fetch', async (input: string) => {
    const path = new URL(String(input)).pathname.replace('/v1', '')
    h.paths.push(path)
    if (path.endsWith('/rosters') && h.teamRefusals > 0) {
      h.teamRefusals -= 1
      return new Response('{}', { status: 503 })
    }
    const week = path.startsWith(`/league/${PL}/transactions/`) ? Number(path.split('/').pop()) : null
    if (week != null) {
      h.asked.push(week)
      const left = h.refusals.get(week) ?? 0
      if (left > 0) {
        h.refusals.set(week, left - 1)
        return new Response('{}', { status: 503 })
      }
      return new Response(JSON.stringify(h.weeks[week] ?? []), { status: 200 })
    }
    const body = path.startsWith('/state/') ? { week: 14, leg: 14, season: '2026', season_type: 'regular' }
      : path.endsWith('/rosters') ? [{ roster_id: 1, owner_id: 'me' }, { roster_id: 2, owner_id: 'them' }]
      : path.endsWith('/users') ? [{ user_id: 'me', display_name: 'Me' }, { user_id: 'them', display_name: 'Them' }]
      : {}
    return new Response(JSON.stringify(body), { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('🛑 asks Sleeper for each of the 18 weekly lists once', async () => {
  const scan = await openPage()
  expect(sorted(h.asked)).toEqual(ALL)
  // And the scan did look at all 18, rather than being skipped.
  expect(scan).toMatchObject({ scanned: true, weeksRequested: 18, weeksAnswered: 18, weeksUnanswered: 0 })
})

describe('🛑 an offer is still found', () => {
  // The first read returns only `pending` and `complete`. The other three are found only if its lists are passed on whole.
  it.each(['pending', 'proposed', 'waiting', 'requested'])('one marked "%s" is recorded for the badge and sends its alert', async (status) => {
    h.weeks[14] = [{ transaction_id: 'w1', type: 'waiver', status: 'complete', roster_ids: [1] }, offer('new-offer', { status })]
    const scan = await openPage()
    expect(scan.trades.map((t) => t.transactionId)).toEqual(['new-offer'])
    expect(h.offers).toHaveBeenCalledTimes(1)
    expect(h.offers.mock.calls[0]!.slice(0, 2)).toEqual(['u1', [{ leagueId: 'af-1', waiting: 1 }]])
    expect(h.alert).toHaveBeenCalledTimes(1)
    expect(h.alert.mock.calls[0]![0]).toBe(PL)
    expect(sorted(h.alert.mock.calls[0]![1] as number[])).toEqual(CURRENT)
    expect(sorted(h.asked)).toEqual(ALL)
  })

  it('no offer records a zero and sends nothing', async () => {
    h.weeks[14] = [offer('done', { status: 'complete' }), offer('gone', { status: 'failed' })]
    const scan = await openPage()
    expect(scan.trades).toEqual([])
    expect(h.offers.mock.calls[0]![1]).toEqual([{ leagueId: 'af-1', waiting: 0 }])
    expect(h.alert).not.toHaveBeenCalled()
  })
})

describe('🛑 a week that could not be read is not an empty week', () => {
  it('is asked for again, and an offer in it is found', async () => {
    h.weeks[14] = [offer('second-try')]
    h.refusals.set(14, 1)
    const scan = await openPage()
    expect(scan.trades.map((t) => t.transactionId)).toEqual(['second-try'])
    expect(scan.weeksUnanswered).toBe(0)
    expect(sorted(h.asked)).toEqual(sorted([...ALL, 14]))
  })

  it('still refused the second time, it counts as unanswered', async () => {
    h.refusals.set(14, 2)
    expect(await openPage()).toMatchObject({ scanned: true, weeksUnanswered: 1, weeksAnswered: 17 })
  })

  it('with every week refused, nothing is recorded: "no answer" never clears the badge', async () => {
    for (const week of ALL) h.refusals.set(week, 2)
    expect(await openPage()).toMatchObject({ scanned: false, unscannedKind: 'provider', weeksUnanswered: 18 })
    expect(h.offers).not.toHaveBeenCalled()
  })
})

describe('🛑 the current weeks are never read older than 45 seconds', () => {
  it('when the history took longer than that, they are asked for again and an offer made meanwhile is found', async () => {
    h.whileHistoryLoads = () => {
      vi.setSystemTime(T0 + RECENT_WEEK_MAX_AGE_MS)
      h.weeks[14] = [offer('made-meanwhile')]
    }
    const scan = await openPage()
    expect(sorted(h.asked)).toEqual(sorted([...ALL, ...CURRENT]))
    expect(scan.trades.map((t) => t.transactionId)).toEqual(['made-meanwhile'])
    expect(h.alert).toHaveBeenCalledTimes(1)
  })

  it('a second inside it, they are not', async () => {
    h.whileHistoryLoads = () => vi.setSystemTime(T0 + RECENT_WEEK_MAX_AGE_MS - 1_000)
    await openPage()
    expect(sorted(h.asked)).toEqual(ALL)
  })
})

describe('the rest of what the offer scan reads starts beside the trade check, not after it', () => {
  const beside = () => [`/league/${PL}/rosters`, `/league/${PL}/users`, '/state/nfl']
  const count = (path: string) => h.paths.filter((p) => p === path).length
  /** Parks the trade check until `ready`, or for two seconds, and returns what had been asked by then. */
  const askedDuringTheCheck = (ready: () => boolean) => {
    const seen: { paths: string[] } = { paths: [] }
    h.whileHistoryLoads = async () => {
      for (let i = 0; i < 200 && !ready(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
      seen.paths = [...h.paths]
    }
    return seen
  }
  // Sleeper's week is kept ten minutes for every league, so each test is an hour later than the one before.
  let hours = 0
  beforeEach(() => { vi.setSystemTime(T0 + (hours += 1) * 60 * 60_000) })

  it('the teams, the managers and the week are asked for while the check is still running, and once each', async () => {
    const seen = askedDuringTheCheck(() => beside().every((path) => h.paths.includes(path)))
    expect(await openPage()).toMatchObject({ scanned: true, weeksAnswered: 18 })
    expect(seen.paths).toEqual(expect.arrayContaining(beside()))
    expect(beside().map(count)).toEqual([1, 1, 1])
  })

  it('🛑 a teams list that failed early is asked for again, and the offer is still found', async () => {
    h.weeks[14] = [offer('after-a-failure')]
    h.teamRefusals = 1
    askedDuringTheCheck(() => h.teamRefusals === 0)
    const scan = await openPage()
    expect(scan.trades.map((t) => t.transactionId)).toEqual(['after-a-failure'])
    expect(h.offers.mock.calls[0]![1]).toEqual([{ leagueId: 'af-1', waiting: 1 }])
    expect(count(beside()[0]!)).toBe(2)
  })

  it('🛑 refused both times, it is "not checked": nothing is recorded as no offers', async () => {
    h.weeks[14] = [offer('unseen')]
    h.teamRefusals = 99
    askedDuringTheCheck(() => h.teamRefusals < 99)
    expect(await openPage()).toMatchObject({ scanned: false, unscannedKind: 'provider' })
    expect(h.offers).not.toHaveBeenCalled()
  })

  it('without a linked Sleeper account there is no scan, so none of it is asked for', async () => {
    h.account = null
    await openLeague()
    expect(h.scans).toEqual([])
    expect(beside().map(count)).toEqual([0, 0, 0])
  })

  it('a slow list names every step it waited on', async () => {
    let clock = 0
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1_000))
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      await openPage()
      const lines = info.mock.calls.filter(([tag]) => tag === '[render-timing]').map(([, json]) => JSON.parse(String(json)))
      const line = lines.find((l) => l.scope === 'league-home-trades')
      expect(Object.keys(line.laps)).toEqual([
        'tradeCheck', 'account', 'offerTeams', 'offerWeek', 'offerLists', 'offerPlayers', 'offerRest', 'offersSaved', 'newTradeGrades',
      ])
    } finally {
      now.mockRestore()
      info.mockRestore()
    }
  })
})

describe('everyone else reads as before', () => {
  it('the lists are saved, so the Trades tab opened next asks for none of them', async () => {
    await openPage()
    await vi.waitFor(() => expect([...h.saved.keys()].filter((k) => k.startsWith(`transactions:${PL}:`))).toHaveLength(18))
    // Dated from when Sleeper was asked: good for five minutes from then, as a list read by the scan itself was.
    expect(h.saved.get(`transactions:${PL}:14`)!.expiresAt.getTime()).toBe(T0 + 5 * 60_000)
    h.asked = []
    vi.setSystemTime(T0 + 30_000)
    await scanPendingSleeperTrades({ platformLeagueId: PL, ownerSleeperId: 'me', sport: 'NFL' })
    expect(h.asked).toEqual([])
  })

  it('a read that is not the league page leaves nothing behind', async () => {
    await currentTradeIds(PL)
    await getReconciledTradeGrades(PL)
    expect(memoryCacheKeysForTest().filter((k) => k.includes(PL))).toEqual([])
    expect([...h.saved.keys()].filter((k) => k.startsWith('transactions:'))).toEqual([])
  })
})
