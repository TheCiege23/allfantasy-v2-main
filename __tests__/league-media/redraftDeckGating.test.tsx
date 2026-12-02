/**
 * Batch A3 gating: the broadcast-deck tabs change for native redraft leagues only. (The Commissioner tab's
 * health panel is now the Settings hub's meter for every league: __tests__/league-settings-hub/leagueHealthCard.) Legacy and
 * Live Intel get an empty state that tells the truth about an AllFantasy league; every deck root carries
 * the `data-rd-deck` stamp. Dynasty, imported and best-ball leagues render exactly as before.
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LegacyHome } from '@/components/decide/LegacyHome'
import { DraftIntelHome } from '@/components/decide/DraftIntelHome'
import { DecideHome } from '@/components/decide/DecideHome'

function league(over: Record<string, unknown> = {}) {
  return {
    id: 'lg1', name: 'Sunday League', platform: 'allfantasy', sport: 'NBA', season: 2026, teamCount: 12, format: 'redraft',
    scoring: 'Points', currentWeek: 4, lifecycleState: 'in_season', leagueType: 'redraft', tradeDeadlineWeek: 16, isCommissioner: true, ...over,
  } as never
}

let routes: Record<string, unknown>
const calls: string[] = []

beforeEach(() => {
  calls.length = 0
  routes = {}
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input)
    calls.push(url)
    const path = url.split('?')[0]
    const hit = Object.keys(routes).find((k) => path.endsWith(k))
    if (!hit) return { ok: false, status: 404, json: async () => ({ error: 'nope' }) }
    return { ok: true, status: 200, json: async () => routes[hit] }
  }))
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
})
afterEach(() => vi.unstubAllGlobals())

describe('Legacy and Live Intel', () => {
  it('Legacy: a redraft league is told the truth about its history and pointed at standings', async () => {
    routes['/api/league/history'] = { supported: false, platform: 'allfantasy' }
    const { container } = render(<LegacyHome league={league()} leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('redraft-legacy-empty')).toBeTruthy())
    expect(container.querySelector('[data-testid=legacy-home]')!.getAttribute('data-rd-deck')).toBe('nba')
    expect(screen.getByRole('link', { name: /Open standings/ }).getAttribute('href')).toBe('/league/lg1?view=standings')
  })

  it('Legacy: a native dynasty league keeps the old copy', async () => {
    routes['/api/league/history'] = { supported: false, platform: 'allfantasy' }
    render(<LegacyHome league={league({ leagueType: 'dynasty', isDynasty: true })} leagueId="lg1" />)
    await waitFor(() => expect(screen.getByText(/History for allfantasy leagues/)).toBeTruthy())
    expect(screen.queryByTestId('redraft-legacy-empty')).toBeNull()
  })

  it('Live Intel: a redraft league points at Draft HQ instead of asking for a Sleeper link', async () => {
    routes['/api/draft/intel'] = { linked: false, scope: 'league', drafts: [] }
    render(<DraftIntelHome league={league()} leagueId="lg1" />)
    await waitFor(() => expect(screen.getByTestId('redraft-intel-empty')).toBeTruthy())
    expect(screen.queryByText('No linked Sleeper account')).toBeNull()
    expect(screen.getByRole('link', { name: /Open Draft HQ/ }).getAttribute('href')).toBe('/league/lg1?view=draft')
  })

  it('Live Intel: the dashboard (no league) and a non-redraft league keep the old states', async () => {
    routes['/api/draft/intel'] = { linked: false, scope: 'league', drafts: [] }
    render(<DraftIntelHome league={league({ platform: 'sleeper' })} leagueId="lg1" />)
    await waitFor(() => expect(screen.getByText('No linked Sleeper account')).toBeTruthy())
    expect(screen.queryByTestId('redraft-intel-empty')).toBeNull()
  })
})

describe('Decision OS', () => {
  it('stamps the deck root for a redraft league only', () => {
    const a = render(<DecideHome league={league()} teams={[]} onOpenTab={() => {}} />)
    expect(a.container.querySelector('[data-testid=decide-home]')!.getAttribute('data-rd-deck')).toBe('nba')
    a.unmount()
    const b = render(<DecideHome league={league({ leagueType: 'dynasty', isDynasty: true })} teams={[]} onOpenTab={() => {}} />)
    expect(b.container.querySelector('[data-testid=decide-home]')!.hasAttribute('data-rd-deck')).toBe(false)
  })
})
