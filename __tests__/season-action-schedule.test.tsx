import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import SeasonActionSchedule from '@/components/specialty-automation/SeasonActionSchedule'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('does not request jobs for other formats', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<SeasonActionSchedule leagueId="L" leagueType="redraft" season={2026} />)
  expect(container.querySelector('form')).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})

it('shows local time and does not opt a Devy league into expiration', async () => {
  const fetcher = vi.fn(async (_url: string, _options: RequestInit) => ({ ok: true, json: async () => ({ jobs: [] }) }))
  vi.stubGlobal('fetch', fetcher)
  render(<SeasonActionSchedule leagueId="L" leagueType="devy" season={2026} />)
  const date = screen.getByLabelText('Local date and time')
  fireEvent.change(date, { target: { value: '2099-01-10T18:00' } })
  fireEvent.submit(date.closest('form')!)
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Schedule updated.'))
  expect(JSON.parse(String(fetcher.mock.calls[0]![1].body))).toEqual({
    scheduledFor: new Date('2099-01-10T18:00').toISOString(),
    action: { kind: 'devy_sync', season: 2026, expireRights: false },
  })
})

it('offers the three salary phases and prevents accidental backdating', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<SeasonActionSchedule leagueId="L" variant="salary_cap" season={2026} />)
  expect(container.querySelectorAll('option')).toHaveLength(3)
  fireEvent.submit(container.querySelector('form')!)
  expect(screen.getByRole('status').textContent).toBe('Choose a future time.')
  expect(fetcher).not.toHaveBeenCalled()
})
