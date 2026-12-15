import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import PlayerFinder from '@/components/core-app/screens/PlayerFinder'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/players',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {prefetch?:boolean}) =>
    <a href={href} {...rest}>{children}</a>,
}))
afterEach(cleanup)

const matches = ['Alex West', 'Alex North', 'Alex South'].map((name,i) => ({
  name, externalId: '42', source: i===1 ? 'second' : 'first', sport: i===2 ? 'NBA' : 'NFL',
  sleeperId:null, imageUrl:null, number:null, team:null, position:i===1?'WR':'QB', rosteredIn:null, platforms:[],
}))
const props = { query:'Alex', matches, leagueCount:1, selectedLeagueId:'a/b', detail:null,
  pickLeagues:[{id:'a/b', name:'Sunday Legends', platform:'sleeper'}] }

it('keeps feed identity and league when choosing a pair and never pairs different sports', () => {
  render(<PlayerFinder {...props}/>)
  expect(screen.getByText('Sunday Legends')).toBeTruthy()
  expect(screen.queryByText(/Searches every league/)).toBeNull()
  expect(screen.getAllByText('Compare')).toHaveLength(2)
  fireEvent.click(screen.getAllByText('Compare')[0])
  expect(screen.queryByText('Alex South')).toBeNull()
  const href = screen.getByText(/Choose →/).getAttribute('href')!
  const url = new URL(href,'https://example.org')
  expect(url.searchParams.get('player')).toBe('NFL~first:42')
  expect(url.searchParams.get('vs')).toBe('NFL~second:42')
  expect(url.searchParams.get('league')).toBe('a/b')
  fireEvent.click(screen.getByText('Cancel'))
  expect(screen.getByText('Alex South')).toBeTruthy()
})
it('clears stale comparison choices on a new query and keeps sport and league on reset', () => {
  const view = render(<PlayerFinder {...props} sport="NFL"/>)
  fireEvent.click(screen.getAllByText('Compare')[0])
  view.rerender(<PlayerFinder {...props} query="West" sport="NFL"/>)
  expect(screen.queryByText('Cancel')).toBeNull()
  expect(screen.getByText('Clear search').getAttribute('href')).toBe('/core/players?sport=NFL&league=a%2Fb')
})
it('does not show the signed-in comparison picker to public visitors', () => {
  render(<PlayerFinder {...props} signedIn={false} />)
  expect(screen.queryByText('Compare')).toBeNull()
  expect(screen.queryByText('Sunday Legends')).toBeNull()
})
