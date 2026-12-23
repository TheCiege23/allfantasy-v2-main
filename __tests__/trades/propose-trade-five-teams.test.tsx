/**
 * The trade builder holds up to five teams (2026-12-03), the server's cap. One "Add a team" action opens a seat
 * for the next manager tapped; it is hidden once five teams are in. Each team is one section showing what it gives
 * and gets, your tiles are sent "to which team" by tapping on, and the proposal posts every team and asset.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'u1' } } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/AppModal', () => ({
  AppModal: ({ open, title, children, footer }: { open: boolean; title?: string; children: React.ReactNode; footer?: React.ReactNode }) =>
    open ? <div><h2>{title}</h2>{children}{footer}</div> : null,
}))

import { MAX_BUILDER_TEAMS, ProposeTradeModal } from '@/app/league/[leagueId]/tabs/ProposeTradeModal'
import { MAX_TRADE_TEAMS } from '@/lib/decision-os/trade/multiTeamTradeGrade'

const player = (id: string, name: string) => ({ id, name, position: 'WR', team: 'KC', imageUrl: null })
const roster = (n: number, players: ReturnType<typeof player>[]) => ({
  rosterId: `r${n}`, platformUserId: `u${n}`, ownerName: `Team ${n}`, avatarUrl: null, wins: 1, losses: 1, ties: 0,
  canReceiveProposal: true, faabRemaining: null, players, picks: [],
})
// Six teams in the league: five can trade at once, so "Add a team" must disappear while a sixth is still free.
const rosters = [
  roster(1, [player('a1', 'Alpha One'), player('a2', 'Alpha Two'), player('a3', 'Alpha Three'), player('a4', 'Alpha Four')]),
  roster(2, [player('b1', 'Bravo One')]),
  roster(3, [player('c1', 'Charlie One')]),
  roster(4, [player('d1', 'Delta One')]),
  roster(5, [player('e1', 'Echo One')]),
  roster(6, [player('f1', 'Foxtrot One')]),
]

function setup() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    let body: unknown = {}
    if (url.endsWith('/rosters')) body = { rosters, viewerRosterId: 'r1', viewerTeamRosterId: 'r1', suggestions: [], multiTeamSuggestions: [] }
    else if (url.endsWith('/grade-preview')) {
      const sent = JSON.parse(String(init?.body ?? '{}')) as { teams?: string[] }
      body = { multi: { teams: (sent.teams ?? []).map((rosterId) => ({ rosterId, grade: { graded: true, letter: 'C', partnerLetter: 'C', label: 'Even', giveValue: 100, getValue: 100 } })), fairness: { kind: 'fair', label: `Even for all ${sent.teams?.length} teams` } } }
    } else if (url.endsWith('/trades') && init?.method === 'POST') body = { ok: true }
    return { ok: true, json: async () => body }
  })
  vi.stubGlobal('fetch', fetchMock)
  const onSubmitted = vi.fn()
  render(<ProposeTradeModal open leagueId="lg1" teams={[]} platform="allfantasy" sport="NFL" onClose={vi.fn()} onSubmitted={onSubmitted} />)
  return { fetchMock, onSubmitted }
}
const next = () => screen.getByTestId('propose-trade-next') as HTMLButtonElement
const note = () => screen.getByTestId('propose-trade-foot-note').textContent
const addTeam = () => screen.queryByTestId('propose-trade-add-team')

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** Pick Team 2, then add Team 3, 4 and 5 one at a time. */
async function fiveTeams() {
  fireEvent.click(await screen.findByTestId('propose-trade-partner-r2'))
  fireEvent.click(addTeam()!)
  expect(note()).toBe('Pick the third team')
  fireEvent.click(screen.getByTestId('propose-trade-partner-r3'))
  fireEvent.click(addTeam()!)
  expect(note()).toBe('Pick the fourth team')
  expect(next().disabled).toBe(true)
  fireEvent.click(screen.getByTestId('propose-trade-partner-r4'))
  expect(note()).toBe('4-way trade: You, Team 2, Team 3, Team 4')
  fireEvent.click(addTeam()!)
  expect(note()).toBe('Pick the fifth team')
  fireEvent.click(screen.getByTestId('propose-trade-partner-r5'))
}

