import { describe, expect, it } from 'vitest'

import { buildPendingTradeOfferEmail, buildTradeGradeEmail } from '@/lib/trade-intel/tradeGradeEmail'
import { offerTradeCard } from '@/lib/trade-intel/tradePushCard'
import { multiTeamFairness, type MultiTeamTradeGrade } from '@/lib/decision-os/trade/multiTeamTradeGrade'
import type { TradeGradeView } from '@/lib/decision-os/trade/tradeGrade'
import type { GradeLetter } from '@/lib/trade-intel/gradeScale'
import type { GradedTrade, TradeAsset, TradeSideGrade } from '@/lib/trade-intel/sleeperTradeGradeService'

/*
 * A 3, 4 or 5 team trade's emails (2026-12-03). Before this the completed-trade email printed no grade at all
 * for more than two teams. Now each team has one short line (name and letter) and the deal has one fairness
 * read. A team whose grade is withheld has its name and no letter, and nothing says why.
 */

const NEVER_SAYS_UNGRADED = /not graded|no grade|could ?n[o’']t (be )?(grade|load)|couldn’t|only grade|cannot be priced|not able to grade/i
const URL = 'https://www.allfantasy.ai/core/trades?league=row-1&trade=tx'

function player(name: string): TradeAsset {
  return { playerId: name, name, position: 'WR', pointsBySeason: {}, creditedBySeason: {}, departed: null, gamesMissedBySeason: {} }
}

/** Team i receives Player i and sends Player i+1 (a ring), so every team both gives and gets. */
function ringTrade(n: number): GradedTrade {
  const sides: TradeSideGrade[] = Array.from({ length: n }, (_, i) => ({
    rosterId: i + 1,
    ownerId: `u${i + 1}`,
    managerName: `manager${i + 1}`,
    teamName: `Team ${i + 1}`,
    avatar: null,
    playersIn: [player(`Player ${i + 1}`)],
    playersOut: [player(`Player ${((i + 1) % n) + 1}`)],
    picksIn: [],
    picksOut: [],
    madePlayoffs: null,
    seasonNets: [{ season: '2026', net: 0, partial: true }],
    cumulativeNet: 0,
    initialGrade: 'C',
    currentGrade: 'C',
    trend: 'steady',
  }))
  return { id: 'league:tx', season: '2026', week: 3, createdIso: '2026-09-20T01:31:00.000Z', multiTeam: n > 2, tie: false, sides, hasPendingPicks: false }
}

function teamGrade(letter: GradeLetter, percentDiff: number, name: string): TradeGradeView {
  return {
    graded: true,
    letter,
    partnerLetter: letter,
    percentDiff,
    label: 'x',
    sideAdvantage: 'even',
    action: 'consider',
    recommendation: 'x',
    giveValue: 1000,
    getValue: 1000 + percentDiff * 10,
    giveMarket: 1000,
    getMarket: 1000 + percentDiff * 10,
    basis: 'Dynasty · 12 teams',
    scoringApplied: true,
    needApplied: false,
    needGap: null,
    lines: [
      { side: 'give', name: 'out', marketValue: 1000, leagueValue: 1000 },
      { side: 'get', name, marketValue: 1000 + percentDiff * 10, leagueValue: 1000 + percentDiff * 10 },
    ],
    moves: [],
  } as TradeGradeView
}

const WITHHELD: TradeGradeView = { graded: false, reason: 'Player 3 could not be found, so this deal is not graded.', basis: null }

function grades(letters: Array<[GradeLetter, number] | null>): MultiTeamTradeGrade {
  const teams = letters.map((l, i) => ({ rosterId: String(i + 1), grade: l ? teamGrade(l[0], l[1], `Player ${i + 1}`) : WITHHELD }))
  return { teams, fairness: multiTeamFairness(teams) }
}

describe('completed-trade email, 3 to 5 teams', () => {
  it('3 teams: one line per team with its letter, the fairness read, and a short subject from the reader', () => {
    const t = ringTrade(3)
    const g = grades([['B', 15], ['C', 0], ['D', -14]])
    const { subject, html } = buildTradeGradeEmail({ leagueName: 'L', trade: t, ledgerUrl: URL, grade: null, teamGrades: g, viewerOwnerId: 'u1' })
    expect(subject).toBe('3-team trade in L: Team 1 got a B')
    expect(subject).not.toContain('—')
    expect(html).toContain('Grades')
    for (const name of ['Team 1', 'Team 2', 'Team 3']) expect(html).toContain(name)
    expect(html).toContain('Favors 1 team, costs 1 team')
    // Each letter is a chip in the list.
    for (const letter of ['B', 'C', 'D']) expect(html).toMatch(new RegExp(`font-weight:800;text-align:center">${letter}</div>`))
    // The value the grade gave each received player is printed beside it.
    expect(html).toContain('1,150')
    expect(html).not.toMatch(NEVER_SAYS_UNGRADED)
  })

  it('4 teams: every team listed; a reader outside the trade gets the fairness read as the subject', () => {
    const t = ringTrade(4)
    const g = grades([['C', 2], ['C', -3], ['C', 0], ['C', 1]])
    const { subject, html } = buildTradeGradeEmail({ leagueName: 'L', trade: t, ledgerUrl: URL, grade: null, teamGrades: g, viewerOwnerId: 'someone-else' })
    expect(subject).toBe('4-team trade in L: Even for all 4 teams')
    for (const name of ['Team 1', 'Team 2', 'Team 3', 'Team 4']) expect(html).toContain(name)
    expect(html).toContain('Even for all 4 teams')
  })

  it('5 teams: all five lines', () => {
    const t = ringTrade(5)
    const g = grades([['A', 30], ['C', 0], ['C', 0], ['C', 0], ['F', -30]])
    const { subject, html } = buildTradeGradeEmail({ leagueName: 'L', trade: t, ledgerUrl: URL, grade: null, teamGrades: g, viewerOwnerId: 'u5' })
    expect(subject).toBe('5-team trade in L: Team 5 got an F')
    for (let i = 1; i <= 5; i++) expect(html).toContain(`Team ${i}`)
    expect(html).toContain('Favors 1 team, costs 1 team')
  })

  it('a withheld team has its name and no letter, and nothing says it could not be graded', () => {
    const t = ringTrade(3)
    const g = grades([['B', 15], ['D', -14], null])
    const { subject, html } = buildTradeGradeEmail({ leagueName: 'L', trade: t, ledgerUrl: URL, grade: null, teamGrades: g, viewerOwnerId: 'u3' })
    // The reader is the withheld team: no letter for them, and the fairness read is incomplete, so the names.
    expect(subject).toBe('3-team trade in L: Player 1, Player 2, Player 3')
    expect(subject).not.toMatch(NEVER_SAYS_UNGRADED)
    expect(html).not.toMatch(NEVER_SAYS_UNGRADED)
    expect(html).not.toContain('could not be found')
    const list = html.slice(html.indexOf('>Grades<'), html.indexOf('Receives'))
    expect(list).toContain('Team 3')
    expect(list).toMatch(/>B<\/div>/)
    expect(list).toMatch(/>D<\/div>/)
    expect(list.match(/text-align:center">[A-F]<\/div>/g)).toHaveLength(2)
  })

  it('no team graded: no grade list at all, just the trade', () => {
    const { html } = buildTradeGradeEmail({ leagueName: 'L', trade: ringTrade(3), ledgerUrl: URL, grade: null, teamGrades: grades([null, null, null]) })
    expect(html).not.toContain('>Grades<')
    expect(html).toContain('Receives')
    expect(html).not.toMatch(NEVER_SAYS_UNGRADED)
  })

  it('a two-team trade ignores team grades and keeps its format', () => {
    const two = ringTrade(2)
    const { subject } = buildTradeGradeEmail({ leagueName: 'L', trade: two, ledgerUrl: URL, grade: null, teamGrades: grades([['B', 15], ['D', -14]]) })
    expect(subject).toMatch(/^Trade completed in L — /)
  })
})

describe('offer email and push card, 3+ teams', () => {
  const asset = (name: string) => ({ playerId: name, playerName: name, position: 'WR', team: 'KC', isPick: false, faabAmount: null }) as never
  const g = teamGrade('B', 15, 'Player 1')

  it('lists every team with its letter and the fairness read; short subject', () => {
    const { subject, html } = buildPendingTradeOfferEmail({
      leagueName: 'L', proposerName: 'Bo', youGet: [asset('Player 1')], youGive: [asset('Player 2')],
      reviewUrl: URL, grade: g, baseUrl: 'https://af.test',
      teamGrades: { teams: [{ name: 'Mine', letter: 'B', isViewer: true }, { name: 'Theirs', letter: 'C', isViewer: false }, { name: 'Third', letter: null, isViewer: false }], fairnessLabel: null },
    })
    expect(subject).toBe('3-team trade offer in L: a B for you')
    for (const name of ['Mine', 'Theirs', 'Third']) expect(html).toContain(name)
    expect(html).not.toMatch(NEVER_SAYS_UNGRADED)
  })

  it('the two-team offer subject is unchanged', () => {
    const { subject } = buildPendingTradeOfferEmail({ leagueName: 'L', proposerName: 'Bo', youGet: [asset('A')], youGive: [asset('B')], reviewUrl: URL, grade: g, baseUrl: 'https://af.test' })
    expect(subject).toBe('Trade offer in L — B for you: you get A for B')
  })

  it('the push card leaves the mirror letter off a multi-team offer', () => {
    const card = offerTradeCard({ leagueName: 'L', proposerName: 'Bo', youGet: [], youGive: [], grade: g, isNfl: true, teamCount: 3 })
    expect(card.sides[0].letter).toBe('B')
    expect(card.sides[1].letter).toBeNull()
    const two = offerTradeCard({ leagueName: 'L', proposerName: 'Bo', youGet: [], youGive: [], grade: g, isNfl: true })
    expect(two.sides[1].letter).toBe('B')
  })
})
