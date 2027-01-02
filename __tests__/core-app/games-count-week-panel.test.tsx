/**
 * "This week's games" on the player card, in a Lock-In league (components/core-app/player-card/GamesCountWeekPanel.tsx):
 * the game reads in the league's own terms, and only a game the server would accept has a Lock in button.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations } = await import('@/lib/i18n/translations')
  const t = (k: string) => translations.en[k] ?? k
  const tInterpolate = (k: string, v: Record<string, unknown>) => t(k).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(v[name]))
  return { useOptionalLanguage: () => ({ language: 'en', t, tInterpolate }) }
})

import GamesCountWeekPanel from '@/components/core-app/player-card/GamesCountWeekPanel'

const game = (gameId: string, day: string, over: object = {}) => ({
  gameId, day, startTime: null, points: 48.5, line: null, finished: true, eligible: true, counted: false, lockable: false, ...over,
})
const state = (games: object[], over: object = {}) => ({
  ok: true, leagueId: 'L', week: 11, setting: { mode: 'lock_in' }, weekFinal: false, playerId: 'p', started: true, games, countedGameIds: [], points: 22.3,
  choice: { pickedGameIds: [], lockedGameId: null }, ...over,
})

function stub(...bodies: object[]) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(bodies.length > 1 ? bodies.shift() : bodies[0]), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the player card in a Lock-In league', () => {
  it('🛑 offers Lock in only on the game the server would accept', async () => {
    stub(state([game('g1', '2026-12-29'), game('g2', '2026-12-31', { counted: true, lockable: true })]))
    render(<GamesCountWeekPanel leagueId="L" playerIds={['p']} />)
    const first = await screen.findByTestId('games-count-game-g1')
    expect(within(first).queryByRole('button')).toBeNull()
    expect(within(screen.getByTestId('games-count-game-g2')).getByRole('button', { name: 'Lock in' })).toBeTruthy()
  })

  it('a category league asks about the stat line, not about points, and posts the lock', async () => {
    const line = '31 PTS · 7 REB · .579 FG%'
    const open = state([game('g1', '2026-12-29', { line, counted: true, lockable: true })])
    const locked = state([game('g1', '2026-12-29', { line, counted: true })], { choice: { pickedGameIds: [], lockedGameId: 'g1' } })
    const fetchMock = stub(open, locked)
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    window.confirm = confirm
    render(<GamesCountWeekPanel leagueId="L" playerIds={['p']} />)
    const panel = await screen.findByTestId('games-count-week-panel')
    expect(panel.textContent).not.toMatch(/48\.5|22\.3/)
    fireEvent.click(within(panel).getByRole('button', { name: 'Lock in' }))
    expect(String((confirm.mock.calls as unknown as string[][])[0]![0]).replace(/\u00a0/g, ' ')).toContain(line)
    await waitFor(() => expect(screen.getByText('Locked in')).toBeTruthy())
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]!.body))).toMatchObject({ action: 'lock', gameId: 'g1', week: 11 })
    expect(screen.queryByRole('button', { name: 'Lock in' })).toBeNull()
  })
})
