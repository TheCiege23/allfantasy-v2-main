/**
 * Record Book › Past seasons, on the real page container with fetch stubbed.
 *
 * GET /api/leagues/[id]/history answers the way the route does for a league mid-season: the season
 * being played first (status `active`, no champion), then the finished ones. The page must list the
 * finished ones only, and hang a pennant on each title.
 */
import React from 'react'
import { cleanup, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHub } from '@/components/league-settings/hub/LeagueSettingsHub'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

describe('the Record Book page: past seasons', () => {
  let history: Record<string, unknown> | null = null

  beforeEach(() => {
    history = {
      seasons: [
        { id: 'active:L1:2026', season: 2026, championName: null, championAvatar: null, runnerUpName: null, status: 'active' },
        { id: 's25', season: 2025, championName: 'Ghost Protocol', championAvatar: 'https://sleepercdn.com/avatars/gp', runnerUpName: 'Blitz Brigade', status: 'complete' },
        { id: 's24', season: 2024, championName: 'Blitz Brigade', championAvatar: 'a1b2c3-bare-platform-id', runnerUpName: null, status: 'complete' },
        { id: 's23', season: 2023, championName: null, championAvatar: null, runnerUpName: null, status: 'complete' },
      ],
      allTimeStandings: [],
    }
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input)
      const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (url.startsWith('/api/league/settings?')) {
        return ok({ canEdit: false, settingsSnapshot: {}, league: { id: 'L1', name: 'Kingdom North', sport: 'NFL', season: 2026, teamCount: 12 }, settings: {} })
      }
      if (url === '/api/leagues/L1/history') return history ? ok(history) : new Response('{}', { status: 500 })
      return new Response('{}', { status: 404 })
    }))
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const league = { id: 'L1', name: 'Kingdom North', avatarUrl: null, logoUrl: null, platform: 'allfantasy', sport: 'NFL', season: 2026, leagueSize: 12, leagueType: 'redraft', leagueVariant: null, isDynasty: false, bestBallMode: false, guillotineMode: false, settings: {} }
  const inline = { canInline: () => false, render: () => null }
  const open = () => render(<LeagueSettingsHub league={league as never} userId="u1" isHeadCommissioner={false} initialTab="record" onOpenEditor={() => {}} inlineEditor={inline} />)
  const card = () => {
    const el = document.getElementById('af-lsh-history')
    if (!el) throw new Error('the League History card is not on the page yet')
    return within(el)
  }

  it('🛑 lists the finished seasons only: the season being played is not "Champion not recorded"', async () => {
    open()
    await waitFor(() => expect(card().getAllByTestId('record-book-past-season')).toHaveLength(3))
    expect(card().queryByText('2026 Season')).toBeNull()
    // Exactly one season has no champion on record, and it is 2023, not the one being played.
    expect(card().getAllByText('Champion not recorded')).toHaveLength(1)
    expect(card().getByText('2023 Season')).toBeTruthy()
  })

  it('hangs one pennant per title, newest first, with the champion named beside it', async () => {
    open()
    await waitFor(() => expect(card().getAllByTestId('record-book-pennant')).toHaveLength(2))
    expect(card().getAllByTestId('record-book-pennant').map((p) => p.textContent)).toEqual(['2025', '2024'])
    const [first, second] = card().getAllByTestId('record-book-past-season')
    expect(within(first!).getByText('Ghost Protocol').tagName).toBe('STRONG')
    expect(first!.textContent).toContain('Champion · Runner-up Blitz Brigade')
    expect(within(second!).getByText('Blitz Brigade').tagName).toBe('STRONG')
  })

  it('shows a champion picture only when it is a loadable address; a bare platform id falls back to initials', async () => {
    open()
    await waitFor(() => expect(card().getAllByTestId('record-book-pennant')).toHaveLength(2))
    const [first, second] = card().getAllByTestId('record-book-past-season')
    expect(first!.querySelector('.af-lsh-face img')!.getAttribute('src')).toBe('https://sleepercdn.com/avatars/gp')
    expect(second!.querySelector('.af-lsh-face img')).toBeNull()
    expect(second!.querySelector('.af-lsh-face')!.textContent).toBe('BB')
  })

  it('a league in its first season shows the plain note, with no row for the season being played', async () => {
    history = { seasons: [{ id: 'active:L1:2026', season: 2026, championName: null, championAvatar: null, runnerUpName: null, status: 'active' }], allTimeStandings: [] }
    open()
    await waitFor(() => expect(card().getByText('Past seasons appear here once one is complete.')).toBeTruthy())
    expect(card().queryByTestId('record-book-past-season')).toBeNull()
  })
})
