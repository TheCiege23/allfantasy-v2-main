import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HomeStart } from '@/components/core-app/home/HomeStart'
import { HomeToday } from '@/components/core-app/home/HomeToday'
import { HomeTools } from '@/components/core-app/home/HomeMore'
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
    render(<HomeStart />)
    expect(screen.getByTestId('home-glance-primary').closest('form')).toHaveAttribute('action', '/import')
    expect(screen.getByRole('link', { name: /No league yet/ })).toHaveAttribute('href', '/find-league')
    expect(screen.queryByText('Portfolio')).toBeNull()
    cleanup()
  })

  it('keeps the cross-league tools one tap away even when all teams are set', () => {
    render(<HomeTools glance={{ ...empty, set: [{ league, islands: [] }] }} nowMs={Date.now()} briefing={null} streakDays={null} />)
    for (const [name, href] of [['Live scores', '/core/live'], ['Player finder', '/core/players'], ['Portfolio', '/core/portfolio'], ['Career', '/core/career']]) {
      expect(screen.getByRole('link', { name: new RegExp(name) })).toHaveAttribute('href', href)
    }
    cleanup()
  })

  it('retains the direct lineup link', () => {
    const href = '/core/my-team?league=a'
    render(<HomeToday leagueCount={1} nowMs={Date.now()} glance={{
      needs: [{ league: { ...league, href, reasons: [{ kind: 'out', count: 1 }], score: null }, islands: [] }],
      set: [], needCount: 1, primary: { kind: 'lineup', leagueName: league.name, href },
    }} />)
    expect(screen.getByTestId('home-glance-primary')).toHaveAttribute('href', href)
    cleanup()
  })
})
