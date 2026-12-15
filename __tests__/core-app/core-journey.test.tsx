import { WelcomeLine, RoleOverview } from '@/components/core-app/RoleOverview'
import React from 'react'
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { buildReviews, leagueSections, reviewHref, VERIFIED_SWAP } from '@/lib/core-app/coreJourney'
import { DecisionJourney } from '@/components/core-app/DecisionJourney'
import { JourneyPrimary, LeagueAreas } from '@/components/core-app/JourneyNav'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'

vi.mock('next/navigation', () => ({
  useRouter: () => ({}), usePathname: () => '/core', useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/i18n/LanguageProviderClient', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

afterEach(() => { cleanup(); sessionStorage.clear() })
const leagues = [{ id: 'a/b', name: 'West' }, { id: 'b', name: 'East' }]
const props = { leagues, viewer: 'first', lineup: ['a/b'], offers: ['b'], active: 'my-team', selected: 'a/b' }
const sections = [
  { id: 'now', items: [{key: 'my-team' as const, label: 'Roster', href: '/team'}] },
  { id: 'league', items: [{key: 'league-settings' as const, label: 'Settings', href: '/rules'}] },
  { id: 'commish', items: [{key: 'commissioner' as const, label: 'Commissioner', href: '/manage'}] },
]
it('keeps gated links intact and omits empty groups', () => {
  expect(leagueSections<typeof sections[number]["items"][number]>(sections.slice(0,2)).map(s => s.id)).toEqual(['team','league'])
  render(<LeagueAreas sections={sections} active="my-team" copy={s => s} />)
  expect(screen.getByText('Team').getAttribute('href')).toBe('/team')
  fireEvent.click(screen.getByText('League'))
  expect(screen.getByText('Commissioner').getAttribute('href')).toBe('/manage')
  fireEvent.keyDown(screen.getByText('Commissioner'), { key: 'Escape' })
  expect(screen.queryByText('Commissioner')).toBeNull()
  expect(document.activeElement).toBe(screen.getByText('League'))
})
it.each([true,false])('keeps five primary choices and opens Chimmy and More, mobile %s', mobile => {
  const toggle = vi.fn()
  const open = vi.fn()
  window.addEventListener(COMMS_OPEN_EVENT, open, {once:true})
  render(<JourneyPrimary active="my-team" inLeague sections={sections} mobile={mobile} moreOpen={false} toggle={toggle} />)
  expect(screen.getByRole('navigation').children).toHaveLength(5)
  expect(screen.getByText('Leagues').closest('a')?.getAttribute('aria-current')).toBe('page')
  fireEvent.click(screen.getByText('Chimmy'))
  fireEvent.click(screen.getByText('More'))
  expect(open).toHaveBeenCalledOnce()
  expect(toggle).toHaveBeenCalledOnce()
})
it('deduplicates eligible reviews and preserves league context', () => {
  expect(buildReviews(leagues, null)).toEqual([])
  expect(buildReviews(leagues, ['hidden','a/b','a/b'], ['b']).map(reviewHref)).toEqual([
    '/core/my-team?league=a%2Fb&review=lineup','/core/trades?league=b&review=offer',
  ])
})
it('only shows decisions for the selected league on its overview', () => {
  render(<DecisionJourney {...props} active="home" />)
  expect(screen.getByText('1 decision to review')).toBeTruthy()
  expect(screen.queryByText(/East/)).toBeNull()
})
it('does not treat opening a provider or checking a review as a saved change', () => {
  const view = render(<DecisionJourney {...props} source={{href:'https://example.org', platformLabel:'Provider'}} />)
  expect(screen.getByText(/Open Provider/).getAttribute('target')).toBe('_blank')
  fireEvent.click(screen.getByText('Finish review'))
  expect(screen.getByText(/Next review/).getAttribute('href')).toBe('/core/trades?league=b&review=offer')
  expect(screen.queryByText(/verified/)).toBeNull()
  view.unmount()
  render(<DecisionJourney {...props} viewer="other" />)
  expect(screen.getByText('0 of 2 reviewed')).toBeTruthy()
})
it('carries progress, allows undo and leaves actual alerts alone', () => {
  const view = render(<DecisionJourney {...props} />)
  fireEvent.click(screen.getByText('Finish review'))
  view.unmount()
  render(<DecisionJourney {...props} active="trades" selected="b" />)
  expect(screen.getByText('1 of 2 reviewed')).toBeTruthy()
  fireEvent.click(screen.getByText('Finish review'))
  expect(screen.getByText(/League alerts stay/)).toBeTruthy()
  fireEvent.click(screen.getByText('Reopen review'))
  expect(screen.getByText('1 of 2 reviewed')).toBeTruthy()
})
it('keeps a filtered review within its original leagues across screens', () => {
  const view = render(<DecisionJourney {...props} active="home" selected={null} leagues={[leagues[0]]} />)
  const start = screen.getByText(/Start review/)
  start.addEventListener('click', event => event.preventDefault())
  fireEvent.click(start)
  view.unmount()
  render(<DecisionJourney {...props} review="lineup" />)
  expect(screen.getByText('0 of 1 reviewed')).toBeTruthy()
  fireEvent.click(screen.getByText('Finish review'))
  expect(screen.queryByText(/Next review/)).toBeNull()
})
it('never declares the queue complete while lineup signals are unavailable', () => {
  render(<DecisionJourney {...props} selected="b" active="trades" lineup={null} />)
  fireEvent.click(screen.getByText('Finish review'))
  expect(screen.getByText(/still unavailable/)).toBeTruthy()
  expect(screen.queryByText(/All items/)).toBeNull()
})
it('requires a verified swap for the current native league', () => {
  render(<DecisionJourney {...props} native />)
  const swap = (leagueId: string) => act(() => { window.dispatchEvent(new CustomEvent(VERIFIED_SWAP, {detail:{leagueId}})) })
  swap('b')
  expect(screen.queryByText(/verified/)).toBeNull()
  swap('a/b')
  expect(screen.getByText(/verified/)).toBeTruthy()
  expect(screen.getByText('0 of 2 reviewed')).toBeTruthy()
})

it('welcomes by username first, falling back safely without exposing email', () => {
  const view = render(<WelcomeLine username="  Alpine " displayName="Pat" />)
  expect(screen.getByText('Alpine')).toBeTruthy()
  view.rerender(<WelcomeLine username="pat@example.org" displayName="Pat" />)
  expect(screen.getByText('Pat')).toBeTruthy()
  view.rerender(<WelcomeLine username="  " displayName="pat@example.org" />)
  expect(view.container.textContent).toBe('Welcome')
})

const mixed = [{ ...leagues[0], isCommissioner: true }, leagues[1]]
const overview = {viewer:'first', leagues:mixed, hasReviews:true, task:null, children:'Team decision'}
it('only offers league management in the right league and remembers each viewer separately', () => {
  localStorage.clear()
  const view = render(<RoleOverview {...overview} selected="a/b" />)
  fireEvent.click(screen.getByText('Manage league'))
  expect(screen.getByText(/Open commissioner tools/).getAttribute('href')).toBe('/core/commissioner?league=a%2Fb')
  view.rerender(<RoleOverview {...overview} selected="b" />)
  expect(screen.queryByText('Manage league')).toBeNull()
  expect(screen.getByText('Team decision')).toBeTruthy()
  view.rerender(<RoleOverview {...overview} selected="a/b" />)
  expect(screen.getByText(/Open commissioner tools/)).toBeTruthy()
  view.rerender(<RoleOverview {...overview} viewer="someone" selected="a/b" />)
  expect(screen.getByText('Team decision')).toBeTruthy()
  localStorage.clear()
})
it('only promotes a priority task from a league this viewer runs in scope', () => {
  const task = {leagueId:'a/b', leagueName:'West', title:'Check draft time', severity:'bad' as const,
    action:{label:'Check draft',href:'https://example.org/draft',external:true}}
  const view = render(<RoleOverview {...overview} task={task} />)
  expect(screen.getByText('Check draft time')).toBeTruthy()
  expect(screen.getByText(/Check draft ↗/).getAttribute('rel')).toBe('noopener noreferrer')
  view.rerender(<RoleOverview {...overview} task={{...task, leagueId:'b'}} />)
  expect(screen.queryByText('Check draft time')).toBeNull()
  expect(screen.getByText('Team decision')).toBeTruthy()
})

it('distinguishes unavailable alerts from an empty league and keeps the roster scoped', () => {
  const view = render(<DecisionJourney {...props} active="home" lineup={null} />)
  expect(screen.getByText('Some alerts are unavailable')).toBeTruthy()
  expect(screen.getByText(/View roster/).getAttribute('href')).toBe('/core/my-team?league=a%2Fb')
  view.rerender(<DecisionJourney {...props} active="home" lineup={[]} />)
  expect(screen.getByText('No lineup or trade alerts')).toBeTruthy()
})
it('keeps a league review separate from prior work and returns to that league', () => {
  const view = render(<DecisionJourney {...props} active="trades" selected="b" />)
  fireEvent.click(screen.getByText('Finish review'))
  view.unmount()
  const home = render(<DecisionJourney {...props} active="home" />)
  const start = screen.getByText(/Start review/)
  start.addEventListener('click', e => e.preventDefault())
  fireEvent.click(start)
  home.unmount()
  render(<DecisionJourney {...props} review="lineup" />)
  expect(screen.getByText('0 of 1 reviewed')).toBeTruthy()
  fireEvent.click(screen.getByText('Finish review'))
  expect(screen.getByText('1 of 1 reviewed')).toBeTruthy()
  expect(screen.getByText(/Back to league/).getAttribute('href')).toBe('/core?league=a%2Fb')
})
it('surfaces a commissioner task only for the selected league', () => {
  const task = {leagueId:'a/b', leagueName:'West', title:'Set draft time', severity:'bad' as const,
    action:{label:'Schedule draft', href:'/core/draft?league=a%2Fb', external:false}}
  const view = render(<RoleOverview {...overview} selected="a/b" task={task} />)
  expect(screen.getByText(/Schedule draft/).getAttribute('href')).toBe(task.action.href)
  view.rerender(<RoleOverview {...overview} selected="b" task={task} />)
  expect(screen.queryByText(/Schedule draft/)).toBeNull()
})

it('opens the offers disclosure and keeps keyboard focus through finish and undo', () => {
  render(<><DecisionJourney {...props} active="trades" selected="b" />
    <details id="af-review-offers"><summary>Incoming</summary></details></>)
  const incoming = screen.getByText('Incoming')
  const scroll = vi.fn()
  incoming.parentElement!.scrollIntoView = scroll
  fireEvent.click(screen.getByText(/Review offers/))
  expect(incoming.closest('details')?.open).toBe(true)
  expect(document.activeElement).toBe(incoming)
  expect(scroll).toHaveBeenCalled()
  fireEvent.click(screen.getByText('Finish review'))
  expect(document.activeElement).toBe(screen.getByText(/Next review/))
  fireEvent.click(screen.getByText('Reopen review'))
  expect(document.activeElement).toBe(screen.getByText(/Review offers/))
})
