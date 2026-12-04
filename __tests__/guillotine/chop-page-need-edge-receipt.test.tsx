// @vitest-environment jsdom
/**
 * The Chop page (2026-12-02): "What you need", the games-left edge in a daily sport, and the receipt for a week
 * already chopped (lib/guillotine/survivalBoardModel.ts, lib/guillotine/chopReceipt.ts,
 * components/guillotine/GuillySurvivalBoard.tsx).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { boardFromHistoryWeek, boardFromNativeSummary, type NativeBoardSummary } from '@/lib/guillotine/survivalBoardModel'
import { buildSurvivalHistory } from '@/lib/guillotine/survivalHistory'
import { buildChopRecords, CORRECTION_EVENT } from '@/lib/guillotine/chopReceipt'
import { GuillySurvivalBoard } from '@/components/guillotine/GuillySurvivalBoard'

afterEach(cleanup)

const tiers = (rows: Array<[string, string, string, number]>) =>
  rows.map(([rosterId, displayName, tier, pointsFromChopZone]) => ({ rosterId, displayName, tier, pointsFromChopZone }))
const out = (playersLeft: number, gamesLeft: number, remainingProjection: number | null) => ({ playersLeft, starters: 9, gamesLeft, remainingProjection, partial: false })

function native(over: Partial<NativeBoardSummary> = {}): NativeBoardSummary {
  return {
    weekOrPeriod: 6,
    myRosterId: 'me',
    dangerTiers: tiers([
      ['a', 'Alpha', 'safe', 40],
      ['me', 'Mine', 'safe', 14.2],
      ['b', 'Bravo', 'danger', 4],
      ['z', 'Zulu', 'chop_zone', 0],
    ]),
    home: { scores: { a: 120, me: 94.2, b: 84, z: 80 } },
    // Projected finishes: Alpha 130, Mine 99.2, Bravo 104, Zulu 98.
    outlook: { a: out(1, 4, 10), me: out(2, 2, 5), b: out(3, 5, 20), z: out(2, 4, 18) },
    ...over,
  }
}

describe('what I need', () => {
  it('is the points still to come that clear the projected chop line, with the chance from the odds', () => {
    const b = boardFromNativeSummary(native())
    expect(b.need).toMatchObject({ cutLine: 98, current: 94.2, required: 3.8, projected: 5, margin: 1.2, playersLeft: 2 })
    expect(b.need!.safePct).toBe(b.me!.safePct)
    expect(b.need!.safePct).not.toBeNull()
  })

  it('with a double chop, the line is the second-lowest projected rival', () => {
    const b = boardFromNativeSummary(native({ chopWatch: { week: 6, chopCount: 2, chopLine: 84 } }))
    expect(b.need?.cutLine).toBe(104)
    expect(b.need?.margin).toBe(-4.8)
  })

  it('is hidden when it cannot be said: no outlook, a roto chop, an immune viewer, a week already chopped', () => {
    expect(boardFromNativeSummary(native({ outlook: null })).need).toBeNull()
    expect(boardFromNativeSummary(native({ outlook: { ...native().outlook!, b: out(3, 5, null) } })).need).toBeNull()
    expect(boardFromNativeSummary(native({ config: { chopScoring: 'roto' } })).need).toBeNull()
    const immune = native({ dangerTiers: native().dangerTiers!.map((t) => (t.rosterId === 'me' ? { ...t, immune: true } : t)) })
    expect(boardFromNativeSummary(immune).need).toBeNull()
    expect(boardFromNativeSummary(native({ myRosterId: null })).need).toBeNull()
  })
})

describe('games-left edge', () => {
  it('in a daily sport, names rivals near the line with more games left than the viewer, most first', () => {
    const b = boardFromNativeSummary(native({ config: { dailyGames: true } }))
    // Alpha has more games too, but is safe: not near the line.
    expect(b.gamesEdge.map((e) => [e.name, e.more])).toEqual([['Bravo', 3], ['Zulu', 2]])
  })

  it('says nothing in a weekly sport', () => {
    expect(boardFromNativeSummary(native()).gamesEdge).toEqual([])
  })
})

/** Week 3: Charlie chopped on 80; corrected afterwards. Week 2 tie broken by season points. */
const history = buildSurvivalHistory({
  scores: [
    { rosterId: 'a', week: 3, points: 120 },
    { rosterId: 'me', week: 3, points: 90 },
    { rosterId: 'b', week: 3, points: 84 },
    { rosterId: 'c', week: 3, points: 80 },
  ],
  chopped: [{ rosterId: 'c', week: 3 }],
  names: { a: 'Alpha', me: 'Mine', b: 'Bravo', c: 'Charlie' },
  closeCallMargin: 10,
})
const CHOP_AT = '2026-10-06T13:02:00.000Z'

