// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PlayoffPush, PushPortfolio } from '../../components/core-app/outlook/PlayoffPush'
import type { OutlookLeague } from '../../lib/core-app/seasonOutlook'

vi.mock('@/components/i18n/LanguageProviderClient',()=>({useOptionalLanguage:()=>({language:'en'})}))
vi.mock('next/link',()=>({default:({href,children,...props}:React.AnchorHTMLAttributes<HTMLAnchorElement>)=>
  <a href={href} {...props}>{children}</a>}))
afterEach(cleanup)

const teams = ['You','Rival','Leader','Fourth'].map((name,i)=>({
  name, rosterId:String(i), modelled:true, wins:[5,6,8,2][i], losses:[5,4,2,8][i],
  pointsFor:1000, seed:[3,2,1,4][i], playoffPct:15, profile:{mu:100,sigma:20,n:10},
}))
const sim = {teams,playoffTeams:2,byeTeams:0,remaining:[{week:11,a:'0',b:'2'},{week:11,a:'1',b:'3'}]}
const league = {
  sport:'NBA',season:2026,leagueId:'a & b',leagueName:'District',platform:'yahoo',weeksRemaining:1,
  you:teams[0],teams,focus:{scenario:{sim,seed:33},moves:[]},push:{certified:true},
} as unknown as OutlookLeague

it('opens the correct scoped league with sport art and hides unmodelled races',()=>{
  const {container}=render(<PushPortfolio leagues={[league,{...league,leagueId:'other',you:null}]} />)
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByRole('link').getAttribute('href')).toBe('/core/season-outlook?league=a%20%26%20b#playoff-push')
  expect(container.innerHTML).toContain('/media/create-league/sports/thumbnail/')
})

it('updates scenarios, restores the seeded baseline and leaves the schedule untouched',()=>{
  const original=JSON.stringify(sim)
  const {container}=render(<PlayoffPush league={league}/>)
  fireEvent.click(screen.getByRole('button',{name:'Explore weekly paths'}))
  const odds=()=>container.querySelector('[aria-live="polite"]')!.textContent
  const baseline=odds()
  expect(baseline).not.toMatch(/^0%/)
  fireEvent.change(container.querySelectorAll('select')[1],{target:{value:'1'}})
  expect(odds()).toMatch(/^0%/)
  fireEvent.click(screen.getByRole('button',{name:'Clear picks'}))
  expect(odds()).toBe(baseline)
  expect(JSON.stringify(sim)).toBe(original)
})

it('shows final scores and baseline comparison instead of another regular-season simulation',()=>{
  render(<PlayoffPush league={{...league,weeksRemaining:0,push:{
    certified:false,regularMean:110,injuriesCurrent:false,
    evidence:{seed:2,recent:[],rounds:[{round:1,opponent:'1',result:'L',scored:101,allowed:104}]},
  }}}/>)
  expect(screen.getByText('101 – 104')).toBeTruthy()
  expect(screen.getByText(/-9.00 vs. your regular-season average/)).toBeTruthy()
  expect(screen.queryByText('Explore weekly paths')).toBeNull()
})

it('updates the matchup and odds for a private point estimate and resets both',()=>{
  const {container}=render(<PlayoffPush league={league}/>)
  fireEvent.click(screen.getByRole('button',{name:'Explore weekly paths'}))
  const baseline=container.querySelector('[aria-live="polite"]')!.textContent
  const input=container.querySelectorAll('input[name="points"]')[1] as HTMLInputElement
  fireEvent.change(input,{target:{value:'-45'}})
  fireEvent.submit(input.form!)
  expect(screen.getByText(/-45.0 pts from your estimate/)).toBeTruthy()
  expect(container.querySelector('[aria-live="polite"]')!.textContent===baseline).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'Clear point estimates'}))
  expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe(baseline)
})
