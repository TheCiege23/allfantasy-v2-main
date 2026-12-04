import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { leagueOpsView, leagueOpsViewsFor } from '@/lib/league-settings-home/leagueOpsViews'

/**
 * League care on the Commissioner Hub (2026-12-02): the tools that lived only on the old /core/commissioner screen,
 * opening in place for native and imported leagues alike.
 */
vi.mock('@/components/league-settings/hub/LeagueOpsEditor', () => ({
  LeagueOpsEditor: (p: { view: string; native: boolean }) => <div data-testid="ops-body" data-view={p.view} data-native={String(p.native)} />,
}))
import { LeagueOpsList } from '@/components/league-settings/hub/LeagueOpsList'

afterEach(cleanup)

describe('which tools a league gets (where the old screen drew them)', () => {
  it('an AllFantasy league gets all of them', () => {
    expect(leagueOpsViewsFor(null)).toEqual(['autopilot', 'deadlines', 'integrity', 'recap', 'listing', 'disputes', 'rollover'])
  })
  it('Sleeper: no AllFantasy autopilot or rollover; integrity and the recap run there', () => {
    expect(leagueOpsViewsFor('Sleeper')).toEqual(['deadlines', 'integrity', 'recap', 'listing', 'disputes'])
  })
  it('ESPN reads kickoff captures but runs no recap; Yahoo gets neither', () => {
    expect(leagueOpsViewsFor('ESPN')).toEqual(['deadlines', 'integrity', 'listing', 'disputes'])
    expect(leagueOpsViewsFor('Yahoo')).toEqual(['deadlines', 'listing', 'disputes'])
  })
  it('an unknown view opens the deadline autopilot, not a blank card', () => {
    expect(leagueOpsView('nope')).toBe('deadlines')
    expect(leagueOpsView('disputes')).toBe('disputes')
  })
})

describe('the card', () => {
  it('mounts a tool only once its row is opened, and closes it again', () => {
    render(<LeagueOpsList leagueId="L1" importedFrom={null} />)
    expect(screen.queryByTestId('ops-body')).toBeNull()
    fireEvent.click(screen.getByTestId('hub-ops-disputes'))
    expect(screen.getByTestId('ops-body').getAttribute('data-view')).toBe('disputes')
    expect(screen.getByTestId('hub-ops-disputes').getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByTestId('hub-ops-disputes'))
    expect(screen.queryByTestId('ops-body')).toBeNull()
  })

  it('an imported league opens the listing in its imported form', () => {
    render(<LeagueOpsList leagueId="L1" importedFrom="Sleeper" />)
    expect(screen.queryByTestId('hub-ops-autopilot')).toBeNull()
    fireEvent.click(screen.getByTestId('hub-ops-listing'))
    expect(screen.getByTestId('ops-body').getAttribute('data-native')).toBe('false')
  })

  it('the editor draws the same components the old screen did', () => {
    const src = readFileSync(resolve(__dirname, '../../components/league-settings/hub/LeagueOpsEditor.tsx'), 'utf8')
    for (const c of ['AutomationOverview', 'OffseasonCalendar', 'NativeAutoSubsCommissioner', 'InactiveManagerCommissioner', 'FillEmptyStarters', 'EliminatedLineups', 'IrAutoMove', 'OrphanAuction', 'DeadlineAutopilot', 'LineupIntegrity', 'WeeklyRecapReview', 'FindLeagueListingCard', 'ExternalListingCard', 'DisputeDesk', 'RolloverWizard']) {
      expect(src, c).toMatch(new RegExp(`<${c} leagueId=\\{leagueId\\} />`))
    }
  })
})
