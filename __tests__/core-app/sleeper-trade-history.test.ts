import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GradedTrade, TradeGradesPayload, TradeSideGrade } from '@/lib/trade-intel/sleeperTradeGradeService'
import type { TradeExpectation } from '@/lib/trade-intel/tradeExpectation'
const mocks = vi.hoisted(() => ({ grades: vi.fn(), feed: vi.fn(), expectation: vi.fn(), archive: vi.fn(), oneGrade: vi.fn() }))
vi.mock('@/lib/trade-intel/sleeperTradeGradeService', () => ({ getTradeGrades: mocks.grades }))
vi.mock('@/lib/trade-intel/sleeperTradeSync', () => ({ currentTradeIds: mocks.feed }))
vi.mock('@/lib/import-os/collector/archiveFeedTrades', () => ({ archiveCompletedFeedTrades: mocks.archive }))
vi.mock('@/lib/trade-intel/tradeExpectationLoader', () => ({ loadTradeExpectation: mocks.expectation, tradeExpectationShared: () => ({ memo: new Map() }) }))
// The graded-history cache always misses here, so every test below grades; it has its own suite.
vi.mock('@/lib/core-app/tradeHistoryGradeCache', () => ({ readTradeHistoryGrades: async () => null, writeTradeHistoryGrades: async () => undefined }))
vi.mock('@/lib/decision-os/trade/completedTradeGrade', () => ({ oneGradeForCompletedTrade: mocks.oneGrade }))
import { getReconciledTradeGrades, getSleeperTradeHistory, toTradeRecord } from '@/lib/core-app/sleeperTradeHistory'
import { realizedNet } from '@/lib/core-app/tradesLeagueGuide'

const player = { playerId: 'bateman', name: 'Rashod Bateman', position: 'WR', pointsBySeason: {}, creditedBySeason: {}, departed: null, gamesMissedBySeason: {} }
const pick = { season: '2027', round: 2, originalRosterId: 2, label: '2027 round 2', resolved: null, pending: true, rerouted: false }
const side = (rosterId: number): TradeSideGrade => ({ rosterId, ownerId: `owner-${rosterId}`, managerName: `Manager ${rosterId}`, teamName: null, avatar: null, playersIn: [], playersOut: [], picksIn: [], picksOut: [], madePlayoffs: null, seasonNets: [], cumulativeNet: 0, initialGrade: 'C', currentGrade: 'C', trend: 'steady' })
const trade = (): GradedTrade => ({ id: 'league:tx', season: '2026', week: 2, createdIso: '2026-09-19T00:00:00Z', multiTeam: false, tie: true, hasPendingPicks: true, sides: [
  { ...side(1), playersIn: [player], picksIn: [pick] },
  { ...side(2), playersOut: [player], picksOut: [pick] },
] })
const payload = (trades: GradedTrade[]): TradeGradesPayload => ({ version: 2, fetchedAt: '2026-09-19T00:00:00Z', staleAsOf: null, sleeperLeagueId: 'league', seasonsScanned: ['2026'], currentSeasonPartial: true, gradeScale: { description: '', thresholds: [], tieBand: 0 }, contextNotes: [], trades, missing: [] })

