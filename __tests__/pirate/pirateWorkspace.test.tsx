/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'

const ids = ['pirate','matchups','schedule','war_room','roster','waivers','standings','tracker',
  'trades','trade_ideas','news','draft_intel','settings','commissioner']
const league = {
  id: 'fixture', name: 'Harbor League', platform: 'allfantasy', sport: 'NFL', season: 2026,
  teamCount: 14, format: 'redraft', scoring: 'PPR', currentWeek: 6, lifecycleState: 'in_season',
  leagueVariant: 'pirate', leagueType: 'pirate',
} as UserLeague

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
  HTMLDialogElement.prototype.close ??= function () {}
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function view(active: string, commissioner = true, pirate = true) {
  const selected = pirate ? league : { ...league, leagueType: 'redraft', leagueVariant: 'redraft' } as UserLeague
  const tabs = ids.filter(id => (pirate || id !== 'pirate') && (commissioner || id !== 'tracker')).map(id => ({ id, label: id }))
  const onSelectTab = vi.fn()
  const { container } = render(
    <NativeLeagueWorkspace native league={selected} leagues={[selected]} tabs={tabs} activeTab={active}
      isCommissioner={commissioner} onSelectTab={onSelectTab} onOpenSettings={vi.fn()} leftPanel={null} rightPanel={null}>
      <p>Active screen</p>
    </NativeLeagueWorkspace>,
  )
  return { container, onSelectTab }
}

it.each(ids)('keeps the correct group and section selected on %s', active => {
  const { container, onSelectTab } = view(active)
  expect(container.querySelector('.nl-workspace[data-pirate=true] .nl-pirate-season')?.textContent).toContain('Pirate League')
  expect(container.querySelector('.nl-phase')).toBeNull()
  expect(container.querySelectorAll('.nl-pc-tabs [data-nav-group=league] button')).toHaveLength(7)
  const tab = container.querySelector('.nl-pc-tabs [aria-current=page]')
  expect(tab).toBeTruthy()
  const sub = container.querySelector('.nl-subtabs [aria-current=page]')
  expect(sub?.getAttribute('data-subtab') ?? tab?.getAttribute('data-nav-tab')).toBe(active)
  fireEvent.click(container.querySelector('.nl-pirate-deck-link')!)
  expect(onSelectTab).toHaveBeenLastCalledWith('pirate')
})

it('keeps commissioner tools out of the manager navigation', () => {
  const { container } = view('settings', false)
  expect(container.querySelector('[data-subtab=commissioner]')).toBeNull()
  expect(container.querySelector('.nl-more-dialog')?.textContent).not.toContain('Commissioner tools')
})

it('does not add a Pirate heading or shortcut to ordinary redraft', () => {
  const { container } = view('roster', true, false)
  expect(container.querySelector('[data-pirate=true], .nl-pirate-season, .nl-pirate-deck-link')).toBeNull()
})

it('prioritizes a real pending claim over the default roster action and keeps both buttons', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    action: { label: 'Choose your player', week: 6, deadline: '2099-10-19T12:00:00.000Z' },
  }))))
  render(<PirateActionLauncher leagueId="example" primary="protections" live />)
  const nav = screen.getByRole('navigation', { name: 'Pirate actions', hidden: true })
  await within(nav).findByText('Choose your player')
  expect(nav.querySelector('time')?.dateTime).toBe('2099-10-19T12:00:00.000Z')
  expect(nav.querySelector('button')?.dataset.due).toBe('true')
  expect(nav.querySelector('button')?.textContent).toBe('Choose your player')
  expect(within(nav).getByText('Protect players')).toBeTruthy()
})