describe('chop records (what the chop stored)', () => {
  const states = [{ rosterId: 'c', choppedInPeriod: 3, choppedAt: CHOP_AT }]

  it('takes the tiebreak from the chop event at the chop, not last season’s week 3 or a later recovery', () => {
    const [rec] = buildChopRecords({
      season: 2026,
      states,
      events: [
        { eventType: 'chop', createdAt: '2025-10-07T13:00:00Z', metadata: { weekOrPeriod: 3, choppedRosterIds: ['c'], tiebreakStepUsed: 'random' } },
        { eventType: 'chop', createdAt: '2026-10-06T13:02:04Z', metadata: { weekOrPeriod: 3, choppedRosterIds: ['c'], tiebreakStepUsed: 'season_points', commissionerOverride: false } },
        { eventType: 'chop', createdAt: '2026-10-06T19:00:00Z', metadata: { weekOrPeriod: 3, choppedRosterIds: ['c'], tiebreakStepUsed: null } },
      ],
    })
    expect(rec).toMatchObject({ week: 3, ranAt: CHOP_AT, tiebreakStepUsed: 'season_points', commissionerDecided: false })
  })

  it('stores nothing it was not given: no matching event = no tiebreak, no corrections', () => {
    const [rec] = buildChopRecords({ season: 2026, states, events: [] })
    expect(rec).toMatchObject({ tiebreakStepUsed: null, corrections: [], correctedAt: null, chopDisputed: false })
  })

  it('merges corrections after the chop (first before, last after), ignoring another season and other weeks', () => {
    const [rec] = buildChopRecords({
      season: 2026,
      states,
      events: [
        { eventType: CORRECTION_EVENT, createdAt: '2026-10-07T10:00:00Z', metadata: { season: 2026, week: 3, changes: [{ engineRosterId: 'b', before: 82, after: 84 }] } },
        { eventType: CORRECTION_EVENT, createdAt: '2026-10-08T10:00:00Z', metadata: { season: 2026, week: 3, changes: [{ engineRosterId: 'b', before: 84, after: 84.5 }], chopDisputed: true, wouldHaveChoppedRosterIds: ['b'] } },
        { eventType: CORRECTION_EVENT, createdAt: '2026-10-08T10:00:00Z', metadata: { season: 2025, week: 3, changes: [{ engineRosterId: 'a', before: 1, after: 2 }] } },
        { eventType: CORRECTION_EVENT, createdAt: '2026-10-08T10:00:00Z', metadata: { season: 2026, week: 2, changes: [{ engineRosterId: 'a', before: 1, after: 2 }] } },
      ],
    })
    expect(rec.corrections).toEqual([{ rosterId: 'b', before: 82, after: 84.5 }])
    expect(rec.correctedAt).toBe('2026-10-08T10:00:00.000Z')
    expect(rec).toMatchObject({ chopDisputed: true, wouldHaveChoppedRosterIds: ['b'] })
  })

  it('reads the event type the correction handler writes', () => {
    expect(readFileSync('lib/guillotine/statCorrectionHandler.ts', 'utf8')).toContain(`GUILLOTINE_STAT_CORRECTION_EVENT = '${CORRECTION_EVENT}'`)
  })
})

