import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsScreen } from '@/components/core-app/screens/LeagueSettingsScreen'
import { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'

const mocks = vi.hoisted(() => ({ access: vi.fn(), league: vi.fn(), season: vi.fn() }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: mocks.access }))
vi.mock('@/lib/prisma', () => ({
  prisma: { league: { findUnique: mocks.league }, redraftSeason: { findUnique: mocks.season } },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/league-settings/hub/LeagueSettingsHub', () => ({ LeagueSettingsHub: () => null }))

const league = { id: 'a', name: 'Test', platform: 'manual', sport: 'NFL', isCommissioner: true }
const settings = {
  scoringSettings: { rules: { ppr: 1, interceptionThrown: -2 } },
  nfl_scoring_config: { rules: { reception: 0.5, interception_thrown: -1 } },
}
const row = { ...league, leagueType: 'redraft', leagueVariant: null, settings, season: 2026 }
const season = { sport: 'NFL', status: 'active', currentWeek: 14, totalWeeks: 17 }
const load = (language = 'en') => readScoringPreview('a', 'user', language)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue(true)
  mocks.league.mockResolvedValue(row)
  mocks.season.mockResolvedValue(season)
})
afterEach(cleanup)

describe('Commissioner scoring preview', () => {
  it('checks scoring scope before reading settings and never returns the league payload', async () => {
    mocks.access.mockResolvedValueOnce(false)
    expect(await load()).toBeNull()
    expect(mocks.access).toHaveBeenCalledWith('a', 'user', 'scoring')
    expect(mocks.league).not.toHaveBeenCalled()
    expect(mocks.season).not.toHaveBeenCalled()
    const preview = await load()
    expect(preview).toMatchObject({ season: 2026, window: { from: 15, through: 17 } })
    expect(preview).not.toHaveProperty('settings')
    expect(preview?.rows).toHaveLength(2)
  })

  it.each([{ platform: 'sleeper' }, { sport: 'NBA' }, { leagueVariant: 'survivor_guillotine' },
    { bestBallMode: true }, { guillotineMode: true }, { isDynasty: true }, { settings: {} }])(
    'skips unsupported or conflict-free settings %o', async patch => {
      mocks.league.mockResolvedValue({ ...row, ...patch })
      expect(await load()).toBeNull()
      expect(mocks.season).not.toHaveBeenCalled()
    })

  it('shows both weights and recalculates only the example, including zero, invalid input and reset', async () => {
    const preview = await load()
    const before = JSON.stringify(preview)
    render(<LeagueSettingsScreen league={league} userId="user" scoringPreview={preview} />)
    fireEvent.click(screen.getByText('Compare scoring rules'))
    expect(screen.getByText(/weeks 15–17/)).toBeTruthy()
    const input = screen.getByLabelText('Example count for reception')
    const totals = () => screen.getByText('Example points').parentElement!.textContent
    expect(totals()).toContain('Games 1Setup 2Change +1')
    fireEvent.change(input, { target: { value: '0' } })
    expect(totals()).toContain('Games -1Setup -2Change -1')
    fireEvent.change(input, { target: { value: '-1' } })
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByText('Example points')).toBeNull()
    fireEvent.click(screen.getByText('Reset example'))
    expect(totals()).toContain('Change +1')
    expect(JSON.stringify(preview)).toEqual(before)
    expect(mocks.league).toHaveBeenCalledTimes(1)
  })

  it('does not display a preview if the rail switches to an imported league or a member', async () => {
    const preview = await load()
    for (const patch of [{ isCommissioner: false }, { platform: 'sleeper' }, { sport: 'NBA' }]) {
      render(<LeagueSettingsScreen league={{ ...league, ...patch }} userId="user" scoringPreview={preview} />)
      expect(screen.queryByText('Compare scoring rules')).toBeNull()
      cleanup()
    }
  })

  it('localizes all labels and declines to suggest a date after the last week', async () => {
    mocks.season.mockResolvedValue({ ...season, currentWeek: 17 })
    const preview = await load('es')
    render(<LeagueSettingsScreen league={league} userId="user" language="es" scoringPreview={preview} />)
    fireEvent.click(screen.getByText('Comparar reglas de puntuación'))
    expect(screen.getByText('0,5')).toBeTruthy()
    expect(screen.getByLabelText('Cantidad de ejemplo para intercepción lanzada')).toBeTruthy()
    expect(screen.getByText(/No hay próximas semanas/)).toBeTruthy()
  })
})
