/**
 * @vitest-environment jsdom
 *
 * The History tab's "Most points" line. A real best ball Guilly league, still being played, read
 * "Most points: sunroofsuperman (0.0 pts)": nobody's points are on record until the season is over.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock('@/components/league/SeasonDetailView', () => ({ SeasonDetailView: () => null }))
vi.mock('@/components/league/SeasonRecapView', () => ({ SeasonRecapView: () => null }))
vi.mock('@/components/league/HistoricalDraftBoard', () => ({ HistoricalDraftBoard: () => null }))

import { HistoryTab } from '@/app/league/[leagueId]/tabs/HistoryTab'

const league = { id: 'L', name: 'BB Guilly', sport: 'NFL', season: 2026, status: 'in_season', teamCount: 2, scoring: 'PPR', settings: {} } as never

function serve(points: [number, number]) {
  const teamRecords = [
    { rank: 1, managerName: 'sunroofsuperman', pointsFor: points[0] },
    { rank: 2, managerName: 'Ridgewalker', pointsFor: points[1] },
  ]
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ seasons: [{ id: 's', season: 2026, status: 'in_season', teamRecords }], allTimeStandings: [] }) })))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Most points', () => {
  it('🛑 is not claimed for anybody while every score on record is zero', async () => {
    serve([0, 0])
    render(<HistoryTab league={league} />)
    await waitFor(() => expect(screen.getByText(/2 teams/)).toBeTruthy())
    expect(document.body.textContent).not.toMatch(/Most points/)
  })

  it('names the top scorer once there are points', async () => {
    serve([1500.2, 1620.5])
    render(<HistoryTab league={league} />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Most points: Ridgewalker \(1620\.5 pts\)/))
  })
})
