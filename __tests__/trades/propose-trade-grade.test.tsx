/**
 * "Propose a Trade" shows THE grade (2026-09-28): on each suggested package (in place of the
 * suggester's own "N% value match") and on the deal as composed, before it is sent.
 */
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

const h = vi.hoisted(() => ({
  session: vi.fn(),
  member: vi.fn(),
  createGrader: vi.fn(),
  gradeDeal: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: h.member }))
vi.mock('@/lib/decision-os/trade/leagueTradeGrader', () => ({ createLeagueTradeGrader: h.createGrader, gradeDeal: h.gradeDeal }))

import {
  composerAssetsFromPackage,
  composerGradeInputs,
  gradeProposalPackages,
  suggestionGradeFrom,
} from '@/lib/league-trade-engine/proposalPackageGrades'
import { ComposerGradeLine } from '@/app/league/[leagueId]/tabs/ComposerGradeLine'
import { DealGrade } from '@/components/trades/TradeParts'
import { standingReasons } from '@/lib/trades/gradeReasons'
import { pairGrades } from '@/lib/trades/teamGrades'
import { composerSide, reasonWithoutValueGap } from '@/app/league/[leagueId]/tabs/ProposeTradeModal'
import { POST } from '@/app/api/leagues/[leagueId]/trades/grade-preview/route'

const code = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
const GRADED = { graded: true as const, letter: 'D' as const, partnerLetter: 'B' as const, label: 'Slightly favors opponent', giveValue: 6100, getValue: 5200 }

describe('composer grade inputs', () => {
  it('players by id and name, picks by season and round, FAAB by amount — an unplaceable pick is named, never zero', () => {
    expect(
      composerGradeInputs([
        { kind: 'player', id: '6813', name: 'Travis Kelce' },
        { kind: 'pick', season: 2027, round: 1, label: '2027 1st' },
        { kind: 'pick', season: null, round: 2, label: 'a 2nd' },
        { kind: 'faab', amount: 15 },
        { kind: 'faab', amount: 0 },
      ]),
    ).toEqual({
      assets: [
        { kind: 'player', playerId: '6813', name: 'Travis Kelce' },
        { kind: 'pick', year: 2027, round: 1, label: '2027 1st' },
        { kind: 'faab', amount: 15 },
      ],
      unpriceable: ['a 2nd'],
    })
  })

  // Owner, 2026-12-02: a redraft league's current-draft pick is graded on the trade screens, found by its id.
  it('a redraft current-draft pick carries its id, even with no season on the picker row', () => {
    expect(
      composerGradeInputs([
        { kind: 'pick', season: null, round: null, label: 'Round 2, Pick 5', id: 'rdp:sess1:2:rB' },
        { kind: 'pick', season: 2026, round: 1, label: '2026 Round 1, Pick 3', id: 'rdp:sess1:1:rA' },
        { kind: 'pick', season: null, round: 2, label: 'a 2nd', id: 'fdp-row-9' },
      ]),
    ).toEqual({
      assets: [
        { kind: 'pick', year: 0, round: 2, label: 'Round 2, Pick 5', redraftPickId: 'rdp:sess1:2:rB' },
        { kind: 'pick', year: 2026, round: 1, label: '2026 Round 1, Pick 3', redraftPickId: 'rdp:sess1:1:rA' },
      ],
      unpriceable: ['a 2nd'],
    })
  })

  // 2026-12-30: the last-place team's first and the champion's first showed one grade while composing.
  it('🛑 a future pick keeps the team it came from, so the preview grades the same pick the sent offer does', async () => {
    const { gradeInputsFromNativeItems } = await import('@/lib/decision-os/trade/tradeGradeInputs')
    const id = 'fdp:2027:1:roster-9'
    const preview = composerGradeInputs([{ kind: 'pick', season: 2027, round: 1, label: '2027 1st (Last Place)', id }])
    expect(preview.assets).toEqual([{ kind: 'pick', year: 2027, round: 1, label: '2027 1st (Last Place)', originalRosterId: 'roster-9' }])
    const sent = gradeInputsFromNativeItems([{ itemType: 'future_pick', itemReference: id, metadata: null, faabAmount: null }] as never)
    expect(sent.assets[0]).toMatchObject({ originalRosterId: 'roster-9' })
  })

  it('a suggested package side reads its picks from the rosters by pickId', () => {
    const picks = new Map([['p1', { season: 2027, round: 1, label: '2027 1st (own)' }]])
    expect(
      composerAssetsFromPackage(
        [
          { kind: 'pick', id: 'p1', name: '2027 1st', value: 900, position: null, amount: null, itemType: 'future_pick' },
          { kind: 'faab', id: 'f', name: 'FAAB', value: null, position: null, amount: 10, itemType: 'faab' },
        ],
        picks,
      ),
    ).toEqual([
      // `id` added 2026-12-02: a redraft league's current-draft pick is found by its id.
      { kind: 'pick', season: 2027, round: 1, label: '2027 1st (own)', id: 'p1' },
      { kind: 'faab', amount: 10 },
    ])
  })
})

