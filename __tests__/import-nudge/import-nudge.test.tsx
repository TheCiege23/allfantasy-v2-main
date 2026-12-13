import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAX_DISMISSALS, readImportNudgeState, recordImportNudgeDismissal, shouldShowImportNudge } from '@/lib/import-nudge/importNudge'
import { ImportOtherLeaguesCard } from '@/components/import-nudge/ImportOtherLeaguesCard'

describe('shouldShowImportNudge', () => {
  it('league home only before any dismissal', () => {
    expect(shouldShowImportNudge({ placement: 'league_home', dismissals: 0, eligible: true })).toBe(true)
    expect(shouldShowImportNudge({ placement: 'league_home', dismissals: 1, eligible: true })).toBe(false)
  })
  it('a moment of value re-asks once, after exactly one dismissal', () => {
    expect(shouldShowImportNudge({ placement: 'value_moment', dismissals: 0, eligible: true })).toBe(false)
    expect(shouldShowImportNudge({ placement: 'value_moment', dismissals: 1, eligible: true })).toBe(true)
  })
  it('hub empty state until the second dismissal', () => {
    expect(shouldShowImportNudge({ placement: 'hub_empty', dismissals: 1, eligible: true })).toBe(true)
  })
  it('never after two dismissals, never when not eligible', () => {
    for (const placement of ['league_home', 'value_moment', 'hub_empty'] as const) {
      expect(shouldShowImportNudge({ placement, dismissals: MAX_DISMISSALS, eligible: true })).toBe(false)
      expect(shouldShowImportNudge({ placement, dismissals: 0, eligible: false })).toBe(false)
    }
  })
})

describe('ImportOtherLeaguesCard', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith('/api/import-nudge')) return new Response(JSON.stringify({ eligible: true }), { status: 200 })
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  const calls = (prefix: string) => fetchMock.mock.calls.filter(([u]) => String(u).startsWith(prefix))
  const events = () => calls('/api/analytics/track').map(([, init]) => JSON.parse(String((init as RequestInit).body)).event)

  it('shows on the league home, sends the username to the import screen, and dismisses for good after two', async () => {
    const { unmount } = render(<ImportOtherLeaguesCard placement="league_home" leagueId="L1" />)
    expect(await screen.findByText('Play in other leagues?')).toBeInTheDocument()
    expect(calls('/api/import-nudge')[0][0]).toBe('/api/import-nudge?leagueId=L1')

    const form = screen.getByRole('textbox', { name: 'Sleeper username' }).closest('form')!
    expect(form.getAttribute('action')).toBe('/import')
    expect(form.getAttribute('method')).toBe('get')
    expect((form.querySelector('input[name="provider"]') as HTMLInputElement).value).toBe('sleeper')
    expect(screen.getByRole('link', { name: 'Other platforms' }).getAttribute('href')).toBe('/import')

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByTestId('import-nudge')).toBeNull()
    expect(readImportNudgeState()).toEqual({ dismissals: 1 })
    unmount()

    // Not on the league home again …
    const home = render(<ImportOtherLeaguesCard placement="league_home" leagueId="L1" />)
    await act(async () => {})
    expect(screen.queryByTestId('import-nudge')).toBeNull()
    home.unmount()

    // … once more at a moment of value, and that dismissal is the last.
    const moment = render(<ImportOtherLeaguesCard placement="value_moment" leagueId="L1" />)
    expect(await screen.findByTestId('import-nudge')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    moment.unmount()
    expect(readImportNudgeState()).toEqual({ dismissals: 2 })

    render(<ImportOtherLeaguesCard placement="hub_empty" />)
    await act(async () => {})
    expect(screen.queryByTestId('import-nudge')).toBeNull()

    await waitFor(() => expect(events()).toEqual(['import_nudge_shown', 'import_nudge_dismissed', 'import_nudge_shown', 'import_nudge_dismissed']))
  })

  it('renders nothing when the server says the user does not qualify', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ eligible: false }), { status: 200 }))
    render(<ImportOtherLeaguesCard placement="league_home" leagueId="L2" />)
    await waitFor(() => expect(calls('/api/import-nudge')).toHaveLength(1))
    expect(screen.queryByTestId('import-nudge')).toBeNull()
  })

  it('does not ask the server at all once dismissed twice', async () => {
    recordImportNudgeDismissal()
    recordImportNudgeDismissal()
    render(<ImportOtherLeaguesCard placement="hub_empty" />)
    await act(async () => {})
    expect(calls('/api/import-nudge')).toHaveLength(0)
  })
})
