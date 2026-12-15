import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PlayerLeagueSwitch } from '@/components/core-app/player-finder/PlayerLeagueSwitch'

afterEach(cleanup)
const leagues = [
  {id:'a/b', name:'Café Club', platform:'sleeper', sport:'NFL', isCommissioner:true},
  {id:'b', name:'East', platform:'espn', sport:'NFL'},
]
const props = {leagues, query:'A & B', player:'NFL:1', vs:'NFL:2', sport:'NFL'}

it('keeps the player pair and search when switching leagues or returning to saved leagues', () => {
  render(<PlayerLeagueSwitch {...props} selected="b" saved={['b']} />)
  fireEvent.click(document.querySelector('summary')!)
  expect(screen.queryByText('Manage')).toBeNull()
  const target = new URL(screen.getByRole('link',{name:/Café/}).getAttribute('href')!, 'https://example.org')
  expect(Object.fromEntries(target.searchParams)).toEqual({q:props.query,player:props.player,vs:props.vs,sport:'NFL',league:'a/b'})
  expect(screen.getByText('Saved leagues').getAttribute('href')).not.toContain('league=')
})
it('only shows tools for the selected commissioner league and supports keyboard filtering', () => {
  render(<PlayerLeagueSwitch {...props} selected="a/b" />)
  const summary = document.querySelector('summary')!
  fireEvent.click(summary)
  expect(screen.getByText('Manage').getAttribute('href')).toBe('/core/commissioner?league=a%2Fb')
  fireEvent.click(screen.getByRole('button',{name:'Leagues I run'}))
  expect(screen.queryByText('East')).toBeNull()
  const input = screen.getByRole('searchbox')
  fireEvent.change(input,{target:{value:'nfl cafe sleeper'}})
  expect(screen.getByRole('link',{name:/Café/})).toBeTruthy()
  fireEvent.keyDown(input,{key:'Escape'})
  expect(input).toHaveValue('')
  fireEvent.keyDown(input,{key:'Escape'})
  expect(document.activeElement).toBe(summary)
})

it('keeps team and commissioner shortcuts without offering a switch to the only league', () => {
  render(<PlayerLeagueSwitch {...props} leagues={[leagues[0]]} selected="a/b" />)
  fireEvent.click(document.querySelector('summary')!)
  expect(screen.getByText('Café Club')).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.getByText('Manage')).toBeTruthy()
  expect(screen.getByText('My team')).toBeTruthy()
  expect(screen.getByText('All leagues')).toBeTruthy()
})
