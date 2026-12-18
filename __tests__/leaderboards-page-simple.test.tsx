import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** /leaderboards on a phone (2026-11-25, the simplify pass). */
import LeaderboardsPage from '@/app/leaderboards/page'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({
      entries: [
        { rank: 1, managerId: 'mgr-1', displayName: 'Draft Ace', value: 3.9, extra: { count: 6, grade: 'A', seasons: 1, wins: 10, losses: 5, ties: 1 } },
        { rank: 2, managerId: 'mgr-2-abcdefghijkl', displayName: null, value: 3.8, extra: { count: 4, grade: 'A-' } },
      ],
      total: 412,
      generatedAt: new Date().toISOString(),
    }),
  })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('/leaderboards', () => {
  it('short tab labels two across on a phone, the full name over the list, no intro', async () => {
    render(<LeaderboardsPage />)
    const tabs = screen.getByTestId('leaderboards-tabs')
    expect(tabs.className).toMatch(/(^|\s)grid-cols-2(\s|$)/)
    expect(screen.getByTestId('leaderboards-tab-championships').textContent).toBe('Titles')
    expect((await screen.findByTestId('leaderboards-current-board')).textContent).toBe('Best draft grades')
    expect(document.body.textContent).not.toMatch(/Best draft grades, most championships/)
    expect(document.body.textContent).not.toMatch(/Deterministic metrics/)
  })

  it('each row is the name, then one detail line; a nameless manager is not shown by id', async () => {
    render(<LeaderboardsPage />)
    expect((await screen.findByTestId('leaderboards-row-detail-1')).textContent).toBe('Latest A · 6 drafts')
    const row2 = screen.getByTestId('leaderboards-row-2')
    expect(row2.textContent).toContain('Unnamed manager')
    expect(row2.textContent).not.toContain('mgr-2-abcdef')
  })

  it('shows the ranking method and reports leagues for win percentage', async () => {
    render(<LeaderboardsPage />)
    expect((await screen.findAllByText('Avg score'))[0]).toBeTruthy()
    const method = screen.getByText('How draft rankings work')
    fireEvent.click(method)
    expect(method.closest('details')?.open).toBe(true)
    fireEvent.click(screen.getByTestId('leaderboards-tab-win_pct'))
    expect(screen.queryByText('How draft rankings work')).toBeNull()
    expect((await screen.findByTestId('leaderboards-row-detail-1')).textContent).toBe('10–5–1 · 6 leagues')
    expect(screen.getByText('Who qualifies for win %?')).toBeTruthy()
    expect(screen.getByTestId('leaderboards-tab-win_pct').getAttribute('aria-pressed')).toBe('true')
  })

  it('shows league-season context for titles without counting current standings', async () => {
    render(<LeaderboardsPage />)
    fireEvent.click(screen.getByTestId('leaderboards-tab-championships'))
    expect(await screen.findByText('1 league-season')).toBeTruthy()
    expect(screen.getByText('How titles count')).toBeTruthy()
    expect(screen.queryByText('Latest')).toBeNull()
  })

  it('explains the minimum even if nobody qualifies', async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ entries: [], total: 0 })))
    render(<LeaderboardsPage />)
    fireEvent.click(screen.getByTestId('leaderboards-tab-win_pct'))
    expect(await screen.findByText('No managers have games in five different leagues yet.')).toBeTruthy()
  })

  it('cancels a pending request when switching boards', async () => {
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(() => {}))
    render(<LeaderboardsPage />)
    const signal = vi.mocked(fetch).mock.calls[0]?.[1]?.signal
    fireEvent.click(screen.getByTestId('leaderboards-tab-active'))
    expect(signal?.aborted).toBe(true)
    expect(await screen.findByText('6 actions')).toBeTruthy()
  })

  it('allows a retry without leaking an internal error', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('internal details'))
    render(<LeaderboardsPage />)
    expect((await screen.findByRole('alert')).textContent).not.toContain('internal details')
    fireEvent.click(screen.getByText('Try again'))
    expect(await screen.findByText('Draft Ace')).toBeTruthy()
  })
})
