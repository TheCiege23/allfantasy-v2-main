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

it('explains the proposed edit, the new value gap and the two projected outcomes without sending it', async () => {
  const data = { ...result, values: { give: 60, get: 100 },
    lineups: { reason: null, season: '2026', week: 9, points: [
      { before: 100, after: 95, delta: -5, uncovered: ['RB'] }, { before: 100, after: 110, delta: 10, covered: ['QB'] },
    ] },
    teams: [{ size: result.teams[0].size, focus: { wins: 7, losses: 1, ties: 0, focus: 'contend' } },
      { size: result.teams[0].size }],
    guidance: { status: 'search', picks: [], counter: {
      from: 0, add: 'Bench QB', remove: 'Starting QB', give: 98, get: 100, gains: [0, 9],
    } },
  }
  const send = vi.fn().mockResolvedValue({ ok: true, json: async () => data })
  vi.stubGlobal('fetch', send)
  render(<TradeOfferReviewPanel {...props} />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('Replace Starting QB with Bench QB')).toBeTruthy()
  expect(screen.getByText(/Contender lean/)).toBeTruthy()
  expect(screen.getByText(/Loses its last backup · RB/)).toBeTruthy()
  expect(screen.getByText('League value gap · 40 → 2')).toBeTruthy()
  expect(screen.getByText(/Rivals \+9/)).toBeTruthy()
  expect(send).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('button')).toHaveLength(1)
})

it('keeps a stale edit out of the draft and asks for a new review', async () => {
  const onApply = vi.fn(() => false)
  const send = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    issue: null, checked: '2026-12-15T12:00:00Z', values: { give: 60, get: 100 }, lineups: { reason: 'drops' },
    teams: [0, 1].map(() => ({ size: { before: 2, after: 2, limit: 3, drops: 0 } })),
    guidance: { status: 'search', picks: [], counter: {
      from: 0, add: 'Dalton Kincaid', remove: 'Jahmyr Gibbs', give: 98, get: 100, gains: [0, 9],
      edit: { from: 0, addId: 'p2', removeId: 'p1' },
    } },
  }) })
  vi.stubGlobal('fetch', send)
  render(<TradeOfferReviewPanel {...props} onApply={onApply} />)
  fireEvent.click(screen.getByRole('button'))
  fireEvent.click(await screen.findByRole('button', { name: 'Apply to draft' }))
  expect(screen.getByText(/The roster or offer changed/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Apply to draft' })).toBeNull()
  expect(send).toHaveBeenCalledOnce()
})

it('explains pick scenarios and inherited protection in Spanish without offering a counter', async () => {
  prefs.language = 'es'
  const data = { ...result, terms: true, guidance: { status: 'terms', picks: [
    { index: 0, sent: true, year: 2027, round: 2, terms: { kind: 'protected', top: 4, action: 'rolls_over' } },
    { index: 1, sent: false, year: 2028, round: 1, terms: { kind: 'conditional', event: 'makes_playoffs', action: 'becomes_round', round: 2 } },
  ] } }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }))
  render(<TradeOfferReviewPanel {...props} />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText(/primeras 4/)).toBeTruthy()
  expect(screen.getByText(/la selección cambia a la ronda 2/)).toBeTruthy()
  expect(screen.queryByText('Contraoferta sugerida')).toBeNull()
})
