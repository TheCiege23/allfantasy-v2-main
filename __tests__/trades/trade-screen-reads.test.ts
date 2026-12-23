/**
 * What the trade screens read beside the sentence: each player's spot on the roster, one letter per team, how far
 * apart the price is, the pro and college halves, and the reasons.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { gradeParts } from '@/lib/trades/gradeParts'
import { gradeReasons, reasonText, standingReasons } from '@/lib/trades/gradeReasons'
import { groupRoster, isCollegePick } from '@/lib/trades/rosterGroups'
import { rosterSlotReader } from '@/lib/trades/rosterSlots'
import { leaguePriceGap, otherSideOf, pairGrades } from '@/lib/trades/teamGrades'

describe('roster groups', () => {
  it('reads starter, bench, injured reserve and taxi from the lists every import stores', () => {
    const slot = rosterSlotReader({ players: ['1', '2', '3', '4'], starters: ['1'], reserve: ['3'], taxi: ['4'] })
    expect(['1', '2', '3', '4'].map((id) => slot(id))).toEqual(['starter', 'bench', 'ir', 'taxi'])
  })
  it('says nothing when no lineup is on file', () => {
    expect(rosterSlotReader({ players: ['1'] })('1')).toBeNull()
    expect(rosterSlotReader(null)('1')).toBeNull()
  })
  it('puts pro picks before college picks, and never drops a player', () => {
    const groups = groupRoster(
      [{ id: 't', slot: 'taxi' as const }, { id: 's', slot: 'starter' as const }, { id: 'x', slot: null }, { id: 'c', slot: 'college' as const }],
      [{ label: '2027 1st' }, { label: '2027 College 1st' }],
    )
    const keys = groups.map((g) => g.key)
    expect(keys.indexOf('starter')).toBeLessThan(keys.indexOf('taxi'))
    expect(keys.indexOf('proPicks')).toBeLessThan(keys.indexOf('collegePicks'))
    expect(groups.flatMap((g) => (g.kind === 'players' ? g.players : []))).toHaveLength(4)
    expect([isCollegePick({ label: '2027 1st' }), isCollegePick({ label: '2027 1st', college: true })]).toEqual([false, true])
  })
})

const line = (side: 'give' | 'get', name: string, leagueValue: number, extra: object = {}) => ({ side, name, marketValue: leagueValue, leagueValue, ...extra })
const view = (extra: object = {}): TradeGradeView => ({
  graded: true, letter: 'B', partnerLetter: 'C', percentDiff: 12, label: 'x', sideAdvantage: 'you', action: 'accept', recommendation: '',
  giveValue: 4000, getValue: 4500, giveMarket: 4000, getMarket: 4500, basis: '', scoringApplied: true, needApplied: true, needGap: null, lines: [], moves: [], ...extra,
}) as unknown as TradeGradeView

describe('letters', () => {
  const grade = { graded: true as const, letter: 'B' as const, partnerLetter: 'C' as const, label: 'x', giveValue: 4000, getValue: 4500, standingNotes: { you: 'You’re contending.', partner: 'They’re rebuilding.' } }
  it('the other team reads the same grade from its own side', () => {
    expect(otherSideOf(grade)).toMatchObject({ graded: true, letter: 'C', partnerLetter: 'B', giveValue: 4500, getValue: 4000 })
    const none = pairGrades({ graded: false, reason: 'No price.' }, 'a', 'b')
    expect(none.map((t) => t.rosterId)).toEqual(['a', 'b'])
    expect(none.every((t) => !t.grade.graded)).toBe(true)
  })
  it('the price is fair, close or far on the same scale the letters use', () => {
    expect([leaguePriceGap(4410, 4600), leaguePriceGap(4000, 5000), leaguePriceGap(1000, 5000)].map((g) => g?.verdict)).toEqual(['fair', 'close', 'far'])
    expect(leaguePriceGap(0, 4600)).toBeNull()
  })
})

describe('pro and college halves', () => {
  it('splits a deal that holds both, and leaves the FAAB on its own with no letter', () => {
    const parts = gradeParts(view({ lines: [
      line('give', 'Pro Out', 3000), line('get', 'Pro In', 3100),
      line('give', 'College Out', 1000, { valueSource: 'devy_option' }), line('get', 'College In', 2000, { valueSource: 'devy_option' }),
      line('get', '$12 FAAB', 80, { valueSource: 'faab_formula' }),
    ] }))
    expect(parts).toEqual([
      { key: 'pro', giveValue: 3000, getValue: 3100, letter: 'C' },
      { key: 'college', giveValue: 1000, getValue: 2000, letter: 'A' },
      { key: 'faab', giveValue: 0, getValue: 80, letter: null },
    ])
  })
  it('a half only one team sends has no letter, and a deal with one kind has no split', () => {
    const one = gradeParts(view({ lines: [line('give', 'Pro Out', 3000), line('get', 'College In', 2900, { valueSource: 'devy_option' })] }))
    expect(one.map((p) => p.letter)).toEqual([null, null])
    expect(gradeParts(view({ lines: [line('give', 'A', 1), line('get', 'B', 1)] }))).toEqual([])
    expect(gradeParts({ graded: false, reason: 'No price.', basis: null } as unknown as TradeGradeView)).toEqual([])
  })
  it('separate standings use each division’s own totals', () => {
    const parts = gradeParts(view({ divisionImpacts: [{ division: 'Campus', giveValue: 10, getValue: 10 }, { division: 'Canton', giveValue: 100, getValue: 50 }] }))
    expect(parts).toEqual([{ key: 'pro', giveValue: 100, getValue: 50, letter: 'F' }, { key: 'college', giveValue: 10, getValue: 10, letter: 'C' }])
  })
})

describe('reasons', () => {
  const rosterFit = { giveValue: 1, getValue: 1, percentDiff: 0, moves: [
    { side: 'get', name: 'Small', base: 100, leagueValue: 110, reasons: ['a small reason'] },
    { side: 'get', name: 'Derrick Henry', base: 3250, leagueValue: 3900, reasons: ['you start 2 RB and carry only 1 more', 'he is a starter now'] },
    { side: 'give', name: 'Quiet', base: 1, leagueValue: 900, reasons: [] },
  ] }
  const standingNotes = { you: 'You’re contending.', partner: 'They’re rebuilding.' }
  it('puts the biggest change first, keeps the standings, and stops at three', () => {
    const reasons = gradeReasons(view({ rosterFit, standingNotes }), { detail: true })
    expect(reasons).toHaveLength(3)
    expect(reasons[0]!.name).toBe('Derrick Henry')
    expect(reasons.some((r) => r.name === 'Quiet')).toBe(false)
    expect(reasons.map((r) => reasonText(r)).join(' ')).toContain('You’re contending.')
  })
  it('without trade depth only the standings are said', () => {
    const free = gradeReasons(view({ rosterFit, standingNotes }), { detail: false })
    expect(free).toEqual([{ parts: ['You’re contending.'] }, { parts: ['They’re rebuilding.'] }])
    expect([gradeReasons(null, { detail: true }), standingReasons({ graded: false })]).toEqual([[], []])
  })
  it('each part is put in the reader’s language before the sentence is joined', () => {
    const text = reasonText({ parts: ['one', 'two'] }, (t) => ({ one: 'uno', two: 'dos' })[t] ?? t)
    expect(text.toLowerCase()).toContain('uno')
    expect(text).toContain('dos')
  })
})
