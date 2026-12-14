// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PlayoffOutlook } from '@/components/core-app/PlayoffOutlook'

const locale = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => locale }))
afterEach(() => {
  locale.language = 'en'
  cleanup()
  vi.unstubAllGlobals()
})

it('shows odds first, explains the sample and clears stale odds on league switch', async () => {
  const outlook = { playoffOdds: 0.68, titleOdds: 0.09, mean: 102, through: 13,
    remaining: 2, played: 3, wins: 2, losses: 1, ties: 0, spots: 4, teams: 8, inProgress: true }
  const load = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ version: 1, outlook }) })
    .mockResolvedValueOnce({ ok: false })
  vi.stubGlobal('fetch', load)
  const { rerender } = render(<PlayoffOutlook leagueId="a" />)
  expect(await screen.findByText('68%')).toBeTruthy()
  expect(screen.getByText('9%')).toBeTruthy()
  expect(screen.getByText('Limited confidence')).toBeTruthy()
  expect(screen.getByText(/Excludes live scores/)).toBeTruthy()
  fireEvent.click(screen.getByText('Why these odds?'))
  expect(screen.getByText(/102.0 points over 3 weeks/).closest('details')?.open).toBe(true)
  rerender(<PlayoffOutlook leagueId="b" />)
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  expect(screen.queryByText('68%')).toBeNull()
  expect(screen.queryByText('0%')).toBeNull()
})

it('shows the Spanish explanation for a single remaining week', async () => {
  locale.language = 'es'
  const outlook = { playoffOdds: 0.4, titleOdds: 0.002, through: 14, mean: 90, played: 4,
    remaining: 1, wins: 2, losses: 2, ties: 0, spots: 4, teams: 8, median: true }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ version: 1, outlook }) }))
  render(<PlayoffOutlook leagueId="a" />)
  expect(await screen.findByText('Confianza limitada')).toBeTruthy()
  expect(screen.getByText('<1%')).toBeTruthy()
  fireEvent.click(screen.getByText('¿Por qué?'))
  expect(screen.getByText(/la última semana/)).toBeTruthy()
  expect(screen.getByText(/contra la mediana/)).toBeTruthy()
})
