import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allStarsSGConfig, defaultSGConfig } from '@/lib/survivor-guillotine/config'
import { SurvivorGuillotineLeague } from '@/components/survivor-guillotine/SurvivorGuillotineLeague'

import { SGSeasonBoards } from '@/components/survivor-guillotine/SGSeasonBoards'
import { publicSGRundown } from '@/lib/survivor-guillotine/rundown'
import { sgData } from '@/app/e2e/survivor-guillotine-league/fixtures'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Survivor Guilly league home', () => {
  it('keeps commissioner controls and concealed reward weeks out of a member view', async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith('/operations')
      ? { ok: false, json: async () => ({ error: 'Commissioner access required' }) }
      : { ok: true, json: async () => ({ season: { config: defaultSGConfig(), tribes: [], periodState: null,
        currentPeriod: 0, status: 'setup', periodHistory: {} }, ownRoster: null, teams: [], scores: [],
        powers: [], chops: [] }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SurvivorGuillotineLeague leagueId="league" />)
    // 2026-11-24: no lineup card without a team to play; the tribe controls are 'Tribe decisions'.
    await waitFor(() => expect(screen.getByTestId('sg-visual-set')).toBeTruthy())
    expect(screen.getByRole('heading', { name: 'Tribe decisions' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Commissioner control' })).toBeNull()
    expect(screen.queryByText(/Concealed reward periods/)).toBeNull()
  })

  it('shows the live tribes and their leaders next to the selected week’s published challenge', () => {
    const data = sgData('in_season')
    data.season.config = allStarsSGConfig()
    data.rundown = publicSGRundown({ 5: {
      ceremonyAt: '2026-10-12T15:00:00.000Z',
      selectionStages: [
        { tribeId: 'tribe-0', count: 2, deadlineAt: '2026-10-08T03:59:00.000Z' },
        { tribeId: 'tribe-1', count: 4, deadlineAt: '2026-10-08T19:00:00.000Z' },
        { tribeId: 'tribe-0', count: 3, deadlineAt: '2026-10-09T00:15:00.000Z' },
      ],
      gauntletIdolPlayerId: 'private-idol-player',
    } })
    render(<SGSeasonBoards data={data} />)
    const tribeBoard = screen.getByRole('region', { name: 'Tribes & managers' })
    expect(within(tribeBoard).getByRole('heading', { name: 'New Era' })).toBeTruthy()
    expect(within(tribeBoard).getByRole('heading', { name: 'Old School' })).toBeTruthy()
    expect(within(tribeBoard).getAllByText('Tribe leader')).toHaveLength(2)
    const challengeBoard = screen.getByRole('region', { name: 'Challenges & rewards' })
    fireEvent.change(within(challengeBoard).getByLabelText('Scoring week'), { target: { value: '5' } })
    expect(within(challengeBoard).getByText('4 matchups')).toBeTruthy()
    expect(within(challengeBoard).getByText(/25 FAAB per member/)).toBeTruthy()
    expect(JSON.stringify(data.rundown)).not.toContain('private-idol-player')
    fireEvent.change(within(challengeBoard).getByLabelText('Scoring week'), { target: { value: '7' } })
    expect(within(challengeBoard).getByText('Roster expansion: +1 FLEX and +1 bench.')).toBeTruthy()
  })
})
