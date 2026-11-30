/**
 * The rookie draft card on Draft Pick Settings (census 2026-11-30): rounds, type, auto-open, opening day and
 * start were only on `DynastySettingsPanel`, which nothing mounts, so a commissioner could change none of them.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'

import { RookieDraftSettingsCard, rookieDraftPatch } from '@/app/league/[leagueId]/components/settings/RookieDraftSettingsCard'

const effective = {
  rookieDraftRounds: 4, rookieDraftType: 'linear', rookieDraftAutoOpen: false,
  rookieDraftCustomOpenDate: null, rookieDraftAutoStartDays: null, rookieDraftWindowLabel: 'May',
}
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? new Response(JSON.stringify({ ok: true }), { status: 200 })
      : new Response(JSON.stringify({ effective }), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the rookie draft card', () => {
  it('shows the saved rules and saves only what changed', async () => {
    const view = render(<RookieDraftSettingsCard leagueId="L1" canEdit lang="en" />)
    const rounds = (await view.findByTestId('rookie-draft-rounds')) as HTMLSelectElement
    expect(rounds.value).toBe('4')
    expect((view.getByTestId('rookie-draft-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(rounds, { target: { value: '5' } })
    fireEvent.change(view.getByTestId('rookie-draft-type'), { target: { value: 'snake' } })
    fireEvent.click(view.getByTestId('rookie-draft-save'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const [url, init] = fetchMock.mock.calls[1]!
    expect(url).toBe('/api/leagues/L1/dynasty-settings')
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ rookieDraftRounds: 5, rookieDraftType: 'snake' })
    expect(await view.findByRole('status')).toHaveProperty('textContent', 'Saved. Members see the change on the league home.')
  })

  it('opening day and start appear once auto-open is on', async () => {
    const view = render(<RookieDraftSettingsCard leagueId="L1" canEdit lang="es" />)
    const auto = await view.findByTestId('rookie-draft-auto-open')
    expect(view.queryByTestId('rookie-draft-auto-start')).toBeNull()
    expect(view.getByText('Ventana del draft de novatos de este deporte: May.')).toBeTruthy()
    fireEvent.change(auto, { target: { value: 'on' } })
    fireEvent.change(view.getByTestId('rookie-draft-auto-start'), { target: { value: '7' } })
    expect([...(view.getByTestId('rookie-draft-auto-start') as HTMLSelectElement).options].map((o) => o.textContent))
      .toEqual(['Cuando pulse Empezar', '3 días después de abrirse', '7 días después de abrirse', '14 días después de abrirse'])
  })

  it('shows the server’s refusal (a traded pick in a removed round)', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Response(JSON.stringify({ error: '1 traded pick in round 4 would disappear. Keep at least 4 rounds, or undo those trades first.' }), { status: 409 })
        : new Response(JSON.stringify({ effective }), { status: 200 }),
    )
    const view = render(<RookieDraftSettingsCard leagueId="L1" canEdit lang="en" />)
    fireEvent.change(await view.findByTestId('rookie-draft-rounds'), { target: { value: '3' } })
    fireEvent.click(view.getByTestId('rookie-draft-save'))
    expect((await view.findByRole('status')).textContent).toMatch(/^1 traded pick in round 4 would disappear/)
  })

  it('a member sees the rules read-only', async () => {
    const view = render(<RookieDraftSettingsCard leagueId="L1" canEdit={false} lang="en" />)
    expect(((await view.findByTestId('rookie-draft-rounds')) as HTMLSelectElement).disabled).toBe(true)
    expect(view.queryByTestId('rookie-draft-save')).toBeNull()
  })

  it('clearing the custom date sends null', () => {
    const base = { rounds: 4, type: 'linear' as const, autoOpen: true, customOpenDate: '2027-05-01', autoStartDays: null }
    expect(rookieDraftPatch(base, { ...base, customOpenDate: '' })).toEqual({ rookieDraftCustomOpenDate: null })
  })
})
