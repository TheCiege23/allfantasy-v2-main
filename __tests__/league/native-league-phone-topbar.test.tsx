/**
 * League page step 3 (simplify plan, owner 2026-12-05): the phone top bar is back · league name ▾ · settings.
 * The ‹ › league steps and the menu button are gone, and the heading under the bar, which repeated the league name,
 * its chips, the rulebook and the settings button, is hidden on a phone unless it carries something of its own.
 */
import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'

const league = (over: Record<string, unknown> = {}) => ({
  id: 'L1', name: 'Sunday Funday', platform: 'allfantasy', sport: 'NFL', season: 2026, teamCount: 12, format: 'redraft',
  scoring: 'PPR', currentWeek: 9, lifecycleState: 'in_season', ...over,
}) as never

function renderWs(props: Record<string, unknown> = {}) {
  const onOpenSettings = vi.fn()
  const view = render(
    <NativeLeagueWorkspace
      native
      league={league()}
      leagues={[league(), league({ id: 'L2', name: 'Other League' })]}
      tabs={[{ id: 'native_home', label: 'League home' }]}
      activeTab="native_home"
      isCommissioner
      onSelectTab={() => {}}
      onOpenSettings={onOpenSettings}
      onOpenChimmy={() => {}}
      leftPanel={null}
      rightPanel={null}
      {...props}
    >
      <div>tab</div>
    </NativeLeagueWorkspace>,
  )
  return { ...view, onOpenSettings }
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
  HTMLDialogElement.prototype.showModal ??= function () {}
  HTMLDialogElement.prototype.close ??= function () {}
})
afterEach(() => vi.unstubAllGlobals())

describe('phone top bar', () => {
  it('is back, the league name, and settings: nothing else', () => {
    renderWs()
    const bar = screen.getByTestId('nl-mobile-top')
    const back = within(bar).getByTestId('nl-mobile-back')
    expect(back.getAttribute('href')).toBe('/core?view=all')
    expect(back.getAttribute('aria-label')).toBe('All leagues')
    expect(within(bar).getByRole('button', { name: 'Sunday Funday, switch league' })).toBeTruthy()
    expect(within(bar).getByTestId('nl-mobile-settings').getAttribute('aria-label')).toBe('League settings')
    // Two links or buttons besides the name: no ‹ › steps, no menu button, no platform tag.
    expect(bar.querySelectorAll('a, button').length).toBe(3)
    expect(bar.querySelector('.nl-mobile-step, .nl-mobile-tag')).toBeNull()
    expect(within(bar).queryByRole('link', { name: /Previous league|Next league/ })).toBeNull()
  })

  it('settings opens league settings', () => {
    const { onOpenSettings } = renderWs()
    fireEvent.click(screen.getByTestId('nl-mobile-settings'))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('for a member, settings opens the same menu the heading has', () => {
    const onSelect = vi.fn()
    const { onOpenSettings } = renderWs({ isCommissioner: false, memberMenu: [{ id: 'rules', title: 'League rules', sub: 'Scoring and roster', onSelect }] })
    const button = screen.getByTestId('nl-mobile-settings')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    fireEvent.click(within(screen.getByTestId('nl-mobile-top')).getByRole('menuitem', { name: /League rules/ }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onOpenSettings).not.toHaveBeenCalled()
  })

  it('hides the repeated heading on a phone, and keeps a heading that has something of its own', () => {
    const quiet = renderWs()
    expect(quiet.container.querySelector('.nl-league-heading')!.getAttribute('data-phone-hidden')).toBe('true')
    quiet.unmount()
    // A synced league keeps its import bar.
    const synced = renderWs({ native: false, league: league({ platform: 'sleeper' }) })
    expect(synced.container.querySelector('.nl-league-heading')!.hasAttribute('data-phone-hidden')).toBe(false)
    synced.unmount()
    const banner = renderWs({ guillotineBanner: { line: 'Chop week', mood: 'calm' } })
    expect(banner.container.querySelector('.nl-league-heading')!.hasAttribute('data-phone-hidden')).toBe(false)
  })
})
