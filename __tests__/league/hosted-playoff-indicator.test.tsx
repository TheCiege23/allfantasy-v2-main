import React from 'react'
import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'
import { NativeLeagueWorkspace } from '@/components/league/native/NativeLeagueWorkspace'
import { PlayoffBracketLabel } from '@/components/core-app/PlayoffPositionLabel'

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])('shows a hosted title matchup and winner in the phone header, commissioner=%s', isCommissioner => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const league = {
    id: 'test-title', name: 'Test championship', platform: 'manual', sport: 'NFL',
    season: 2026, teamCount: 12, format: 'Standard', scoring: 'PPR', currentWeek: 17,
  } as unknown as UserLeague
  for (const status of ['contention', 'champion'] as const) {
    const { container, unmount } = render(
      <NativeLeagueWorkspace native league={league} leagues={[league]}
        tabs={[{ id: 'native_home', label: 'League home' }]} activeTab="native_home"
        isCommissioner={isCommissioner} onSelectTab={vi.fn()} onOpenSettings={vi.fn()}
        leftPanel={null} rightPanel={null} playoffIndicator={<PlayoffBracketLabel status={status} />}>
        <div>League home</div>
      </NativeLeagueWorkspace>,
    )
    const badge = container.querySelector('.nl-league-heading .af-league-bracket-status [data-bracket]')
    expect(badge?.textContent).toBe(status === 'champion' ? 'Champion' : 'In championship contention')
    expect(badge?.closest('[data-phone-hidden="true"], .nl-badges')).toBeNull()
    unmount()
  }
})
