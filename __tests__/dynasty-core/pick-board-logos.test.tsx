// @vitest-environment jsdom
/**
 * Team logos on the pick ledger, owner's ask 2026-11-30 ("player photos and logos"). Before: each row was the team's
 * name only. The board now carries LeagueTeam.avatarUrl (every non-empty production value is a full URL: 13,534
 * rows, 1,511 empty, measured 2026-11-30) and the row draws it, or the name's initial when there is none.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

vi.mock('@/app/league/[leagueId]/tabs/ProposeTradeModal', () => ({ ProposeTradeModal: () => null }))
vi.mock('@/lib/dashboard/open-chimmy-with-prompt', () => ({ openChimmyWithPrompt: vi.fn() }))

import { LeaguePickBoard } from '@/components/dynasty/LeaguePickBoard'
import { buildLeaguePickBoard } from '@/lib/dynasty-core/leaguePickBoard'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const board = () =>
  buildLeaguePickBoard({
    teams: [{ rosterId: 'a', name: 'Aces', logoUrl: 'https://cdn.example/aces.png' }, { rosterId: 'b', name: 'Bears', logoUrl: '  ' }],
    picks: [{ season: 2027, round: 1, ownerRosterId: 'a', originalRosterId: 'a' }],
    seasons: [2027],
    rounds: 1,
    coverage: 'complete',
    viewerRosterId: null,
  })

describe('the board carries each team’s logo', () => {
  it('a URL is kept; a blank one becomes null', () => {
    expect(board().teams.map((t) => t.logoUrl)).toEqual(['https://cdn.example/aces.png', null])
  })
})

describe('the ledger row shows it', () => {
  it('a logo for a team that has one, the initial for one that does not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ board: board() }) }) as Response))
    render(<LeaguePickBoard leagueId="L1" />)
    await screen.findByTestId('league-pick-board')
    const [aces, bears] = screen.getAllByTestId('pick-ledger-row')
    expect(within(aces!).getByTestId('pick-ledger-logo').getAttribute('src')).toBe('https://cdn.example/aces.png')
    expect(within(bears!).queryByTestId('pick-ledger-logo')).toBeNull()
    expect(within(bears!).getByTestId('pick-ledger-initial').textContent).toBe('B')
  })
})

describe('the service reads the logo', () => {
  it('selects LeagueTeam.avatarUrl and passes it to the board', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('lib/dynasty-core/leaguePickBoardService.ts', 'utf8')
    expect(src).toMatch(/ownerName: true, avatarUrl: true \}/)
    expect(src).toMatch(/logoUrl: team\?\.avatarUrl \?\? null/)
  })
})
