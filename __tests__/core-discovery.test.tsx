import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { HomeGlance } from '@/components/core-app/home/HomeGlance'
import type { GlanceRow } from '@/lib/core-app/homeGlance'

vi.mock('next/link', () => ({
  default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}))

const empty = { needs: [], set: [], needCount: 0, primary: null }
const league: GlanceRow = {
  name: 'Sunday Legends', id: 'a', sport: 'NFL', platform: 'sleeper', formatLabel: null,
  imageUrl: null, isCommissioner: false, island: false, reasons: [], href: '/core?league=a',
  score: { you: 0, opponent: 0, opponentName: 'Falcons' }, standing: null,
}

describe('Core discovery', () => {
  it('keeps onboarding useful without implying any owned teams', () => {
    render(<HomeGlance glance={empty} leagueCount={0} streakDays={null} />)
    expect(screen.getByTestId('home-glance-primary')).toHaveAttribute('href', '/import')
    expect(screen.getByRole('link', { name: /Find a league/ })).toHaveAttribute('href', '/find-league')
    expect(screen.queryByText('Portfolio')).toBeNull()
  })

  it('shows cross-league tools and opens Chimmy even when all teams are set', () => {
    const open = vi.fn()
    window.addEventListener(COMMS_OPEN_EVENT, open, { once: true })
    render(<HomeGlance glance={{ ...empty, set: [{ league, islands: [] }] }} leagueCount={1} streakDays={null} />)
    expect(screen.getByText('Leading 0')).toBeVisible()
    expect(screen.getByText('Tied 1')).toBeVisible()
    expect(screen.getByText('Trailing 0')).toBeVisible()
    expect(screen.getByText('Scores available · 1 of 1')).toBeVisible()
    expect(screen.getByRole('link', { name: /Portfolio/ })).toHaveAttribute('href', '/core/portfolio')
    fireEvent.click(screen.getByRole('button', { name: 'Ask Chimmy' }))
    expect(open.mock.calls[0][0].detail).toEqual({ tab: 'chimmy' })
  })

  it('retains the direct lineup link and omits unavailable scores', () => {
    const href = '/core/my-team?league=a'
    render(<HomeGlance leagueCount={1} streakDays={null} glance={{
      needs: [{ league: { ...league, href, reasons: [{ kind: 'out', count: 1 }], score: null }, islands: [] }],
      set: [], needCount: 1, primary: { kind: 'lineup', leagueName: league.name, href },
    }} />)
    expect(screen.getByTestId('home-glance-primary')).toHaveAttribute('href', href)
    expect(screen.queryByText(/^Scores available/)).toBeNull()
    expect(screen.queryByText(/^(Leading|Tied|Trailing) \d+$/)).toBeNull()
  })
})
