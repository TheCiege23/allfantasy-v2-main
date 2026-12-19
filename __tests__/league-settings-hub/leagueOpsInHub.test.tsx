import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { leagueOpsView, leagueOpsViewsFor, opsExtrasOf, type LeagueOpsData } from '@/lib/league-settings-home/leagueOpsViews'

/**
 * League care on the Commissioner Hub (2026-12-02): the tools that lived only on the old /core/commissioner screen,
 * opening in place for native and imported leagues alike.
 */
vi.mock('@/components/league-settings/hub/LeagueOpsEditor', () => ({
  LeagueOpsEditor: (p: { view: string; native: boolean; data?: unknown }) => (
    <div data-testid="ops-body" data-view={p.view} data-native={String(p.native)} data-has-data={String(Boolean(p.data))} />
  ),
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

describe('the editors that need server data (2026-12-02: the old screen retired for imported leagues too)', () => {
  const data = (over: Partial<LeagueOpsData> = {}): LeagueOpsData => ({
    recipes: { values: {}, saved: false, updatedAt: null, sendEnabled: false, catalog: [], chimmySpeaksUp: true } as unknown as LeagueOpsData['recipes'],
    publicStandings: { enabled: false, url: '/standings/L1' },
    formatTemplate: null,
    waiverBudget: null,
    depth: null,
    ...over,
  })

  it('not listed until the hub’s read arrives, rather than listed and empty', () => {
    expect(leagueOpsViewsFor('Yahoo', null)).not.toContain('automations')
    expect(leagueOpsViewsFor('Yahoo', null)).not.toContain('public')
  })

  it('automations and public standings for every league; the template only when there is one', () => {
    expect(leagueOpsViewsFor(null, opsExtrasOf(data()))).toEqual(['autopilot', 'automations', 'deadlines', 'integrity', 'recap', 'public', 'listing', 'disputes', 'rollover'])
    expect(leagueOpsViewsFor('Sleeper', opsExtrasOf(data({ formatTemplate: { key: 'redraft' } as unknown as LeagueOpsData['formatTemplate'] }))))
      .toEqual(['automations', 'deadlines', 'integrity', 'recap', 'public', 'template', 'listing', 'disputes'])
  })

  it('the waiver budget only where the host records none (settable here)', () => {
    expect(leagueOpsViewsFor('Yahoo', opsExtrasOf(data({ waiverBudget: { value: 100, settableHere: true } })))).toContain('budget')
    expect(leagueOpsViewsFor('Sleeper', opsExtrasOf(data({ waiverBudget: { value: 100, settableHere: false } })))).not.toContain('budget')
  })

  it('the rows hand their data to the editor', () => {
    render(<LeagueOpsList leagueId="L1" importedFrom="Yahoo" data={data()} />)
    fireEvent.click(screen.getByTestId('hub-ops-public'))
    expect(screen.getByTestId('ops-body').getAttribute('data-has-data')).toBe('true')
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
    expect(src).toMatch(/<AutomationRecipes leagueId=\{leagueId\} recipes=\{data\.recipes\} plain=\{plain\} onOnCount=\{onOnCount\} \/>/)
    expect(src).toMatch(/<CoreDepthLock\s+access=\{locked\}\s+showExample\s+what=\{lockSubjectText\('Automations', language\)\}\s+benefit=\{[^}]+\}\s+lang=\{language\}\s*\/>/)
    expect(src).toMatch(/<PublishStandingsToggle leagueId=\{leagueId\} enabled=\{data\.publicStandings\.enabled\} url=\{data\.publicStandings\.url\} \/>/)
    expect(src).toMatch(/<FormatTemplateControl leagueId=\{leagueId\} template=\{data\.formatTemplate\} \/>/)
    expect(src).toMatch(/<WaiverBudgetControl leagueId=\{leagueId\} initial=\{data\.waiverBudget\.value\} \/>/)
    for (const c of ['AutomationOverview', 'OffseasonCalendar', 'NativeAutoSubsCommissioner', 'InactiveManagerCommissioner', 'FillEmptyStarters', 'EliminatedLineups', 'IrAutoMove', 'OrphanAuction', 'DeadlineAutopilot', 'LineupIntegrity', 'WeeklyRecapReview', 'FindLeagueListingCard', 'ExternalListingCard', 'DisputeDesk', 'RolloverWizard']) {
      expect(src, c).toMatch(new RegExp(`<${c} leagueId=\\{leagueId\\} />`))
    }
  })
})

describe('the old /core/commissioner?league=X screen', () => {
  const page = readFileSync(resolve(__dirname, '../../app/core/(shell)/[[...screen]]/page.tsx'), 'utf8')
  const handler = readFileSync(resolve(__dirname, '../../app/api/leagues/[leagueId]/commissioner-hub/handler.ts'), 'utf8')

  it('renders the complete Hub on the Core route without going through the league settings tab', () => {
    expect(page).toContain('<CommissionerHub data={commissionerHub} lineups={hubLineups} language={hubLanguage} />')
    expect(page).not.toMatch(/redirect\([^\n]*commissionerHub\.league\.id/)
  })

  it('the hub’s queue read carries the editors’ data, from the same call', () => {
    expect(handler).toMatch(/recipes: hub\.recipes,/)
    expect(handler).toMatch(/publicStandings: hub\.publicStandings,/)
    expect(handler).toMatch(/formatTemplate: hub\.formatTemplate \?\? null,/)
    expect(handler).toMatch(/waiverBudget: hub\.league\.waiverBudget \?\? null,/)
    expect(handler).toMatch(/depth: hub\.depth \?\? null,/)
    expect(handler).toMatch(/NextResponse\.json\(\{ tasks: hub\.tasks, extras, snapshot, roto: Boolean\(hub\.roto\), agenda: commissionerAgendaData\(hub\) \}/)
  })
})