describe('five teams in the builder', () => {
  it('matches the server cap', () => {
    expect(MAX_BUILDER_TEAMS).toBe(MAX_TRADE_TEAMS)
  })

  it('"Add a team" adds a 4th and a 5th, and is hidden once five teams are in', async () => {
    setup()
    await fiveTeams()
    expect(note()).toBe('5-way trade: You, Team 2, Team 3, Team 4, Team 5')
    expect(addTeam()).toBeNull()
    expect(screen.getByRole('heading', { level: 3, name: 'Pick four managers' })).toBeTruthy()
    // A sixth tap swaps the last seat rather than adding a sixth team.
    fireEvent.click(screen.getByTestId('propose-trade-partner-r6'))
    expect(note()).toBe('5-way trade: You, Team 2, Team 3, Team 4, Team 6')
    expect(next().disabled).toBe(false)
  })

  it('an open seat can be cancelled', async () => {
    setup()
    fireEvent.click(await screen.findByTestId('propose-trade-partner-r2'))
    fireEvent.click(addTeam()!)
    expect(addTeam()).toBeNull()
    fireEvent.click(screen.getByTestId('propose-trade-cancel-team'))
    expect(note()).toBe('2-way trade: You, Team 2')
    expect(addTeam()).toBeTruthy()
  })

  it('each team is one section; your tile is sent on, team by team; the proposal posts all five teams', async () => {
    const { fetchMock, onSubmitted } = setup()
    await fiveTeams()
    fireEvent.click(next())
    for (const n of [2, 3, 4, 5]) expect(screen.getByRole('region', { name: `Team ${n} roster` })).toBeTruthy()

    // Tap on: Alpha One goes to Team 2, then 3, then 4, then 5, then back out.
    const tile = () => screen.getByRole('button', { name: /^Alpha One/ })
    for (const n of [2, 3, 4, 5]) {
      fireEvent.click(tile())
      expect(tile().getAttribute('aria-label')).toContain(`to Team ${n}`)
    }
    fireEvent.click(tile())
    expect(tile().getAttribute('aria-pressed')).toBe('false')

    // One asset to each partner, one back from each.
    const sendTo = (name: RegExp, taps: number) => { for (let i = 0; i < taps; i++) fireEvent.click(screen.getByRole('button', { name })) }
    sendTo(/^Alpha One/, 1)
    sendTo(/^Alpha Two/, 2)
    sendTo(/^Alpha Three/, 3)
    expect(next().disabled).toBe(true)
    expect(note()).toBe('Team 5 isn’t in the deal yet')
    sendTo(/^Alpha Four/, 4)
    for (const name of [/^Bravo One/, /^Charlie One/, /^Delta One/, /^Echo One/]) fireEvent.click(screen.getByRole('button', { name }))
    expect(screen.getAllByTestId('propose-trade-review-team')).toHaveLength(5)
    expect(next().disabled).toBe(false)
    fireEvent.click(next())

    // The grade line shows every team's grade from the grade-preview route.
    await waitFor(() => expect(screen.getByTestId('deal-fairness').textContent).toMatch(/5 teams/))
    expect(within(screen.getByTestId('team-letters')).getAllByRole('listitem')).toHaveLength(5)
    const preview = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/grade-preview')).pop()!
    expect(JSON.parse(String(preview[1]?.body)).teams).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])

    fireEvent.click(screen.getByTestId('propose-trade-submit'))
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledOnce())
    const call = fetchMock.mock.calls.find(([url, init]) => url === '/api/leagues/lg1/trades' && init?.method === 'POST')!
    const body = JSON.parse(String(call[1]?.body))
    expect(body).toMatchObject({ proposerRosterId: 'r1', receiverRosterId: 'r2', metadata: { multiTeam: true, participantRosterIds: ['r1', 'r2', 'r3', 'r4', 'r5'] } })
    const moves = body.assets.map((a: { itemReference: string; fromRosterId: string; toRosterId: string }) => `${a.itemReference}:${a.fromRosterId}>${a.toRosterId}`).sort()
    expect(moves).toEqual([
      'a1:r1>r2', 'a2:r1>r3', 'a3:r1>r4', 'a4:r1>r5',
      'b1:r2>r1', 'c1:r3>r1', 'd1:r4>r1', 'e1:r5>r1',
    ])
  })

  // Up to four "FAAB to …" boxes in your own section were clutter on a phone (2026-12-03): they open on demand.
  it('your FAAB boxes stay folded behind one "Send FAAB" link until you need them', async () => {
    rosters[0].faabRemaining = 100 as never
    try {
      setup()
      await fiveTeams()
      fireEvent.click(next())
      await screen.findByTestId('propose-trade-send-faab')
      expect(screen.queryByLabelText('FAAB to Team 2')).toBeNull()
      fireEvent.click(screen.getByTestId('propose-trade-send-faab'))
      for (const n of [2, 3, 4, 5]) expect(screen.getByLabelText(`FAAB to Team ${n}`)).toBeTruthy()
      expect(screen.queryByTestId('propose-trade-send-faab')).toBeNull()
    } finally {
      rosters[0].faabRemaining = null as never
    }
  })
})