describe('chop receipt (a replayed week)', () => {
  const records = buildChopRecords({
    season: 2026,
    states: [{ rosterId: 'c', choppedInPeriod: 3, choppedAt: CHOP_AT }],
    events: [
      { eventType: 'chop', createdAt: CHOP_AT, metadata: { weekOrPeriod: 3, choppedRosterIds: ['c'], tiebreakStepUsed: 'previous_period' } },
      { eventType: CORRECTION_EVENT, createdAt: '2026-10-08T10:00:00Z', metadata: { season: 2026, week: 3, changes: [{ engineRosterId: 'b', before: 82, after: 84 }] } },
    ],
  })

  it('lists the bottom scores lowest last, the line, the tiebreak in the league’s words, corrections and the time', () => {
    const b = boardFromHistoryWeek(history, 3, { myRosterId: 'me', records, periodWeeks: 2 })!
    expect(b.receipt).toMatchObject({
      week: 3,
      chopLine: 80,
      tiebreak: 'Lower score last period is chopped',
      ranAt: CHOP_AT,
      corrections: [{ rosterId: 'b', name: 'Bravo', before: 82, after: 84 }],
      wouldHaveChopped: [],
    })
    expect(b.receipt!.bottom.map((r) => [r.name, r.points, r.chopped])).toEqual([['Mine', 90, false], ['Bravo', 84, false], ['Charlie', 80, true]])
    // A replayed week is final: nothing to project.
    expect(b.need).toBeNull()
  })

  it('without a stored record keeps only the scores and the line', () => {
    const b = boardFromHistoryWeek(history, 3, { myRosterId: 'me' })!
    expect(b.receipt).toMatchObject({ chopLine: 80, tiebreak: null, ranAt: null, corrections: [] })
  })

  it('the live week has no receipt', () => {
    expect(boardFromNativeSummary(native()).receipt).toBeNull()
  })
})

describe('render', () => {
  it('draws "What you need" with the chance, and the games-left edge', () => {
    render(<GuillySurvivalBoard board={boardFromNativeSummary(native({ config: { dailyGames: true } }))} />)
    const card = screen.getByTestId('gsb-need')
    expect(within(card).getByTestId('gsb-need-line').textContent).toBe('3.8 pts from your 2 players left to clear the line.')
    expect(within(card).getByText('Projected chop line 98.0')).toBeTruthy()
    expect(within(card).getByTestId('gsb-need-margin').textContent).toContain('Projected to clear by1.2')
    expect(within(card).getByTestId('gsb-need-odds').textContent).toMatch(/Chance you do\d+%/)
    expect(screen.getByTestId('gsb-edge-b').textContent).toContain('Bravo has 3 more games left than you')
  })

  it('draws neither without an outlook', () => {
    render(<GuillySurvivalBoard board={boardFromNativeSummary(native({ outlook: null }))} />)
    expect(screen.queryByTestId('gsb-need')).toBeNull()
  })

  it('draws the receipt for a replayed week, and omits what was not stored', () => {
    const records = buildChopRecords({
      season: 2026,
      states: [{ rosterId: 'c', choppedInPeriod: 3, choppedAt: CHOP_AT }],
      events: [
        { eventType: 'chop', createdAt: CHOP_AT, metadata: { weekOrPeriod: 3, choppedRosterIds: ['c'], tiebreakStepUsed: 'season_points' } },
        { eventType: CORRECTION_EVENT, createdAt: '2026-10-08T10:00:00Z', metadata: { season: 2026, week: 3, changes: [{ engineRosterId: 'b', before: 82, after: 84 }], chopDisputed: true, wouldHaveChoppedRosterIds: ['b'] } },
      ],
    })
    render(<GuillySurvivalBoard board={boardFromHistoryWeek(history, 3, { myRosterId: 'me', records })} />)
    const r = screen.getByTestId('gsb-receipt')
    expect(within(r).getByTestId('gsb-receipt-c').textContent).toContain('80.0')
    expect(within(r).getByTestId('gsb-receipt-line').textContent).toBe('80.0')
    expect(within(r).getByTestId('gsb-receipt-tiebreak').textContent).toContain('Fewer season points is chopped')
    expect(within(r).getByTestId('gsb-receipt-ran').textContent).toContain('Tue, Oct 6, 9:02 AM ET')
    expect(within(r).getByTestId('gsb-receipt-corrections').textContent).toContain('82.0 → 84.0')
    expect(within(r).getByTestId('gsb-receipt-corrections').textContent).toContain('would have chopped Bravo. The chop stands.')
    cleanup()
    render(<GuillySurvivalBoard board={boardFromHistoryWeek(history, 3, { myRosterId: 'me' })} />)
    expect(screen.getByTestId('gsb-receipt')).toBeTruthy()
    expect(screen.queryByTestId('gsb-receipt-tiebreak')).toBeNull()
    expect(screen.queryByTestId('gsb-receipt-ran')).toBeNull()
    expect(screen.queryByTestId('gsb-receipt-corrections')).toBeNull()
  })
})
