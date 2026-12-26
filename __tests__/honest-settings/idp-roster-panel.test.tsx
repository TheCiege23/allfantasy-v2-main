/**
 * The IDP Roster tab edits the league's IDP config (2026-11-15).
 *
 * 🛑 It was a mock-up: local DL / LB / DB counts, no league, nothing saved. It now loads and saves the position mode
 * and roster preset the lineup template reads, shows the starters that produces, and reports the route's refusals.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { IDPRosterPanel } from '@/app/idp/components/settings/IDPRosterPanel'

const fetchMock = vi.fn()
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const loaded = (over: Record<string, unknown> = {}, preview: Record<string, unknown> = {}) =>
  reply(200, {
    config: { positionMode: 'standard', rosterPreset: 'standard', settingsLockedAt: null, ...over },
    rosterPreview: { starterSlots: { QB: 1, DL: 2, LB: 2, DB: 2, IDP_FLEX: 1 }, matchesPreset: true, ...preview },
  })
const pressed = (name: string) => screen.getByText(name).getAttribute('aria-pressed')

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('the IDP Roster tab', () => {
  it('shows the league\'s defensive layout and saves a new preset to the IDP config', async () => {
    fetchMock.mockResolvedValueOnce(loaded()).mockResolvedValueOnce(reply(200, { config: {} })).mockResolvedValueOnce(loaded({ rosterPreset: 'advanced' }))
    render(<IDPRosterPanel leagueId="L1" canEdit />)
    expect((await screen.findByTestId('idp-roster-preview')).textContent?.replace(/\u00a0/g, ' ')).toBe('QB 1 · DL 2 · LB 2 · DB 2 · IDP flex 1')
    fireEvent.click(screen.getByText('Advanced IDP'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    const [url, init] = fetchMock.mock.calls[1]!
    expect(url).toBe('/api/leagues/L1/idp/config')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ rosterPreset: 'advanced' })
  })

  it('shows the route\'s refusal, and a locked layout cannot be changed', async () => {
    fetchMock.mockResolvedValueOnce(loaded()).mockResolvedValueOnce(reply(423, { error: 'Format rules are locked for the season.' }))
    render(<IDPRosterPanel leagueId="L1" canEdit />)
    fireEvent.click(await screen.findByText('Hybrid (grouped + split)'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/locked/)

    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce(loaded({ settingsLockedAt: '2026-09-01T00:00:00Z' }))
    render(<IDPRosterPanel leagueId="L2" canEdit />)
    expect(await screen.findByTestId('idp-roster-locked')).toBeTruthy()
    expect((screen.getAllByText('Beginner IDP').at(-1) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a league with no defensive spots is told so, and its stored preset can be picked to add them', async () => {
    fetchMock
      .mockResolvedValueOnce(loaded({}, { starterSlots: { QB: 1, RB: 2, FLEX: 1 }, matchesPreset: false }))
      .mockResolvedValueOnce(reply(200, { config: {} }))
      .mockResolvedValueOnce(loaded())
    render(<IDPRosterPanel leagueId="L1" canEdit />)
    expect((await screen.findByTestId('idp-roster-none')).textContent).toMatch(/no defensive spots yet/)
    expect(pressed('Standard IDP')).toBe('false')
    fireEvent.click(screen.getByText('Standard IDP'))
    await waitFor(() => expect(pressed('Standard IDP')).toBe('true'))
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ rosterPreset: 'standard' })
    expect(screen.queryByTestId('idp-roster-none')).toBeNull()
  })

  it('names no preset once the spots were changed somewhere else', async () => {
    fetchMock.mockResolvedValueOnce(loaded({}, { starterSlots: { QB: 1, LB: 4 }, matchesPreset: false }))
    render(<IDPRosterPanel leagueId="L1" canEdit />)
    expect(await screen.findByText('Custom layout in use')).toBeTruthy()
    expect(['Beginner IDP', 'Standard IDP', 'Advanced IDP'].map(pressed)).toEqual(['false', 'false', 'false'])
    expect(screen.queryByTestId('idp-roster-none')).toBeNull()
  })

  it('asks before changing the lineup mid-season, and sends the answer', async () => {
    fetchMock
      .mockResolvedValueOnce(loaded())
      .mockResolvedValueOnce(reply(409, { code: 'mid_season_confirmation_required', error: 'The season has started.' }))
      .mockResolvedValueOnce(reply(200, { config: {} }))
      .mockResolvedValueOnce(loaded({ rosterPreset: 'beginner' }))
    render(<IDPRosterPanel leagueId="L1" canEdit />)
    fireEvent.click(await screen.findByText('Beginner IDP'))
    fireEvent.click(await screen.findByTestId('mid-season-confirm-accept'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body)).toEqual({ rosterPreset: 'beginner', confirmMidSeasonChange: true })
  })
})
