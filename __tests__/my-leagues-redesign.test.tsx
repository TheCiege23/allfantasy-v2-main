import { LeagueAttention } from '@/components/core-app/LeagueAttention'
/**
 * My Leagues board restyle (2026-11-05). Since the guide (2026-11-14) the eyebrow names the page and says
 * the live-league count once; the headline below it says which leagues need you, so the eyebrow no longer
 * repeats the needs/commissioner counts the filter chips already carry.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { MyLeaguesV4 } from '@/components/core-app/screens/MyLeaguesV4'
import type { MyLeaguesLeague } from '@/lib/core-app/myLeagues'

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={String(href)} {...props}>
      {children}
    </a>
  ),
}))

function league(id: string, sport: string | null): MyLeaguesLeague {
  return {
    id,
    name: `League ${id}`,
    platform: 'sleeper',
    sport,
    tier: 'quiet',
    isDynasty: false,
    isCommissioner: false,
    reason: null,
    href: `/core?league=${id}`,
  } as MyLeaguesLeague
}

const COUNTS = { live: 0, history: 0, all: 0, needs: 0, playing: 0, quiet: 0, commissioner: 0, drafting: 0, dynasty: 0 }

function renderList(leagues: MyLeaguesLeague[], over: Partial<typeof COUNTS> = {}) {
  return render(
    <MyLeaguesV4
      leagues={leagues}
      history={[]}
      counts={{ ...COUNTS, live: leagues.length, all: leagues.length, quiet: leagues.length, ...over }}
      platforms={['sleeper']}
      coverage={[]}
      notice={null}
      importHref="/import"
    />,
  )
}

it('filters by role and searches by sport or platform', () => {
  renderList([{ ...league('a', 'NFL'), isCommissioner: true }, league('b', 'NBA')], { commissioner: 1 })
  fireEvent.click(screen.getByRole('button', { name: 'Leagues I run' }))
  expect(screen.getByText('League a')).toBeTruthy()
  expect(screen.queryByText('League b')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'All leagues' }))
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: 'NBA' } })
  expect(screen.getByText('League b')).toBeTruthy()
  expect(screen.queryByText('League a')).toBeNull()
  fireEvent.change(input, { target: { value: 'sleeper' } })
  expect(screen.getByText('League a')).toBeTruthy()
})

describe('My Leagues eyebrow', () => {
  it('names the page and the live-league count, once', () => {
    renderList([league('a', 'NFL'), league('b', 'NBA'), league('c', 'NFL')], { needs: 2, commissioner: 1 })
    expect(screen.getByTestId('my-leagues-eyebrow').textContent).toBe('My leagues · 3')
  })

  it('works for a single league', () => {
    renderList([league('a', 'NFL')])
    expect(screen.getByTestId('my-leagues-eyebrow').textContent).toBe('My leagues · 1')
  })
})

it('combines commissioner and needs filters and supports accented, out-of-order searches', () => {
  renderList([
    { ...league('a','NFL'), name: 'Café Dynasty', reason: '1 STARTER OUT', isCommissioner:true, tier:'needs', priority:'urgent' },
    { ...league('b','NBA'), name: 'Bench', isCommissioner:true },
    { ...league('c','NFL'), name: 'Rivals', tier:'needs', priority:'urgent' },
  ], {needs:2, commissioner:2})
  fireEvent.click(screen.getByRole('button',{name:'Leagues I run'}))
  fireEvent.click(screen.getByRole('button',{name:/^Needs you/}))
  expect(screen.queryByText('Bench')).toBeNull()
  expect(screen.queryByText('Rivals')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'nfl cafe sleeper'}})
  expect(screen.getByText('Café Dynasty')).toBeTruthy()
  expect(screen.getByText('1 match')).toBeTruthy()
  expect(screen.getByText('Find players').getAttribute('href')).toBe('/core/players?league=a')
  expect(screen.getByText('Manage').getAttribute('href')).toBe('/core/commissioner?league=a')
  expect(screen.getByText('Check lineup').getAttribute('href')).toBe('/core/my-team?league=a&review=lineup')
  fireEvent.click(screen.getByText('Reset all'))
  expect(screen.getByText('Rivals')).toBeTruthy()
  expect(screen.getByText('Bench')).toBeTruthy()
  expect(screen.getAllByText('Manage')).toHaveLength(2)
})

it('surfaces a pending offer without presenting it as a lineup issue', () => {
  render(
    <LeagueAttention.Provider value={new Map([['x/y', ['offer']]])}>
      <MyLeaguesV4 leagues={[league('x/y', 'NFL')]} history={[]} counts={{...COUNTS,live:1,all:1,quiet:1}}
        platforms={['sleeper']} coverage={[]} notice={null} importHref="/import" />
    </LeagueAttention.Provider>
  )
  fireEvent.click(screen.getByRole('button',{name:/Needs you/}))
  expect(screen.getByText('Review offers').getAttribute('href')).toBe('/core/trades?league=x%2Fy&review=offer')
  expect(screen.queryByText('Check lineup')).toBeNull()
  expect(screen.queryByText('Nothing needs you right now')).toBeNull()
})

it('skips empty scopes and keeps search intact when clearing a filter', () => {
  renderList([league('a','NFL'), league('b','NBA')])
  expect(screen.queryByRole('button', {name:/^Needs you/})).toBeNull()
  const input = screen.getByRole('searchbox')
  fireEvent.change(input,{target:{value:'nba'}})
  fireEvent.click(screen.getByTestId('my-leagues-filters').querySelector('summary')!)
  fireEvent.change(screen.getByLabelText('Filter by platform'),{target:{value:'sleeper'}})
  fireEvent.click(screen.getByRole('button',{name:'Remove Sleeper'}))
  expect(document.activeElement).toBe(input)
  expect(input).toHaveValue('nba')
  fireEvent.keyDown(input,{key:'Enter'})
  expect(document.activeElement?.getAttribute('data-league-id')).toBe('b')
  fireEvent.keyDown(input,{key:'Escape'})
  expect(input).toHaveValue('')
})
