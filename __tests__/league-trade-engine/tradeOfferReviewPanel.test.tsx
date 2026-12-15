// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TradeOfferReviewPanel } from '@/components/core-app/screens/TradeOfferReviewPanel'

const prefs = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => prefs }))
afterEach(() => {
  cleanup()
  prefs.language = 'en'
  vi.unstubAllGlobals()
})

const props = { leagueId: 'L', proposerRosterId: 'a', receiverRosterId: 'b', partnerName: 'Rivals',
  assets: [{ itemType: 'player', itemReference: 'p', fromRosterId: 'a', toRosterId: 'b', metadata: { value: 99 } }] }
const result = {
  issue: null, checked: '2026-12-15T12:00:00Z', lineups: { reason: 'drops' }, values: null,
  teams: [{ size: { before: 3, after: 2, limit: 3, drops: 0 } },
    { size: { before: 3, after: 4, limit: 3, drops: 1 },
      cap: { year: 2026, spaceBefore: 40, spaceAfter: 20, violation: 'ceiling', violationYear: 2027 } }],
}

it('loads only on request, strips display prices and clears results for a changed deal', async () => {
  const send = vi.fn().mockResolvedValue({ ok: true, json: async () => result })
  vi.stubGlobal('fetch', send)
  const { rerender } = render(<TradeOfferReviewPanel {...props} />)
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Check both teams' }))
  expect(await screen.findByText('Rivals')).toBeTruthy()
  expect(screen.getByText('Over the salary cap · 2027')).toBeTruthy()
  expect(screen.getByText('Drops needed before accepting · 1')).toBeTruthy()
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][0]).toBe('/api/leagues/L/trades/offer-review')
  expect(send.mock.calls[0][1].body).not.toContain('value')
  rerender(<TradeOfferReviewPanel {...props} assets={[{ ...props.assets[0], itemReference: 'q' }]} />)
  expect(screen.queryByText('Rivals')).toBeNull()
})

it('localizes refusals, preserves pick terms and aborts a pending retry on unmount', async () => {
  prefs.language = 'es'
  const send = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ issue: 'protection' }) })
    .mockImplementationOnce(() => new Promise(() => {}))
  vi.stubGlobal('fetch', send)
  const pickTerms = { protection: 'top3' }
  const { unmount } = render(<TradeOfferReviewPanel {...props}
    assets={[{ ...props.assets[0], itemType: 'future_pick', metadata: { pickTerms, value: 1 } }]} />)
  fireEvent.click(screen.getByRole('button', { name: 'Revisar ambos equipos' }))
  expect(await screen.findByText(/Verifica las protecciones/)).toBeTruthy()
  expect(JSON.parse(send.mock.calls[0][1].body).assets[0].metadata).toEqual({ pickTerms })
  fireEvent.click(screen.getByRole('button', { name: 'Volver a revisar' }))
  unmount()
  expect(send.mock.calls[1][1].signal.aborted).toBe(true)
})
