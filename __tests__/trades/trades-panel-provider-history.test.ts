/**
 * `/api/league/trades-panel` → `historyTrades` on an IMPORTED league (ESPN / Yahoo / MFL / Fleaflicker).
 *
 * Until 2026-11-17 these leagues' history listed only trades made inside AllFantasy, while /core Trades
 * listed every synced deal. Pinned here: the provider-completed rows reach the response first, built for the
 * viewer's own provider account; a native league never asks; and a failure costs only that list.
 * The builder's own mapping is pinned in `__tests__/provider-trades/provider-completed-history.test.ts`.
 * Mocks mirror `trades-panel-executed-trades.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getServerSession = vi.fn()
const findFirstLeague = vi.fn()
const findFirstRoster = vi.fn()
const findManyRoster = vi.fn()
const findManyAppUser = vi.fn()
const listAfLeagueTrades = vi.fn()
const isElevatedCommissioner = vi.fn()
const findManyTradeOfferEvent = vi.fn()
const priceTradesAtCurrentMarket = vi.fn()
const findFirstLeagueTeam = vi.fn()
const buildProviderCompletedHistory = vi.fn()
const findManyDecisionSnapshot = vi.fn()

vi.mock('next-auth', () => ({ getServerSession: (...a: unknown[]) => getServerSession(...a) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findFirst: (...a: unknown[]) => findFirstLeague(...a) },
    roster: {
      findFirst: (...a: unknown[]) => findFirstRoster(...a),
      findMany: (...a: unknown[]) => findManyRoster(...a),
    },
    appUser: { findMany: (...a: unknown[]) => findManyAppUser(...a) },
    tradeBlockEntry: { findMany: vi.fn().mockResolvedValue([]) },
    tradeDraft: { findUnique: vi.fn().mockResolvedValue(null), delete: vi.fn(), upsert: vi.fn() },
    userProfile: { findUnique: vi.fn().mockResolvedValue(null) },
    leagueTeam: { findFirst: (...a: unknown[]) => findFirstLeagueTeam(...a) },
    tradeOfferEvent: { findMany: (...a: unknown[]) => findManyTradeOfferEvent(...a) },
    tradeDecisionSnapshot: { findMany: (...a: unknown[]) => findManyDecisionSnapshot(...a) },
  },
}))
vi.mock('@/lib/league-trade-engine/tradeService', () => ({
  listAfLeagueTrades: (...a: unknown[]) => listAfLeagueTrades(...a),
}))
vi.mock('@/server/services/permissionService', () => ({
  isElevatedCommissioner: (...a: unknown[]) => isElevatedCommissioner(...a),
}))
vi.mock('@/lib/league-trade-engine/tradeLearningCapture', () => ({
  priceTradesAtCurrentMarket: (...a: unknown[]) => priceTradesAtCurrentMarket(...a),
}))
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('../helpers/commissionerAccessMock')).accessFromBoolean(() => async (l: string, u: string) => Boolean(await isElevatedCommissioner(l, u))))

vi.mock('@/lib/provider-trades/providerCompletedHistory', () => ({
  buildProviderCompletedHistory: (...a: unknown[]) => buildProviderCompletedHistory(...a),
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/league/trades-panel/route'

const PROVIDER_ROW = { id: 'espn:tx1', direction: 'complete', status: 'completed_on_espn', partnerName: 'Gridiron Gang', sent: [], received: [], timestamp: '2026-11-02T18:30:00.000Z' }
const NATIVE_DONE = {
  id: 't-done', status: 'processed', proposerRosterId: 'r1', receiverRosterId: 'r2',
  createdAt: new Date('2026-09-01T00:00:00Z'), processedAt: new Date('2026-09-03T00:00:00Z'),
  items: [{ id: 'i1', fromRosterId: 'r1', toRosterId: 'r2', itemReference: 'p1', metadata: { playerName: 'CeeDee Lamb' } }],
}

async function panel(platform: string, platformLeagueId: string | null = '123456') {
  findFirstLeague.mockResolvedValue({ id: 'l-1', platform, platformLeagueId, name: 'L', sport: 'NFL' })
  const res = await GET(new NextRequest('http://localhost/api/league/trades-panel?leagueId=l-1'))
  return { status: res.status, body: await res.json() }
}

describe('trades-panel historyTrades on an imported league', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    findFirstRoster.mockResolvedValue({ id: 'r1' })
    findManyRoster.mockResolvedValue([{ id: 'r1', platformUserId: 'u1' }, { id: 'r2', platformUserId: 'u2' }])
    findManyAppUser.mockResolvedValue([{ id: 'u1', displayName: 'Me', username: 'me' }, { id: 'u2', displayName: 'Them', username: 'them' }])
    listAfLeagueTrades.mockResolvedValue([NATIVE_DONE])
    findManyTradeOfferEvent.mockResolvedValue([])
    priceTradesAtCurrentMarket.mockResolvedValue(new Map())
    isElevatedCommissioner.mockResolvedValue(false)
    findFirstLeagueTeam.mockResolvedValue({ platformUserId: 'espn-user-7' })
    buildProviderCompletedHistory.mockResolvedValue([PROVIDER_ROW])
    findManyDecisionSnapshot.mockResolvedValue([])
  })

  it('lists the league’s synced completed trades first, built for the viewer’s provider account', async () => {
    const { status, body } = await panel('espn')
    expect(status).toBe(200)
    expect(body.historyTrades[0]).toMatchObject({ id: 'espn:tx1', status: 'completed_on_espn' })
    expect(buildProviderCompletedHistory).toHaveBeenCalledWith(expect.objectContaining({
      leagueId: 'l-1', userId: 'u1', platform: 'espn', platformLeagueId: '123456', sport: 'NFL', viewerPlatformUserId: 'espn-user-7',
    }))
  })

  it('🛑 a native league never asks — its history is AllFantasy’s own', async () => {
    const { body } = await panel('manual', null)
    expect(buildProviderCompletedHistory).not.toHaveBeenCalled()
    expect(body.historyTrades.some((t: { id: string }) => t.id === 'espn:tx1')).toBe(false)
  })

  /*
   * Both letters on a finished trade (2026-12-23). The league page's Trade history drew none: a finished row
   * carried one grade read from the reader's side and no `dealGrades`, the shape every trade screen draws.
   */
  it('sends both teams’ letters on a finished platform trade, from the one grade the row carries', async () => {
    const grade = { graded: true, letter: 'B', partnerLetter: 'D', percentDiff: 14, label: 'Slightly favors you', giveValue: 900, getValue: 1200, basis: 'Dynasty · 12 teams' }
    buildProviderCompletedHistory.mockResolvedValue([{ ...PROVIDER_ROW, leagueGrade: grade, leagueGradeSide: 'viewer', viewerIsParticipant: true }])
    const { body } = await panel('espn')
    const row = body.historyTrades.find((t: { id: string }) => t.id === 'espn:tx1')
    expect(row.dealGrades.teams.map((t: { rosterId: string; grade: { letter: string; giveValue: number; getValue: number } }) => [t.rosterId, t.grade.letter, t.grade.giveValue, t.grade.getValue]))
      .toEqual([['you', 'B', 900, 1200], ['them', 'D', 1200, 900]])
    // The reader is in every saved platform trade, so the reasons for their letter ride along (none here: no standings note).
    expect(row.dealGrades.why).toEqual([])
  })

  it('leaves a finished trade with no grade as it came: no letters are made up', async () => {
    const { body } = await panel('espn')
    expect(body.historyTrades.find((t: { id: string }) => t.id === 'espn:tx1')).not.toHaveProperty('dealGrades')
  })

  it('sends the letters saved when an AllFantasy trade was accepted, one for each team', async () => {
    const saved = (rosterId: string, letter: string, valueGiven: number, valueReceived: number) => ({ rosterId, grade: letter, reason: 'saved', valueGiven, valueReceived })
    findManyDecisionSnapshot.mockResolvedValue([{
      tradeId: 't-done', completeness: 'complete', policyVersion: 'v1', format: 'redraft', capturedAt: new Date('2026-09-02T00:00:00Z'),
      evidence: {}, readiness: {}, outcomeSimulation: {}, assetContext: {},
      decisionResult: { participants: [saved('r1', 'B', 900, 1200), saved('r2', 'C', 1200, 900)] },
    }])
    const { body } = await panel('manual', null)
    const row = body.historyTrades.find((t: { id: string }) => t.id === 't-done')
    expect(row.dealGrades.teams.map((t: { rosterId: string; grade: { letter: string } }) => [t.rosterId, t.grade.letter])).toEqual([['r1', 'B'], ['r2', 'C']])
    // The same ids the row names its two teams by, so each letter is drawn beside its own team.
    expect(row.participantSides.map((s: { rosterId: string }) => s.rosterId)).toEqual(['r1', 'r2'])
  })

  it('shows no letters on an AllFantasy trade whose saved receipt is missing a team', async () => {
    findManyDecisionSnapshot.mockResolvedValue([{
      tradeId: 't-done', completeness: 'partial', policyVersion: 'v1', format: 'redraft', capturedAt: new Date('2026-09-02T00:00:00Z'),
      evidence: {}, readiness: {}, outcomeSimulation: {}, assetContext: {},
      decisionResult: { participants: [{ rosterId: 'r1', grade: 'B', reason: 'saved', valueGiven: 900, valueReceived: 1200 }] },
    }])
    const { body } = await panel('manual', null)
    expect(body.historyTrades.find((t: { id: string }) => t.id === 't-done').dealGrades).toBeNull()
  })

  it('a failed provider read costs that list, never the panel', async () => {
    buildProviderCompletedHistory.mockRejectedValue(new Error('db down'))
    const { status, body } = await panel('mfl')
    expect(status).toBe(200)
    expect(body.historyTrades.some((t: { id: string }) => t.id === 'espn:tx1')).toBe(false)
  })
})
