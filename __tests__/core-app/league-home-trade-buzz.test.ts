// @vitest-environment node
/**
 * The league home's League buzz: a trade shows each team's grade (2026-09-27).
 *
 * 🛑 TWO BUGS, ONE SYMPTOM. The buzz row for a trade carried no grade at all — and the page's own live
 * Sleeper scan REPLACED the loader's graded copy of a trade with an ungraded one ("League-specific
 * grade is still being prepared"), so even a graded trade lost its letter here. The graded copy now
 * wins; a live-only trade is built by the loader's own `liveCompletedTrade` and graded the same way.
 *
 * Harness from `league-home-commissioner-activity.test.ts`: a permissive Prisma double, the trade
 * loader's reads mocked, `liveCompletedTrade` REAL so the shape the page builds is the loader's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecentTrade } from '@/lib/core-app/recentTrades'

const db = vi.hoisted(() => ({ answers: {} as Record<string, (args: unknown) => unknown> }))
const reads = vi.hoisted(() => ({
  recentTrades: vi.fn(),
  gradeProvider: vi.fn(),
  scan: vi.fn(),
  activity: vi.fn(),
  offers: vi.fn(),
}))

vi.mock('@/lib/prisma', () => {
  const fallback = (method: string) =>
    method === 'count' ? 0 : method === 'findMany' || method.startsWith('$query') ? [] : null
  const modelProxy = (model: string) =>
    new Proxy(
      {},
      {
        get: (_t, method: string) =>
          vi.fn(async (args: unknown) => {
            const answer = db.answers[`${model}.${method}`]
            return answer ? answer(args) : fallback(method)
          }),
      },
    )
  const prisma = new Proxy(
    {},
    {
      get: (_t, key: string) => {
        if (key.startsWith('$query') || key.startsWith('$execute')) return vi.fn(async () => [])
        if (key === '$transaction') return vi.fn(async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : null))
        if (key === 'then') return undefined
        return modelProxy(key)
      },
    },
  )
  return { prisma, default: prisma }
})

vi.mock('@/lib/core-app/recentTrades', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRecentTrades: reads.recentTrades,
  gradeProviderRecentTrade: reads.gradeProvider,
}))
vi.mock('@/lib/provider-trades/scanPendingSleeperTrades', () => ({ scanPendingSleeperTrades: reads.scan }))
vi.mock('@/lib/core-app/leagueActivity', async (importOriginal) => ({ ...(await importOriginal<object>()), getLeagueActivity: reads.activity }))
vi.mock('@/lib/core-app/urgencyBadges', async (importOriginal) => ({ ...(await importOriginal<object>()), recordPendingOffers: reads.offers }))

import { getLeagueHomeData } from '@/lib/core-app/leagueHome'

const L = 'league-1'
const U = 'user-1'
const HOUR = 3_600_000

const asset = (id: string, name: string, headshotUrl: string | null = null) => ({
  kind: 'player' as const, playerId: id, name, position: 'WR', team: 'LAR', headshotUrl, teamLogoUrl: null,
})

/** A trade the loader already graded — THE grade on both sides, Ada favoured. */
const GRADED: RecentTrade = {
  id: 'pl-1:tx-1', leagueId: L, leagueName: 'Kings', leagueAvatarUrl: null, platformLeagueId: 'pl-1',
  acceptedAt: new Date(Date.now() - HOUR).toISOString(), partial: false,
  sides: [
    { rosterId: 1, managerName: 'Ada-owner', teamName: 'Ada', avatarUrl: null, received: [asset('p1', 'Puka Nacua', 'https://img.example/p1.png')], grade: 'B', gradeBasis: 'League', gradeReason: 'Got 5,000 for 4,000 on this league’s values today.' },
    { rosterId: 2, managerName: 'Bea-owner', teamName: 'Bea', avatarUrl: null, received: [asset('p2', 'Bijan Robinson')], grade: 'D', gradeBasis: 'League', gradeReason: 'Got 4,000 for 5,000 on this league’s values today.' },
  ],
  verdict: { verdict: 'Slightly favors A', fairness: null, confidence: 0, favoursRosterId: 1 },
}

const liveTrade = (transactionId: string, hoursAgo: number) => ({
  transactionId, proposedBy: 'Cy', proposedByViewer: false, proposedAt: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
  assetsGiven: [{ playerId: 'p3', playerName: 'Sent Guy', position: 'RB', team: 'NYJ' }],
  assetsReceived: [{ playerId: 'p4', playerName: 'Got Guy', position: 'WR', team: 'BUF' }],
  readOnly: true, provider: 'sleeper', lifecycleStatus: 'complete',
  viewerRosterExternalId: '1', counterpartyRosterExternalId: '3',
})

type BuzzRow = { id: string; grades?: Array<{ team: string; letter: string }>; gradeLine?: string | null; players?: Array<{ imageUrl: string | null; name: string | null }> }

