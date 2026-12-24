/**
 * The post-draft Recap tab's "Team Grades" card.
 *
 * Until the graded recap arrived, and for good when that request failed, the card gave the first six teams in the
 * list an A-, A-, B, B, B-, B- and a score from 90 down to 70 by their place in the list. Nobody had graded anything:
 * a twelve-team league saw six made-up grades, and a failed request left them on screen as the draft's result.
 * The card now shows a grade only when the recap brought one.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/components/core-app/af-core.css', () => ({}))
vi.mock('@/components/app/draft-results/draft-outlook.css', () => ({}))
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
vi.mock('@/components/app/draft-room/DraftPlayerFace', () => ({ DraftPlayerFace: () => null }))
vi.mock('@/components/app/draft-room/BestBallRecapCard', () => ({ BestBallRecapCard: () => null }))
vi.mock('@/components/app/draft-room/DraftReportCardPanel', () => ({ DraftReportCardPanel: () => null }))
vi.mock('@/components/community/ClubhousePromoCard', () => ({ ClubhousePromoCard: () => null }))
vi.mock('@/lib/platform/appReviewPrompt', () => ({ maybeAskForAppReview: vi.fn() }))

import { PostDraftView } from '@/components/app/draft-room/PostDraftView'

const TEAMS = ['Anchors', 'Buccaneers', 'Corsairs', 'Doubloons', 'Eyepatches', 'Frigates', 'Galleons', 'Hooks']
const slotOrder = TEAMS.map((displayName, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName }))
const picks = slotOrder.map((slot, i) => ({
  id: `pk${i + 1}`, overall: i + 1, round: 1, slot: slot.slot, rosterId: slot.rosterId, displayName: slot.displayName,
  playerName: `Player ${i + 1}`, position: 'RB', team: 'KC', playerId: `p${i + 1}`, byeWeek: null,
}))
const session = { id: 's1', leagueId: 'L', status: 'completed', draftType: 'snake', rounds: 1, teamCount: TEAMS.length, picks, slotOrder }

const GRADED = {
  leagueNarrativeRecap: 'The league finished a one-round draft.',
  strategyRecap: 'Running backs went first.',
  bestWorstValueExplanation: 'Player 8 was the steal of the round.',
  chimmyDraftDebrief: 'Hooks set the pace with an A build.',
  teamGradeExplanations: [
    { rank: 1, rosterId: 'r8', displayName: 'Hooks', grade: 'A', score: 93.4, explanation: 'Hooks finished 1st with grade A.' },
    { rank: 2, rosterId: 'r3', displayName: 'Corsairs', grade: 'C+', score: 77.6, explanation: 'Corsairs finished 2nd with grade C+.' },
  ],
}

type Recap = { ok: boolean; body: unknown } | 'never' | 'throws'
let recapCalls = 0
function mockFetch(recap: Recap | (() => Recap)) {
  recapCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/draft/recap')) {
      recapCalls += 1
      const answer = typeof recap === 'function' ? recap() : recap
      if (answer === 'never') return new Promise<Response>(() => undefined)
      if (answer === 'throws') throw new Error('offline')
      return { ok: answer.ok, status: answer.ok ? 200 : 500, json: async () => answer.body } as Response
    }
    // The summary and the replay fall back to the session's own picks when they have nothing.
    return { ok: false, status: 404, json: async () => ({}) } as Response
  }))
}
function openRecap() {
  render(<PostDraftView leagueId="L" leagueName="Pirate Test" sport="NFL" session={session as never} currentUserRosterId="r1" slotOrder={slotOrder as never} />)
  fireEvent.click(screen.getByTestId('post-draft-tab-recap'))
  return screen.getByTestId('post-draft-recap-card-team-grades')
}
const letters = () => screen.queryAllByTestId('post-draft-team-grade-letter').map((node) => node.textContent)

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Team Grades shows only grades the recap brought', () => {
  it('🛑 while the recap is loading there is no letter on screen', async () => {
    mockFetch('never')
    const card = openRecap()
    await waitFor(() => expect(recapCalls).toBe(1))
    expect(letters()).toEqual([])
    expect(within(card).getByTestId('post-draft-team-grades-empty').textContent).toBe("Working out each team's grade…")
    for (const team of TEAMS) expect(screen.queryByTestId(`post-draft-team-grade-card-r${TEAMS.indexOf(team) + 1}`)).toBeNull()
  })

  it('🛑 when the recap fails there is still no letter, and the card says so with a way to try again', async () => {
    mockFetch({ ok: false, body: { error: 'Draft not complete' } })
    const card = openRecap()
    const empty = await within(card).findByTestId('post-draft-team-grades-empty')
    await waitFor(() => expect(empty.textContent).toContain('Team grades could not be loaded.'))
    expect(letters()).toEqual([])
    expect(within(card).getByTestId('post-draft-team-grades-retry').textContent).toBe('Try again')
  })

  it('🛑 a failed recap is asked for once, not over and over while the tab stays open', async () => {
    mockFetch({ ok: false, body: { error: 'Draft not complete' } })
    const card = openRecap()
    await within(card).findByTestId('post-draft-team-grades-retry')
    // Each failure used to start the next request as soon as it landed.
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(recapCalls).toBe(1)
  })

  it('a dropped connection reads the same way', async () => {
    mockFetch('throws')
    const card = openRecap()
    await waitFor(() => expect(within(card).getByTestId('post-draft-team-grades-empty').textContent).toContain('Team grades could not be loaded.'))
    expect(letters()).toEqual([])
  })

  it('Try again asks once more and shows the real grades when they arrive', async () => {
    let attempt = 0
    mockFetch(() => (++attempt === 1 ? { ok: false, body: { error: 'busy' } } : { ok: true, body: { sections: GRADED } }))
    const card = openRecap()
    fireEvent.click(await within(card).findByTestId('post-draft-team-grades-retry'))
    await waitFor(() => expect(letters()).toEqual(['A', 'C+']))
    expect(recapCalls).toBe(2)
    expect(within(card).queryByTestId('post-draft-team-grades-empty')).toBeNull()
  })

  it('the grades shown are the ones the recap sent: its teams, its letters, its scores, its order', async () => {
    mockFetch({ ok: true, body: { sections: GRADED } })
    const card = openRecap()
    await waitFor(() => expect(letters()).toEqual(['A', 'C+']))
    const hooks = within(card).getByTestId('post-draft-team-grade-card-r8')
    expect(hooks.textContent).toContain('#1')
    expect(hooks.textContent).toContain('Hooks')
    expect(hooks.textContent).toContain('93')
    expect(within(card).getByTestId('post-draft-team-grade-card-r3').textContent).toContain('78')
    expect(card.textContent).toContain('2 teams')
    // Not the first teams in the list, which is who the made-up grades went to.
    expect(within(card).queryByTestId('post-draft-team-grade-card-r1')).toBeNull()
  })

  it('a recap that comes back with no grades says there are none, and invents none', async () => {
    mockFetch({ ok: true, body: { sections: { ...GRADED, teamGradeExplanations: [] } } })
    const card = openRecap()
    await waitFor(() => expect(within(card).getByTestId('post-draft-team-grades-empty').textContent).toBe('No team grades for this draft yet.'))
    expect(letters()).toEqual([])
    expect(card.textContent).not.toContain('0 teams')
  })

  it('an answer with no recap in it invents no grades either', async () => {
    mockFetch({ ok: true, body: {} })
    const card = openRecap()
    await waitFor(() => expect(within(card).getByTestId('post-draft-team-grades-empty').textContent).toBe('No team grades for this draft yet.'))
    expect(letters()).toEqual([])
  })

  it('the rest of the recap still reads while grades are missing', async () => {
    mockFetch({ ok: false, body: {} })
    openRecap()
    await screen.findByTestId('post-draft-team-grades-retry')
    expect(screen.getByTestId('post-draft-recap-card-narrative').textContent).toContain('Pirate Test completed a 1-round NFL draft with 8 total picks')
    expect(screen.getByTestId('post-draft-ai-recap-panel').textContent).not.toMatch(/deterministic/i)
  })
})
