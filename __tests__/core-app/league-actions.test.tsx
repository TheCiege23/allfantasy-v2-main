import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LeagueActionContext, LeagueActions } from '@/components/core-app/LeagueActions'

afterEach(cleanup)
const tabs = ['roster', 'matchups', 'waivers', 'trades', 'commissioner', 'standings'].map(id => ({ id }))
const select = vi.fn()
const review = vi.fn()
it('prioritizes open slots, hides commissioner controls from managers and respects unavailable destinations', () => {
  const ctx = {tabs, select, commissioner:false}
  const view = render(<LeagueActionContext.Provider value={ctx}>
    <LeagueActions screen="my-team" slots={9} open={1} automatic={false} />
  </LeagueActionContext.Provider>)
  expect(screen.getByText('1 open starter slot')).toBeTruthy()
  expect(screen.queryByText('Manage')).toBeNull()
  fireEvent.click(screen.getByText('Find a pickup'))
  expect(select).toHaveBeenLastCalledWith('waivers')
  view.rerender(<LeagueActionContext.Provider value={{...ctx,tabs:[{id:'team'}]}}>
    <LeagueActions screen="matchup" games={4} final />
  </LeagueActionContext.Provider>)
  fireEvent.click(screen.getByText('Check roster'))
  expect(select).toHaveBeenLastCalledWith('team')
  expect(screen.queryByText('Standings')).toBeNull()
})
it('opens claims and separates trade approvals from team offers', () => {
  const ctx = {tabs, select, commissioner:true}
  const view = render(<LeagueActionContext.Provider value={ctx}>
    <LeagueActions screen="waivers" pending={2} review={review} />
  </LeagueActionContext.Provider>)
  fireEvent.click(screen.getByText('Review claims'))
  expect(review).toHaveBeenCalledOnce()
  const trades = <LeagueActions screen="trades" incoming={2} outgoing={0} approvals={1} review={review} />
  view.rerender(<LeagueActionContext.Provider value={ctx}>{trades}</LeagueActionContext.Provider>)
  expect(screen.getByText('1 needs approval · 2 incoming')).toBeTruthy()
  fireEvent.click(screen.getByText('Manage'))
  expect(select).toHaveBeenLastCalledWith('commissioner')
  fireEvent.click(screen.getByText('View offers'))
  expect(review).toHaveBeenCalledTimes(2)
  view.rerender(<LeagueActionContext.Provider value={{...ctx,commissioner:false}}>{trades}</LeagueActionContext.Provider>)
  expect(screen.getByText('2 incoming')).toBeTruthy()
  expect(screen.queryByText(/approval/)).toBeNull()
})
