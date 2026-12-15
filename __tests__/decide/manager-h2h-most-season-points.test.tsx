/**
 * The older Sleeper league page's "Records book" lists "Most points in a season".
 *
 * The number already existed (`records.mostSeasonPoints`, counted in aggregateH2HSeasons and shown in
 * the Record Book since 2026-12-14); this list did not show it. A payload cached before that date has
 * no such field, so the row must simply be absent then, and the rest of the list must still render.
 */
import React from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagerH2H } from '@/components/decide/ManagerH2H'
import { previewLeagueH2H } from '@/app/e2e/league-settings-hub/h2hPreviewFixture'

const NAMES = ['Ghost Protocol', 'Blitz Brigade', 'Waiver Wizards', 'Bench Mob'] as const

type Sample = ReturnType<typeof previewLeagueH2H>

function sample(): Sample {
  const s = previewLeagueH2H(NAMES)
  if (!s.supported || !s.h2h) throw new Error('fixture: expected a supported league with head-to-head data')
  return s
}

function stubH2H(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (!String(url).startsWith('/api/league/h2h?leagueId=lg-1')) throw new Error(`unexpected request: ${String(url)}`)
      return { ok: true, json: async () => payload } as Response
    }),
  )
}

async function recordsBook() {
  await waitFor(() => expect(screen.getByText(/Records book/)).toBeTruthy())
  const box = screen.getByText(/Records book/).closest('.bdx-panelbox')
  if (!box) throw new Error('records box not found')
  return within(box as HTMLElement)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('older league page: Records book', () => {
  it('shows the manager, the total to two decimals, the season and the weeks it covers', async () => {
    const s = sample()
    if (!s.supported || !s.h2h) throw new Error('unreachable')
    const holder = s.h2h.managers[1]
    s.h2h.records.mostSeasonPoints = { ownerId: holder.ownerId, season: '2023', points: 2118.98, games: 14 }
    stubH2H(s)
    render(<ManagerH2H leagueId="lg-1" />)

    const book = await recordsBook()
    const row = book.getByTestId('h2h-record-most-season-points')
    expect(row.textContent).toContain('Most points in a season')
    expect(row.textContent).toContain(`${holder.name} · 2118.98 in 2023 (14 weeks)`)
  })

  it('sits just above "Best season (avg/wk)", the other season record', async () => {
    const s = sample()
    stubH2H(s)
    render(<ManagerH2H leagueId="lg-1" />)

    const book = await recordsBook()
    const row = book.getByTestId('h2h-record-most-season-points')
    expect(row.nextElementSibling?.textContent).toContain('Best season (avg/wk)')
  })

  it('says "1 week" for a season with a single scored week', async () => {
    const s = sample()
    if (!s.supported || !s.h2h) throw new Error('unreachable')
    s.h2h.records.mostSeasonPoints = { ownerId: s.h2h.managers[0].ownerId, season: '2026', points: 131.5, games: 1 }
    stubH2H(s)
    render(<ManagerH2H leagueId="lg-1" />)

    const row = (await recordsBook()).getByTestId('h2h-record-most-season-points')
    expect(row.textContent).toContain('131.50 in 2026 (1 week)')
    expect(row.textContent).not.toContain('1 weeks')
  })

  it('is absent, with the rest of the list intact, for a payload cached before the field existed', async () => {
    const s = sample()
    if (!s.supported || !s.h2h) throw new Error('unreachable')
    delete s.h2h.records.mostSeasonPoints
    stubH2H(s)
    render(<ManagerH2H leagueId="lg-1" />)

    const book = await recordsBook()
    expect(book.queryByTestId('h2h-record-most-season-points')).toBeNull()
    expect(book.getByText(/Highest week ever/)).toBeTruthy()
    expect(book.getByText(/Best season \(avg\/wk\)/)).toBeTruthy()
  })

  it('keeps the eight-column scoring table inside its own scrolling, focusable region', async () => {
    // Measured in a browser before this wrapper existed: the table made the whole page 104px too
    // wide at 280px. jsdom has no layout, so this holds the structure the measurement relied on.
    stubH2H(sample())
    render(<ManagerH2H leagueId="lg-1" />)
    await recordsBook()

    const region = screen.getByRole('region', { name: 'Scoring profiles' })
    expect(region.style.overflowX).toBe('auto')
    expect(region.getAttribute('tabindex')).toBe('0')
    expect(region.querySelector('table.bdx-stand')).toBeTruthy()
    expect(within(region).getAllByRole('row').length).toBe(NAMES.length + 1)
  })

  it('is absent when the league has no season with enough scored weeks', async () => {
    const s = sample()
    if (!s.supported || !s.h2h) throw new Error('unreachable')
    s.h2h.records.mostSeasonPoints = null
    stubH2H(s)
    render(<ManagerH2H leagueId="lg-1" />)

    expect((await recordsBook()).queryByTestId('h2h-record-most-season-points')).toBeNull()
  })
})
