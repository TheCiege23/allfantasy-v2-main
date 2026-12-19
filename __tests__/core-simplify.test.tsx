import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import { OptionalInfo } from '@/components/core-app/OptionalInfo'
import { HomeGlance } from '@/components/core-app/home/HomeGlance'
import type { GlanceRow } from '@/lib/core-app/homeGlance'

beforeEach(() => localStorage.clear())

it('distinguishes closing once from remembering a specific panel', () => {
  const box = <OptionalInfo storageKey="panel">Welcome</OptionalInfo>
  const first = render(box)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByText('Welcome')).toBeNull()
  first.unmount()
  const next = render(box)
  expect(screen.getByText('Welcome')).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  next.unmount()
  render(<>{box}<OptionalInfo storageKey="other">Other</OptionalInfo></>)
  expect(screen.queryByText('Welcome')).toBeNull()
  expect(screen.getByText('Other')).toBeTruthy()
})

it('retains the urgent row and commissioner route after a manager dismisses the summary', () => {
  const league: GlanceRow = {
    id: 'L', name: 'Sunday', href: '/core/my-team?league=L', platform: 'sleeper', sport: 'NFL',
    formatLabel: null, imageUrl: null, island: false, isCommissioner: true, score: null, standing: null,
    reasons: [{ kind: 'out', count: 1 }],
  }
  const glance = { needs: [{ league, islands: [] }], set: [], needCount: 1,
    primary: { kind: 'lineup' as const, leagueName: 'Sunday', href: league.href } }
  const view = (id: string) => <HomeGlance viewerId={id} glance={glance} leagueCount={1} streakDays={null} />
  const first = render(view('one'))
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  first.unmount()
  const second = render(view('one'))
  expect(screen.queryByTestId('home-glance-primary')).toBeNull()
  expect(screen.getByRole('link', { name: 'Commissioner Open hub →' })).toHaveAttribute('href', '/core/commissioner')
  expect(screen.getByText('1 starter out')).toBeTruthy()
  second.rerender(view('two'))
  expect(screen.getByTestId('home-glance-primary')).toBeTruthy()
})