type Feed = { available: boolean; data?: BuzzRow[]; reason?: string }

/** The league page as the server hands it over: `buzz` with it, `buzzWithTrades` once the trades are checked. */
async function leaguePage(): Promise<{ buzz: Feed; buzzWithTrades: Promise<Feed> }> {
  const ctx = {
    leagueId: L,
    userId: U,
    league: vi.fn(async () => ({
      id: L, name: 'Kings', platform: 'sleeper', platformLeagueId: 'pl-1', sport: 'NFL', season: 2026,
      status: 'in_season', settings: {}, leagueSize: 4, lastSyncedAt: new Date(),
    })),
    claimedTeam: vi.fn(async () => ({ externalId: '1', teamName: 'Ada' })),
    claimedTeams: vi.fn(async () => [{ externalId: '1' }]),
  }
  return await getLeagueHomeData(L, U, null, ctx as never) as unknown as { buzz: Feed; buzzWithTrades: Promise<Feed> }
}

async function buzz(): Promise<BuzzRow[]> {
  const b = await (await leaguePage()).buzzWithTrades
  return b.available ? b.data ?? [] : []
}

beforeEach(() => {
  db.answers = {}
  vi.clearAllMocks()
  db.answers['userProfile.findUnique'] = () => ({ sleeperUserId: 's-1' })
  reads.recentTrades.mockResolvedValue([structuredClone(GRADED)])
  reads.activity.mockResolvedValue(null)
  reads.offers.mockResolvedValue(undefined)
  reads.scan.mockResolvedValue({ trades: [], completedTrades: [], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
  reads.gradeProvider.mockImplementation(async (t: RecentTrade) => {
    t.sides[0]!.grade = 'A'; t.sides[0]!.gradeBasis = 'League'
    t.sides[1]!.grade = 'F'; t.sides[1]!.gradeBasis = 'League'
    t.verdict = { verdict: 'Strongly favors A', fairness: null, confidence: 0, favoursRosterId: t.sides[0]!.rosterId }
  })
})

describe('League buzz — a trade carries its grade', () => {
  it('shows each team’s letter, who it favours, and the faces of who moved', async () => {
    const row = (await buzz()).find((r) => r.id === 'pl-1:tx-1')!
    expect(row.grades).toEqual([{ team: 'Ada', letter: 'B' }, { team: 'Bea', letter: 'D' }])
    expect(row.gradeLine).toBe('Slightly favours Ada on this league’s values today')
    expect(row.players?.map((p) => [p.name, p.imageUrl])).toEqual([
      ['Puka Nacua', 'https://img.example/p1.png'],
      ['Bijan Robinson', null],
    ])
  })

  it('🛑 keeps the GRADED copy when the live scan sees the same trade — never the ungraded one', async () => {
    reads.scan.mockResolvedValue({ trades: [], completedTrades: [liveTrade('tx-1', 1)], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
    const rows = await buzz()
    const trades = rows.filter((r) => r.id.endsWith('tx-1'))
    expect(trades).toHaveLength(1)
    expect(trades[0]!.grades).toEqual([{ team: 'Ada', letter: 'B' }, { team: 'Bea', letter: 'D' }])
    expect(reads.gradeProvider).not.toHaveBeenCalled()
  })

  it('grades a trade only the live scan has, the same way the dashboard does', async () => {
    reads.scan.mockResolvedValue({ trades: [], completedTrades: [liveTrade('tx-2', 2)], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
    const row = (await buzz()).find((r) => r.id === 'tx-2')!
    expect(reads.gradeProvider).toHaveBeenCalledTimes(1)
    expect(reads.gradeProvider.mock.calls[0]![0].id).toBe('tx-2')
    expect(row.grades).toEqual([{ team: 'You', letter: 'A' }, { team: 'Cy', letter: 'F' }])
    expect(row.gradeLine).toBe('Clearly favours You on this league’s values today')
  })

  it('a withheld grade says why and draws no letter', async () => {
    reads.scan.mockResolvedValue({ trades: [], completedTrades: [liveTrade('tx-3', 2)], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
    reads.gradeProvider.mockImplementation(async (t: RecentTrade) => {
      for (const s of t.sides) s.gradeReason = 'League grade withheld: 1 asset has no value on this league’s chart'
    })
    const row = (await buzz()).find((r) => r.id === 'tx-3')!
    expect(row.grades).toBeUndefined()
    expect(row.gradeLine).toBe('League grade withheld: 1 asset has no value on this league’s chart')
  })

  it('never mixes the one grade with a Realized or Market letter on a row', async () => {
    const mixed = structuredClone(GRADED)
    mixed.sides[1]!.gradeBasis = 'Realized'
    reads.recentTrades.mockResolvedValue([mixed])
    const row = (await buzz()).find((r) => r.id === 'pl-1:tx-1')!
    expect(row.grades).toBeUndefined()
  })
})

/**
 * The page is not held back by the trades (2026-12-31).
 *
 * 🛑 THE REGRESSION IS ONE `await` LONG. Checking a league's trades takes 3 to 12 seconds on the live site.
 * Await that read anywhere before the return and the whole league page waits for it again, with every trade
 * still correct and every test above still green. So the trades are held open here and the page is asked for.
 */
describe('League buzz — the page does not wait for the trades', () => {
  const WAITED = Symbol('the page waited for the trades')
  const openPage = async () => {
    const page = await Promise.race([leaguePage(), new Promise<typeof WAITED>((r) => setTimeout(() => r(WAITED), 5_000))])
    if (page === WAITED) throw new Error('the page waited for the trades')
    return page as Awaited<ReturnType<typeof leaguePage>>
  }
  /** Holds a read open until the test lets it go. */
  const hold = (read: { mockReturnValue: (v: unknown) => unknown }) => {
    let release!: (value: unknown) => void
    read.mockReturnValue(new Promise((r) => { release = r }))
    return release
  }
  const waiver = (id: string, hoursAgo: number) => ({
    id, kind: 'waiver', teamName: 'Cy', managerName: null, avatarUrl: null, bid: 4,
    occurredAt: new Date(Date.now() - hoursAgo * HOUR), adds: [{ id: 'p9', label: 'Tank Dell' }], drops: [],
  })
  const settledYet = (p: Promise<unknown>) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 25))])

  it('🛑 hands the page over while the trade history is still being read, then sends the trade', async () => {
    const release = hold(reads.recentTrades)
    const page = await openPage()
    expect(reads.recentTrades).toHaveBeenCalledTimes(1)
    expect(await settledYet(page.buzzWithTrades)).toBe(false)
    release([structuredClone(GRADED)])
    const checked = await page.buzzWithTrades
    expect(checked.data?.map((r) => r.id)).toEqual(['pl-1:tx-1'])
    expect(checked.data?.[0]?.grades).toEqual([{ team: 'Ada', letter: 'B' }, { team: 'Bea', letter: 'D' }])
  })

  it('🛑 hands the page over while the platform is still being asked for offers, and still records them', async () => {
    const release = hold(reads.scan)
    const page = await openPage()
    expect(await settledYet(page.buzzWithTrades)).toBe(false)
    expect(reads.offers).not.toHaveBeenCalled()
    release({ trades: [liveTrade('tx-9', 1)].map((t) => ({ ...t, lifecycleStatus: 'pending' })), completedTrades: [], scanned: true, reason: null, unscannedKind: null, weeksUnanswered: 0 })
    await page.buzzWithTrades
    expect(reads.scan.mock.calls[0]![0]).toMatchObject({ alertOnNewOffers: true })
    expect(reads.offers.mock.calls[0]!.slice(0, 2)).toEqual([U, [{ leagueId: L, waiting: 1 }]])
  })

  it('never says there were no trades before they were checked', async () => {
    const release = hold(reads.recentTrades)
    const page = await openPage()
    expect(page.buzz).toEqual({ available: false, reason: 'Checking for recent trades…' })
    release([])
    expect(await page.buzzWithTrades).toEqual({
      available: false,
      reason: 'nothing has moved in this league recently — no completed trades, waivers or roster moves on file',
    })
  })

  it('sends the waivers with the page, and puts the trade in its place by date once it is checked', async () => {
    reads.activity.mockResolvedValue({ items: [waiver('w-new', 0.5), waiver('w-old', 5)] })
    const release = hold(reads.recentTrades)
    const page = await openPage()
    expect(page.buzz.data?.map((r) => r.id)).toEqual(['w-new', 'w-old'])
    release([structuredClone(GRADED)])
    expect((await page.buzzWithTrades).data?.map((r) => r.id)).toEqual(['w-new', 'pl-1:tx-1', 'w-old'])
  })

  it('says the trades are unknown when the check breaks, and never fails the page', async () => {
    reads.recentTrades.mockResolvedValue([{ id: 'broken' }])
    const page = await openPage()
    expect(await page.buzzWithTrades).toEqual({ available: false, reason: 'recent trades could not be checked just now' })
  })

  it('keeps the waivers when the check breaks, marked as maybe missing a trade', async () => {
    reads.activity.mockResolvedValue({ items: [waiver('w-1', 1)] })
    reads.recentTrades.mockResolvedValue([{ id: 'broken' }])
    const checked = await (await openPage()).buzzWithTrades
    expect(checked.data?.map((r) => r.id)).toEqual(['w-1'])
    expect(checked).toMatchObject({ tradesUnknown: true })
    // A check that worked never carries the mark.
    reads.recentTrades.mockResolvedValue([])
    expect(await (await openPage()).buzzWithTrades).not.toHaveProperty('tradesUnknown')
  })
})