describe('gradeProposalPackages', () => {
  const pkg = (id: string) => ({
    id,
    send: [{ kind: 'player' as const, id: 'a', name: 'A', value: 1, position: 'RB', amount: null, itemType: 'player' as const }],
    receive: [{ kind: 'player' as const, id: 'b', name: 'B', value: 1, position: 'WR', amount: null, itemType: 'player' as const }],
    sendValue: 1,
    receiveValue: 1,
    fairness: 91,
    acceptanceLikelihood: null,
    reason: 'r',
  })

  it('grades only the packages shown, from the viewer side (send = give), and a failure costs one letter', async () => {
    const suggestions = [{ packages: [pkg('1'), pkg('2')] }, { packages: [pkg('3')] }]
    const grade = vi.fn(async (give: { assets: Array<{ name?: string }> }) => {
      if (grade.mock.calls.length === 2) throw new Error('boom')
      expect(give.assets[0]?.name).toBe('A')
      return { ...GRADED, percentDiff: 0, sideAdvantage: 'opponent', action: 'counter', recommendation: '', giveMarket: 0, getMarket: 0, basis: '', scoringApplied: false, needApplied: false, needGap: null, lines: [], moves: [] } as never
    })
    await gradeProposalPackages({ suggestions, picks: new Map(), grade, limit: 2 })
    expect(grade).toHaveBeenCalledTimes(2)
    expect(suggestions[0]!.packages[0]!.grade).toEqual(GRADED)
    expect(suggestions[0]!.packages[1]!.grade).toBeNull()
    expect('grade' in suggestions[1]!.packages[0]!).toBe(false)
  })

  it('a withheld grade keeps its reason', () => {
    expect(suggestionGradeFrom({ graded: false, reason: 'No values.', basis: null } as never)).toEqual({ graded: false, reason: 'No values.' })
  })
})

describe('composer helpers', () => {
  it('cuts only the value-gap clause from a graded package’s reason', () => {
    expect(
      reasonWithoutValueGap(
        "Bijan Robinson adds depth at RB; the package stays within 9% of the priced value, avoids unnecessary damage to your scarce positions, and addresses Jordan's roster.",
      ),
    ).toBe("Bijan Robinson adds depth at RB; avoids unnecessary damage to your scarce positions, and addresses Jordan's roster.")
  })

  it('builds a composed side from the checked players, picks and FAAB', () => {
    const roster = {
      players: [{ id: '6813', name: 'Travis Kelce' }],
      picks: [{ pickId: 'p1', season: 2027, round: 1, label: '2027 1st' }],
    } as never
    expect(composerSide(roster, new Set(['6813']), new Set(['p1']), '12')).toEqual([
      { kind: 'player', id: '6813', name: 'Travis Kelce' },
      { kind: 'pick', season: 2027, round: 1, label: '2027 1st', id: 'p1' },
      { kind: 'faab', amount: 12 },
    ])
  })
})