describe('Sleeper trades shown in the app', () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.expectation.mockResolvedValue(null); mocks.oneGrade.mockResolvedValue(null);mocks.archive.mockResolvedValue({ written: 0, trades: 0 }); mocks.feed.mockResolvedValue([{ id: 'tx', status: 'complete' }]) })
  /*
   * 🛑 THE ARCHIVE WAITED HOURS FOR A SYNC LANE (2026-09-25). The moment this read notices a completed
   * trade the ledger lacks is the moment the archive lacks it too, so it is written from this feed.
   */
  it('writes the archive from the same feed when it finds a completed trade the ledger lacked', async () => {
    mocks.grades.mockResolvedValueOnce(payload([])).mockResolvedValueOnce(payload([trade()]))
    await getReconciledTradeGrades('league')
    expect(mocks.archive).toHaveBeenCalledTimes(1)
    expect(mocks.archive).toHaveBeenCalledWith({ sleeperLeagueId: 'league', feed: [{ id: 'tx', status: 'complete' }] })
  })
  it('writes nothing when the ledger already has every completed trade, or only a request is new', async () => {
    mocks.grades.mockResolvedValue(payload([trade()]))
    await getReconciledTradeGrades('league')
    mocks.feed.mockResolvedValue([{ id: 'tx', status: 'complete' }, { id: 'request', status: 'pending' }])
    await getReconciledTradeGrades('league')
    expect(mocks.archive).not.toHaveBeenCalled()
  })
  it('a failed archive write never costs the read that noticed the trade', async () => {
    mocks.archive.mockRejectedValue(new Error('db down'))
    mocks.grades.mockResolvedValueOnce(payload([])).mockResolvedValueOnce(payload([trade()]))
    const result = await getReconciledTradeGrades('league')
    expect(result.refreshed).toBe(true)
    expect(result.grades?.trades).toHaveLength(1)
  })
  it('takes counts, picks and viewer direction from the same trade as the email', () => {
    const result = toTradeRecord(trade(), 'owner-2', null)
    expect(result).toMatchObject({ playersIn: 0, playersOut: 1, picks: 1, yourSide: 'in' })
    expect(result.players[0]).toMatchObject({ received: [{ name: 'Rashod Bateman' }], picks: ['2027 round 2'], isYou: false, grade: null })
    expect(result.players[1].isYou).toBe(true)
  })
  it('uses the email projection per roster and never exposes a zero-signal C', () => {
    const expectation = { sides: [{ rosterId: 1, projected: { letter: 'A', valueEdge: 0.41, productionDisagrees: true } }, { rosterId: 2, projected: { letter: 'F', valueEdge: -0.41 } }] } as TradeExpectation
    const result = toTradeRecord(trade(), null, expectation)
    expect(result.players.map((s) => s.grade)).toEqual(['A', 'F'])
    expect(result.players[0].gradeNote).toContain('production points the other way')
    expect(toTradeRecord(trade(), null, null).players.map((s) => s.grade)).toEqual([null, null])
  })
  /*
   * 2026-12-30: a player sent for next year's picks read "F" as soon as he scored, with the picks counted as nothing.
   */
  const scored = (over: Partial<typeof pick>): GradedTrade => {
    const t = trade()
    const hero = { ...player, creditedBySeason: { '2026': 180 } }
    const moved = { ...pick, ...over }
    const nets = (net: number) => [{ season: '2026', net, partial: true }] as never
    t.sides = [
      { ...side(1), playersIn: [hero], picksOut: [moved], seasonNets: nets(180), cumulativeNet: 180, currentGrade: 'A' },
      { ...side(2), playersOut: [hero], picksIn: [moved], seasonNets: nets(-180), cumulativeNet: -180, currentGrade: 'F' },
    ]
    return t
  }
  it('🛑 gives no result letter while a pick in the trade is unused, and keeps the points so far', () => {
    const sides = toTradeRecord(scored({}), null, null).players
    expect(sides.map((s) => s.grade)).toEqual([null, null])
    expect(sides.map((s) => s.gradeWaitsOnPicks)).toEqual([true, true])
    expect(sides.map((s) => realizedNet(s.gradeNote))).toEqual([180, -180])
  })
  it('gives the letter once the pick is used, or when it was traded on and will never resolve here', () => {
    for (const over of [{ pending: false }, { pending: false, rerouted: true }]) {
      const sides = toTradeRecord(scored(over), null, null).players
      expect(sides.map((s) => s.grade)).toEqual(['A', 'F'])
      expect(sides[0]!.gradeWaitsOnPicks).toBeUndefined()
    }
  })
  it('keeps manager, player and team media on the trade record', () => {
    const withAvatar = trade()
    withAvatar.sides[0]!.avatar = 'avatar-hash'
    const result = toTradeRecord(withAvatar, null, null, new Map([
      ['bateman', {
        playerId: 'bateman', sport: 'nfl', teamAbbr: 'BAL', source: 'db' as const,
        media: { headshotUrl: 'https://images.example/bateman.png', teamLogoUrl: 'https://images.example/bal.png' },
      }],
    ]))
    expect(result.players[0]).toMatchObject({
      avatarUrl: 'https://sleepercdn.com/avatars/thumbs/avatar-hash',
      received: [{ team: 'BAL', headshotUrl: 'https://images.example/bateman.png', teamLogoUrl: 'https://images.example/bal.png' }],
    })
  })
  it('refreshes a cached ledger when the live feed has a newer completed trade', async () => {
    mocks.grades.mockResolvedValueOnce(payload([])).mockResolvedValueOnce(payload([trade()]))
    const result = await getSleeperTradeHistory('league', 'owner-1')
    expect(mocks.grades).toHaveBeenLastCalledWith('league', { force: true })
    expect(result?.history[0].transactionId).toBe('league:tx')
  })
  it('does not mistake a pending request for a missing completed ledger row', async () => {
    mocks.feed.mockResolvedValue([{ id: 'request', status: 'pending' }])
    mocks.grades.mockResolvedValue(payload([]))
    const result = await getReconciledTradeGrades('league')
    expect(result.refreshed).toBe(false)
    expect(mocks.grades).toHaveBeenCalledTimes(1)
  })
  /*
   * 🛑 THE VIEWER'S OWN ROW (2026-09-25). One Sleeper league is one AF row per importer, each with its
   * own settings and confirmed league type; grading without naming the row read an arbitrary one.
   */
  it('grades each trade on the viewer’s own copy of the league', async () => {
    mocks.grades.mockResolvedValue(payload([trade()]))
    await getSleeperTradeHistory('league', 'owner-1', { afLeagueId: 'row-mine' })
    // `shared`: the league-scoped reads memoised across the whole history (`tradeExpectationShared`).
    expect(mocks.expectation).toHaveBeenCalledWith('league', expect.objectContaining({ id: 'league:tx' }), expect.objectContaining({ afLeagueId: 'row-mine', shared: expect.any(Object) }))
  })
  /*
   * 🛑 THE ONE GRADE NEVER REACHED THIS HISTORY (2026-09-27), so every archived trade on the Trade
   * Center timeline read "— → —". It is graded on the viewer's own row and carried on the record.
   */
  it('carries THE grade for each trade, graded on the viewer’s own row', async () => {
    const view = { graded: true, letter: 'A', partnerLetter: 'F' }
    mocks.oneGrade.mockResolvedValue(view)
    mocks.grades.mockResolvedValue(payload([trade()]))
    const result = await getSleeperTradeHistory('league', 'owner-1', { afLeagueId: 'row-mine' })
    // Fourth argument: the preloaded frozen originals for the whole history (`frozenCompletedGrade.ts`).
    expect(mocks.oneGrade).toHaveBeenCalledWith('row-mine', expect.objectContaining({ id: 'league:tx' }), expect.any(Number),
      expect.objectContaining({ frozen: expect.any(Map), onFreeze: expect.any(Function) }))
    expect(result?.history[0].leagueGrade).toBe(view)
  })
  it('grades nothing without an AF row, and a failed grade costs the history nothing', async () => {
    mocks.grades.mockResolvedValue(payload([trade()]))
    expect((await getSleeperTradeHistory('league', null))?.history[0].leagueGrade).toBeNull()
    expect(mocks.oneGrade).not.toHaveBeenCalled()
    mocks.oneGrade.mockRejectedValue(new Error('chart down'))
    const result = await getSleeperTradeHistory('league', null, { afLeagueId: 'row-mine' })
    expect(result?.history).toHaveLength(1)
    expect(result?.history[0].leagueGrade).toBeNull()
  })
  it('names the player drafted with a used pick, beside the pick', () => {
    const t = trade()
    t.sides[0]!.picksIn = [{ ...pick, resolved: { name: 'Drafted Rookie' } } as never, pick]
    expect(toTradeRecord(t, null, null).players[0].pickDrafted).toEqual(['Drafted Rookie', null])
  })
  it('lists FAAB a side received after its picks, with no drafted player beside it', () => {
    const t = trade()
    t.sides[0]!.picksIn = [pick]
    t.sides[0]!.faabIn = 35
    const side = toTradeRecord(t, null, null).players[0]
    expect(side.picks?.at(-1)).toBe('$35 FAAB')
    expect(side.pickDrafted).toEqual([null, null])
    // A side with no FAAB (or an old payload without the field) lists only its picks, as before.
    expect(toTradeRecord(trade(), null, null).players[1].picks?.some((p) => p.includes('FAAB'))).toBe(false)
  })
  it('keeps older seasons beyond the 60-trade grade window and deduplicates the ledger', async () => {
    const trades = Array.from({ length: 100 }, (_, i) => ({ ...trade(), id: 'league:' + i }))
    mocks.feed.mockResolvedValue([])
    mocks.grades.mockResolvedValue(payload([...trades, trades[0]]))
    const result = await getSleeperTradeHistory('league', null)
    expect(result?.history).toHaveLength(100)
    expect(result?.history[99].transactionId).toBe('league:99')
  })

  it('uses the notified trade cache without requiring imported transaction facts', async () => {
    mocks.grades.mockResolvedValue(payload([trade()]))
    const result = await getSleeperTradeHistory('league', null)
    expect(result?.history).toHaveLength(1)
    expect(mocks.grades).toHaveBeenCalledTimes(1)
  })
  it('labels an unavailable live feed instead of claiming the history is current', async () => {
    mocks.grades.mockResolvedValue(payload([trade()]))
    mocks.feed.mockResolvedValue(null)
    expect((await getSleeperTradeHistory('league', null))?.notice).toContain('incomplete')
  })
})
