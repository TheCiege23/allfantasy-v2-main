/**
 * Both teams' letters on a finished trade (`lib/trades/finishedDealGrades.ts`).
 *
 * Until 2026-12-23 the league page's Trade history drew no letter: its rows carried one grade read from the reader's
 * side and no `dealGrades`. Pinned here: the letters are that grade re-shaped (never a second grading), the reasons
 * ride only for the team they explain, and saved letters are all or nothing.
 */
import { describe, expect, it } from 'vitest'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import { lacksLetters, savedDealGrades, twoTeamDealGrades, withFinishedLetters } from '@/lib/trades/finishedDealGrades'
import type { DealGrades } from '@/lib/trades/teamGrades'

/** A grade read from the team that gave 900 to get 1,200. */
const graded = {
  graded: true, letter: 'B', partnerLetter: 'D', percentDiff: 14, label: 'Slightly favors you',
  giveValue: 900, getValue: 1200, basis: 'Dynasty · 12 teams',
  standingNotes: { you: 'You’re contending (2nd of 12), so this season’s points count 25% more for you.' },
} as unknown as TradeGradeView
const withheld = { graded: false, reason: 'No league value for Ben Roethlisberger.', basis: null } as TradeGradeView

describe('both letters, from the one grade a finished trade carries', () => {
  it('files the grade under `you`, and the same grade read by the other team under `them`', () => {
    const deal = twoTeamDealGrades(graded, { detail: false, readerIsYou: true })!
    expect(deal.teams.map((t) => t.rosterId)).toEqual(['you', 'them'])
    const [you, them] = deal.teams.map((t) => t.grade)
    expect(you).toMatchObject({ graded: true, letter: 'B', partnerLetter: 'D', giveValue: 900, getValue: 1200 })
    // The other team gave what `you` got: its own letter first, and the values the other way round.
    expect(them).toMatchObject({ graded: true, letter: 'D', partnerLetter: 'B', giveValue: 1200, getValue: 900 })
  })

  it('says why only to the team the reasons explain', () => {
    expect(twoTeamDealGrades(graded, { detail: false, readerIsYou: true })!.why).toEqual([
      { parts: ['You’re contending (2nd of 12), so this season’s points count 25% more for you.'] },
    ])
    // A reader watching two other teams is told the letters, never "you're contending".
    expect(twoTeamDealGrades(graded, { detail: false, readerIsYou: false })).not.toHaveProperty('why')
  })

  it('keeps a withheld grade as its reason, for both teams, with no letter', () => {
    const deal = twoTeamDealGrades(withheld, { detail: true, readerIsYou: true })!
    expect(deal.teams.map((t) => t.grade)).toEqual([
      { graded: false, reason: 'No league value for Ben Roethlisberger.' },
      { graded: false, reason: 'No league value for Ben Roethlisberger.' },
    ])
  })

  it('has nothing to show for a row with no grade', () => {
    expect(twoTeamDealGrades(null, { detail: true, readerIsYou: true })).toBeNull()
  })
})

describe('which finished rows get letters', () => {
  type Row = { id: string; leagueGrade?: TradeGradeView | null; leagueGradeSide?: 'viewer' | 'proposer'; dealGrades?: DealGrades | null; mine?: boolean }
  const row = (o: Omit<Row, 'id'>): Row => ({ id: 't', ...o })

  it('adds them to a row graded from the reader’s side, and leaves every other row as it came', () => {
    const fromReader = row({ leagueGrade: graded, leagueGradeSide: 'viewer' as const })
    const fromProposer = row({ leagueGrade: graded, leagueGradeSide: 'proposer' as const })
    const ungraded = row({})
    const already = row({ leagueGrade: graded, leagueGradeSide: 'viewer' as const, dealGrades: { teams: [] } })
    expect([fromReader, fromProposer, ungraded, already].map(lacksLetters)).toEqual([true, false, false, false])

    const out = withFinishedLetters([fromReader, fromProposer, ungraded, already], false)
    expect(out[0]!.dealGrades?.teams.map((t) => t.grade.graded && t.grade.letter)).toEqual(['B', 'D'])
    // A proposer-side grade names real rosters, not `you` and `them`: filing it here would swap the two letters.
    expect(out[1]).toBe(fromProposer)
    expect(out[2]).toBe(ungraded)
    expect(out[3]).toBe(already)
  })

  it('asks, row by row, whether the reader is the first team', () => {
    const mine = row({ leagueGrade: graded, leagueGradeSide: 'viewer' as const, mine: true })
    const theirs = row({ leagueGrade: graded, leagueGradeSide: 'viewer' as const, mine: false })
    const [a, b] = withFinishedLetters([mine, theirs], false, (r) => r.mine === true)
    expect(a!.dealGrades?.why?.length).toBe(1)
    expect(b!.dealGrades).not.toHaveProperty('why')
  })
})

describe('the letters saved when an AllFantasy trade was accepted', () => {
  const saved = (rosterId: string, grade: string | null, valueGiven: number | null = 100, valueReceived: number | null = 120) => ({ rosterId, grade, valueGiven, valueReceived })

  it('gives each team its own saved letter and values', () => {
    const deal = savedDealGrades([saved('r1', 'B', 900, 1200), saved('r2', 'C', 1200, 900)], ['r1', 'r2'])!
    expect(deal.teams).toEqual([
      { rosterId: 'r1', grade: { graded: true, letter: 'B', partnerLetter: 'C', label: '', giveValue: 900, getValue: 1200 } },
      { rosterId: 'r2', grade: { graded: true, letter: 'C', partnerLetter: 'B', label: '', giveValue: 1200, getValue: 900 } },
    ])
  })

  it('shows none when any team’s letter is missing or is not a letter', () => {
    expect(savedDealGrades([saved('r1', 'B'), saved('r2', null)], ['r1', 'r2'])).toBeNull()
    expect(savedDealGrades([saved('r1', 'B')], ['r1', 'r2'])).toBeNull()
    expect(savedDealGrades([saved('r1', 'B'), saved('r2', 'Fair')], ['r1', 'r2'])).toBeNull()
    expect(savedDealGrades(null, ['r1', 'r2'])).toBeNull()
    expect(savedDealGrades([], ['r1', 'r2'])).toBeNull()
  })

  it('covers a three-team trade, one letter each', () => {
    const deal = savedDealGrades([saved('r1', 'A'), saved('r2', 'C'), saved('r3', 'D')], ['r1', 'r2', 'r3'])!
    expect(deal.teams.map((t) => [t.rosterId, t.grade.graded && t.grade.letter])).toEqual([['r1', 'A'], ['r2', 'C'], ['r3', 'D']])
  })

  it('reads a value the receipt did not save as not known, never as a made-up number', () => {
    const deal = savedDealGrades([saved('r1', 'B', null, null), saved('r2', 'C', null, null)], ['r1', 'r2'])!
    expect(deal.teams[0]!.grade).toMatchObject({ giveValue: 0, getValue: 0 })
  })
})
