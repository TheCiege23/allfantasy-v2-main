import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { RoleOverview } from '@/components/core-app/RoleOverview'
import { playoffActions, playoffData } from '@/lib/core-app/playoffActions'

afterEach(() => { cleanup(); localStorage.clear() })
const leagues = [
  { id: 'final/a', name: 'City', platform: 'manual', isCommissioner: true },
  { id: 'b', name: 'Sunday', platform: 'sleeper' },
  { id: 'c', name: 'North', platform: 'espn' },
  { id: 'd', name: 'Done' },
  { id: 'e', name: 'Won' },
  { id: 'f', name: 'Unknown' },
]
const brackets = { 'final/a': 'contention', b: 'competing', c: 'clinched', d: 'eliminated', e: 'champion' } as const

it('routes to hosted and imported title games and excludes inactive or out-of-scope leagues', () => {
  const actions = playoffActions(leagues, { ...brackets, b: 'contention', other: 'contention' },
    ['d','e','f','other'], [{ id: 'd', kind: 'trade', at: 900 }], 500)
  expect(actions.map(a => a.href)).toEqual(['/league/final%2Fa?view=matchups', '/core/matchup?league=b'])
})

it('keeps only the earliest valid time per league and category within seven days', () => {
  const data = playoffData([{ id: 'b', hurtStarters: 1, emptyStarters: 1, hurtStarterKickoffAt: 'invalid' }],
    { offers: [50, 1500, 1200].map(expiresAt => ({ id: 'final/a', expiresAt, count: 1 })),
      windows: [{ id: 'c', runAt: 9 * 86400000 }] },
    [{ id: 'b', runAt: 1800 }])
  expect(data.issues.b).toBe('both')
  const actions = playoffActions(leagues, brackets, ['b'], data.clocks, 1000)
  expect(actions.map(a => [a.kind, a.at])).toEqual([
    ['lineup', undefined], ['final', undefined], ['trade', 1200], ['waivers', 1800],
  ])
  expect(actions[2].href).toBe('/league/final%2Fa?view=trades')
  expect(actions[3].href).toBe('/core/waivers?league=b')
  expect(playoffActions(leagues, brackets, null, data.clocks, 1900).map(a => a.kind)).toEqual(['final'])
})

it('shows three priorities, expands, and scopes commissioner actions to leagues run by the viewer', () => {
  const now = Date.now()
  const playoff = playoffData([
    { id: 'b', hurtStarters: 1, hurtStarterKickoffAt: new Date(now + 60000).toISOString() },
    { id: 'final/a', emptyStarters: 1 },
  ], { offers: [], windows: [{ id: 'final/a', runAt: now + 90000 }] })
  render(<RoleOverview viewer="test" leagues={leagues} task={null} hasReviews
    brackets={brackets} lineup={['b','final/a']} playoff={playoff}>Team</RoleOverview>)
  const list = screen.getByRole('region', { name: 'Playoff actions' })
  expect(list.querySelectorAll('a')).toHaveLength(3)
  expect(list.textContent).toContain('Kickoff')
  expect(list.textContent).toContain('Starter unavailable')
  fireEvent.click(screen.getByText('1 more playoff action'))
  expect(list.querySelectorAll('a')).toHaveLength(4)
  fireEvent.click(screen.getByText('Manage league'))
  const managed = screen.getByRole('region', { name: 'Playoff actions' })
  expect(managed.textContent).not.toContain('Sunday')
  expect(managed.textContent).toContain('Check your lineup')
  expect(managed.textContent).toContain('Empty slot')
  expect(managed.querySelector('[data-action=lineup]')?.getAttribute('href')).toBe('/core/my-team?league=final%2Fa&review=lineup')
})
