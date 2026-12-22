// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DraftInventorySettings, DispersalChoices } from '@/components/app/draft-room/DraftInventorySettings'
import type { DraftSessionSnapshot } from '@/lib/live-draft-engine/types'

let language = 'en'
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language }),
}))

afterEach(() => { language = 'en'; cleanup(); vi.unstubAllGlobals() })

it('sends the observed session version, selected lots and FAAB amount without a client owner', async () => {
  const view = {
    sessionId: 's', version: 8, copies: 1, teams: 3, canDisperse: true, unavailable: 0,
    options: [
      { key: 'budget', label: 'Blue FAAB', max: 21, selected: false },
      { key: 'pick', label: 'Blue future pick', selected: false },
    ],
  }
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json(view))
  vi.stubGlobal('fetch', send)
  const saved = vi.fn()
  render(<DraftInventorySettings leagueId="l" onSaved={saved} />)
  fireEvent.click(screen.getByText('Player copies and dispersal assets'))
  fireEvent.change(await screen.findByLabelText('Copies per player'), { target: { value: '2' } })
  fireEvent.click(screen.getByLabelText(/Blue FAAB \(up to/))
  fireEvent.change(screen.getByLabelText('Blue FAAB amount'), { target: { value: '9' } })
  fireEvent.click(screen.getByLabelText('Blue future pick'))
  fireEvent.click(screen.getByText('Save inventory'))
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
  const [url, request] = send.mock.calls.at(-1)!
  expect(url).toBe('/api/leagues/l/draft/inventory')
  expect(request.method).toBe('PUT')
  expect(JSON.parse(String(request.body))).toEqual({
    sessionId: 's', version: 8, copies: 2, selections: [{ key: 'budget', amount: 9 }, { key: 'pick' }],
  })
})

it('disables the on-clock team’s own lot and reports stale claims before refreshing', async () => {
  const session = {
    currentPick: { rosterId: 'blue', overall: 3 },
    slotOrder: [{ rosterId: 'blue', displayName: 'Blue' }, { rosterId: 'gold', displayName: 'Gold' }],
    dispersalAssets: [{ id: 'a', name: '9 FAAB', sourceRosterId: 'blue' }, { id: 'b', name: '2027 pick', sourceRosterId: 'gold' }],
  } as DraftSessionSnapshot
  const refresh = vi.fn(async () => true)
  const send = vi.fn(async () => Response.json({ error: 'Board changed' }, { status: 409 }))
  vi.stubGlobal('fetch', send)
  render(<DispersalChoices session={session} leagueId="l" canDraft offline={false} refresh={refresh} />)
  fireEvent.click(screen.getByText(/Available dispersal assets/))
  fireEvent.click(screen.getByText(/9 FAAB/))
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/2027 pick/))
  expect((await screen.findByRole('alert')).textContent).toBe('Board changed')
  expect(refresh).toHaveBeenCalledOnce()
})

it('shows Spanish pick ownership and stale version guidance', async () => {
  language = 'es'
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({
      sessionId: 's', version: 1, copies: 1, teams: 2, canDisperse: true, unavailable: 0,
      options: [{ key: 'pick', label: 'Blue pick', labelEs: 'Blue · Selección de 2027, ronda 1', selected: false }],
    }))
    .mockResolvedValueOnce(Response.json({ error: 'The draft changed. Reload inventory before saving.' }, { status: 409 })))
  render(<DraftInventorySettings leagueId="l" />)
  fireEvent.click(screen.getByText('Copias de jugadores y activos de dispersión'))
  fireEvent.click(await screen.findByLabelText(/Blue · Selección de 2027/))
  fireEvent.click(screen.getByText('Guardar inventario'))
  await screen.findByText(/El draft cambió/)
  expect(screen.queryByText(/The draft changed/)).toBeNull()
})

it('allows another attempt after a rejected board refresh', async () => {
  language = 'es'
  const session = {
    currentPick: { rosterId: 'blue', overall: 3 },
    slotOrder: [{ rosterId: 'gold', displayName: 'Gold' }],
    dispersalAssets: [{ id: 'b', name: '2027 pick', nameEs: 'Selección de 2027', sourceRosterId: 'gold' }],
  } as DraftSessionSnapshot
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
  const refresh = vi.fn().mockRejectedValue(new Error('offline'))
  render(<DispersalChoices session={session} leagueId="l" canDraft offline={false} refresh={refresh} />)
  fireEvent.click(screen.getByText(/Activos de dispersión disponibles/))
  const claim = screen.getByText('Seleccionar Selección de 2027 de Gold') as HTMLButtonElement
  fireEvent.click(claim)
  await screen.findByText('Vuelve a cargar el tablero.')
  expect(claim.disabled).toBe(false)
})
