// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PlayoffOutlook } from '@/components/core-app/PlayoffOutlook'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
afterEach(() => {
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
