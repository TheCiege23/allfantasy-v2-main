import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CoreLeagueActions, LeagueActionContext, LeagueActions } from '@/components/core-app/LeagueActions'

afterEach(cleanup)
const tabs = ['roster', 'matchups', 'waivers', 'trades', 'commissioner', 'standings'].map(id => ({ id }))
const select = vi.fn()
const review = vi.fn()
const sections = [{ id: 'league', items: (['my-team', 'matchup', 'trades', 'waivers'] as const)
  .map(key => ({ key, label: key, href: '/core/' + key + '?league=west' })) }]

it('keeps related links scoped and all permitted destinations reachable by keyboard', () => {
  const props = { sections, translate: (s:string) => s, needsLineup: true, hasOffer: true }
  const view = render(<CoreLeagueActions {...props} active="my-team" />)
  expect(screen.getByText('Find a pickup')).toHaveAttribute('href', '/core/waivers?league=west')
  expect(screen.queryByText('Manage')).toBeNull()
  const toggle = screen.getByText('All sections')
  fireEvent.click(toggle)
  expect(toggle.closest('details')).toHaveAttribute('open')
  fireEvent.keyDown(screen.getByText('trades'), {key:'Escape'})
  expect(toggle).toHaveFocus()
  expect(toggle.closest('details')).not.toHaveAttribute('open')
  view.rerender(<CoreLeagueActions {...props} active="waivers" />)
  expect(screen.getByText('Review trades')).toHaveAttribute('href','/core/trades?league=west')
  view.rerender(<CoreLeagueActions {...props} active="trades" />)
  expect(screen.getByText('Review lineup')).toHaveAttribute('href','/core/my-team?league=west')
  view.rerender(<CoreLeagueActions {...props} active="matchup" sections={[...sections,
    {id:'commish', items:[{key:'commissioner', label:'Commissioner', href:'/core/commissioner?league=west'}]}]} />)
  expect(screen.getByRole('link', { name: 'Manage' })).toHaveAttribute('href','/core/commissioner?league=west')
})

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

it('opens the mounted trade inbox and focuses its summary', () => {
  const inbox = document.createElement('details')
  const summary = document.createElement('summary')
  inbox.append(summary)
  document.body.append(inbox)
  inbox.scrollIntoView = vi.fn()
  try {
    render(<CoreLeagueActions active="trades" target={inbox} sections={sections}
      translate={s=>s} needsLineup={false} hasOffer={false} />)
    fireEvent.click(screen.getByText('View offers'))
    expect(inbox.open).toBe(true)
    expect(summary).toHaveFocus()
    expect(inbox.scrollIntoView).toHaveBeenCalledOnce()
  } finally {
    inbox.remove()
  }
})
