import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import LeagueWeekCheck from '@/components/specialty-automation/LeagueWeekCheck'
import { checkLeagueWeek } from '@/lib/season-week/checkLeagueWeek'

const h = vi.hoisted(() => ({ slate: vi.fn(), games: vi.fn() }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findFirst: async () => ({ season: 2026, leagueType: 'dynasty' }) },
  redraftSeason: { findUnique: async () => ({ id: 's', status: 'active', sport: 'NCAABB', currentWeek: 6, playoffStartWeek: 16 }) },
  redraftRoster: { findMany: async () => [] }, redraftMatchup: { findMany: h.games },
} }))
vi.mock('@/lib/season-week/deriveDailySportSeasonStart', () => ({ ensureDailySportSeasonStart: vi.fn() }))
vi.mock('@/lib/season-week/dailySportSeasonStarts', () => ({
  resolveDailySportWeekWindow: () => ({ start: '2026-12-07', end: '2026-12-14' }),
}))
vi.mock('@/lib/redraft/weekFinalizer', () => ({ readWeekSlate: h.slate }))
afterEach(() => { vi.clearAllMocks(); cleanup(); vi.unstubAllGlobals() })

it('reads the same college schedule as the finalizer only when a matchup is open', async () => {
  h.games.mockResolvedValue([{ status: 'final' }, { status: 'in_progress' }])
  h.slate.mockResolvedValueOnce({ games: 95, unfinished: 2 }).mockResolvedValueOnce({ games: 0, unfinished: 0 })
  expect(await checkLeagueWeek('L', 'owner')).toMatchObject({ week: 6, games: 2, unfinished: 1, providerPending: 2 })
  expect(h.slate).toHaveBeenCalledWith(expect.anything(), {
    sport: 'NCAAB', season: 2026, week: 6, seasonType: 'regular',
    dateWindow: { start: new Date('2026-12-07'), end: new Date('2026-12-14') },
  })
  expect(await checkLeagueWeek('L', 'owner')).toMatchObject({ providerPending: null })
  h.games.mockResolvedValue([{ status: 'completed' }])
  expect(await checkLeagueWeek('L', 'owner')).toMatchObject({ unfinished: 0 })
  expect(h.slate).toHaveBeenCalledTimes(2)
})

it('fetches only on request and does not leave old evidence visible on an access failure', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ check: {
    kind: 'weekly', week: 6, games: 27, unfinished: 27, providerPending: 2, noStarters: null, mismatched: 0,
  } }) }).mockResolvedValueOnce({ ok: false })
  vi.stubGlobal('fetch', fetcher)
  render(<LeagueWeekCheck leagueId="L" />)
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button'))
  await screen.findByText('2 provider games awaiting final status')
  expect(fetcher).toHaveBeenCalledWith('/api/leagues/L/specialty-automation/schedule?check=week', { cache: 'no-store' })
  fireEvent.click(screen.getByRole('button'))
  await screen.findByText(/Verify owner access/)
  expect(screen.queryByText(/provider games/)).toBeNull()
})