describe('ComposerGradeLine', () => {
  // One line since 2026-12-23: the deal being composed shows the full block (`DealGrade`); a suggestion shows both letters.
  it('draws your letter and theirs, yours first', () => {
    render(<ComposerGradeLine grade={GRADED} partnerName="Jordan" />)
    expect(screen.getByTestId('composer-grade').textContent).toBe('For you: D · For Jordan: B')
  })

  it('a withheld grade says why with no letter; none draws nothing', () => {
    const { container, rerender } = render(<ComposerGradeLine grade={{ graded: false, reason: 'No values.' }} />)
    expect(screen.getByTestId('composer-grade-withheld').textContent).toBe('Not graded: No values.')
    rerender(<ComposerGradeLine grade={null} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('POST /api/leagues/[leagueId]/trades/grade-preview', () => {
  const call = (body: unknown) =>
    POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ leagueId: 'L1' }) })

  beforeEach(() => {
    h.session.mockReset().mockResolvedValue({ user: { id: 'u1' } })
    h.member.mockReset().mockResolvedValue({ ok: true })
    h.createGrader.mockReset().mockResolvedValue({ grader: true })
    h.gradeDeal.mockReset().mockResolvedValue({ ...GRADED })
  })

  it('refuses a signed-out caller and a non-member before grading anything', async () => {
    h.session.mockResolvedValue(null)
    expect((await call({ give: [], get: [] })).status).toBe(401)
    h.session.mockResolvedValue({ user: { id: 'u1' } })
    h.member.mockResolvedValue({ ok: false, status: 403 })
    expect((await call({ give: [], get: [] })).status).toBe(403)
    expect(h.createGrader).not.toHaveBeenCalled()
  })

  it('refuses malformed assets, and asks for both sides before grading', async () => {
    expect((await call({ give: [{ kind: 'player' }], get: [] })).status).toBe(400)
    const empty = await (await call({ give: [], get: [{ kind: 'faab', amount: 5 }] })).json()
    expect(empty.grade).toEqual({ graded: false, reason: 'Add something to both sides to see the grade.' })
    expect(h.gradeDeal).not.toHaveBeenCalled()
  })

  it('sends the roster grade and the league-value grade separately, and the line shows the team’s own letter', async () => {
    h.gradeDeal.mockResolvedValue({
      ...GRADED, letter: 'C', letterBasis: 'your_team',
      market: { letter: 'D', partnerLetter: 'B', label: GRADED.label, giveValue: 6100, getValue: 5200, percentDiff: -14 },
    })
    const response = await call({ give: [{ kind: 'player', id: '6813', name: 'Travis Kelce' }], get: [{ kind: 'faab', amount: 25 }] })
    const { grade } = await response.json()
    expect(grade).toMatchObject({ letter: 'C', leagueValueLetter: 'D', partnerLetter: 'B' })
    render(<ComposerGradeLine grade={grade} partnerName="Jordan" />)
    expect(screen.getByTestId('composer-grade').textContent).toBe('For you: C · For Jordan: B')
  })

  it('shows each team’s own letter, and why the standings moved them (2026-12-22)', async () => {
    const standingNotes = { you: 'You’re contending (1st of 12, 4 games clear of the last playoff spot), so this season’s points count 25% more for you.' }
    h.gradeDeal.mockResolvedValue({
      ...GRADED, letter: 'B', partnerLetter: 'B', partnerLetterBasis: 'their_team', letterBasis: 'your_team', label: 'Good for both teams', standingNotes,
      market: { letter: 'C', partnerLetter: 'C', label: 'Even', giveValue: 6100, getValue: 6100, percentDiff: 0 },
    })
    const response = await call({ give: [{ kind: 'player', id: '6813', name: 'Travis Kelce' }], get: [{ kind: 'faab', amount: 25 }], partnerRosterId: 'r2' })
    const { grade } = await response.json()
    render(
      <DealGrade
        teams={[{ id: 'r1', name: 'You', isViewer: true }, { id: 'r2', name: 'Jordan' }]}
        grades={{ teams: pairGrades(grade, 'r1', 'r2'), why: standingReasons(grade) }}
      />,
    )
    const letters = within(screen.getByTestId('team-letters')).getAllByRole('listitem').map((li) => li.textContent)
    expect(letters[0]).toMatch(/^For you.*B/)
    expect(letters[1]).toMatch(/^For them.*B/)
    expect(screen.getByTestId('deal-grade').textContent).toContain(standingNotes.you)
  })

  it('grades the composed deal from the viewer’s side on the league’s own grader', async () => {
    const res = await call({ give: [{ kind: 'player', id: '6813', name: 'Travis Kelce' }], get: [{ kind: 'pick', season: 2027, round: 1, label: '2027 1st' }], partnerRosterId: 'r2' })
    expect(await res.json()).toEqual({ grade: GRADED })
    expect(h.createGrader).toHaveBeenCalledWith({ leagueId: 'L1', userId: 'u1' })
    expect(h.gradeDeal).toHaveBeenCalledWith(
      { grader: true },
      {
        give: { assets: [{ kind: 'player', playerId: '6813', name: 'Travis Kelce' }], unpriceable: [] },
        get: { assets: [{ kind: 'pick', year: 2027, round: 1, label: '2027 1st' }], unpriceable: [] },
        viewerSide: true,
        // Only picks are asked for, so nothing but this names the other team.
        partner: 'r2',
      },
    )
  })
})

describe('wiring', () => {
  const modal = code('app/league/[leagueId]/tabs/ProposeTradeModal.tsx')
  const rosters = code('app/api/leagues/[leagueId]/trades/rosters/route.ts')

  it('the composer asks for the composed deal’s grade and shows "% value match" only without one', () => {
    expect(modal).toMatch(/\/trades\/grade-preview/)
    expect(modal).toMatch(/JSON\.stringify\(\{ give, get, partnerRosterId: partnerRoster\.rosterId \}\)/)
    expect(modal).toMatch(/proposal\.grade \? reasonWithoutValueGap\(proposal\.reason\) : `\$\{proposal\.fairness\}% value match/)
    // Changed 2026-12-02: three-team deals are graded now (every team, plus one fairness line).
    expect(modal).not.toMatch(/Three-team trades aren&apos;t graded\./)
    // Changed 2026-12-23: one block for any number of teams, the same one the offer popup shows.
    expect(modal).toMatch(/<DealGrade teams=\{sentenceTeams\} grades=\{dealGrades\}/)
    // Changed 2026-12-03: up to five teams, so the preview posts every team in the deal, not a fixed three.
    expect(modal).toMatch(/const teams = \[myRoster\.rosterId, \.\.\.chosenPartners\.map\(\(r\) => r\.rosterId\)\]/)
    expect(modal).toMatch(/body: JSON\.stringify\(\{ teams, moves \}\)/)
  })

  it('the rosters route grades the composer’s packages only when it sends them, bounded', () => {
    // `adviceOpen` is `depthOpen` AND the commissioner's "trade advice" switch (chimmyHelperSwitches.ts).
    expect(rosters).toMatch(/const adviceOpen = depthOpen && chimmyTradeHelp/)
    expect(rosters).toMatch(/if \(adviceOpen && suggestions\.length > 0\)[\s\S]{0,200}gradeProposalPackages\(/)
    expect(rosters).toMatch(/limit: GRADED_COMPOSER_PACKAGES/)
  })
})
