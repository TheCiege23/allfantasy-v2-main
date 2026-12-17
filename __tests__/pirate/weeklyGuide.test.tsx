// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { pirateState } from '@/lib/pirate/demo'
import { balanceWatch, myTask, reviewReasonFor, stealImpact, protectionAdvice } from '@/lib/pirate/weeklyGuide'
import { WeeklyDeck, ProtectionCoach, StealPreview } from '@/components/pirate/PirateWeekly'
import type { PirateDashboard } from '@/components/pirate/PirateHome'

const sample = (key: 'quiet' | 'winner' | 'locked' = 'quiet'): PirateDashboard => pirateState(key)
afterEach(() => { cleanup(); localStorage.clear() })
it('separates saved choices from edits and prioritizes replies', () => {
  const data = sample()
  const props = { data, commissioner: false, selected: ['p1','p2'], ranking: [] }
  const view = render(<WeeklyDeck {...props}/>)
  expect(screen.getByRole('status')).toHaveTextContent('ready for Week 7')
  view.rerender(<WeeklyDeck {...props} selected={['p1']}/>)
  expect(screen.getByRole('status')).toHaveTextContent('Save your edits')
  view.rerender(<WeeklyDeck {...props} data={sample('winner')}/>)
  expect(screen.getByRole('status')).toHaveTextContent('Choose your steal')
  view.rerender(<WeeklyDeck {...props} data={{...data,advanceClaim:{opponentId:'r-rival',playerIds:[]}}}/>)
  expect(screen.getByRole('status')).toHaveTextContent('Rank your picks')
  expect(screen.queryByText(/Competitive balance/)).toBeNull()
})
it('teaches the actual ranking rule and remembers dismissal per team', () => {
  const data = sample()
  data.rules.claimTiming = 'before_matchup'
  const props = { data, commissioner: false, selected: ['p1','p2'], ranking: [] }
  const view = render(<WeeklyDeck {...props}/>)
  fireEvent.click(screen.getByText('Next'))
  expect(screen.getByText('Rank before lock')).toBeVisible()
  fireEvent.click(screen.getByText('Skip tour'))
  view.unmount()
  render(<WeeklyDeck {...props}/>)
  fireEvent.click(screen.getByText('How to play'))
  expect(screen.getByText('Lock your core')).toBeVisible()
})
it('stages only own recommendations under the effective recovery cap', () => {
  const data = sample()
  data.protectionLimitForViewer = 4
  const team = data.rosters[0]
  const apply = vi.fn()
  render(<ProtectionCoach data={data} team={team} selected={[]} apply={apply} busy={false}/>)
  fireEvent.click(screen.getByText(/Chimmy’s lock/))
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/Replace selection/))
  expect(apply.mock.calls[0][0]).toHaveLength(4)
  expect(protectionAdvice(data,team).every(p => team.players.includes(p.player))).toBe(true)
})
it('shows a possible overflow and accounts for a same-position return', () => {
  const data = sample('winner')
  const [team,rival] = data.rosters
  const incoming = rival.players[2]
  const outgoing = team.players[1]
  expect(stealImpact(data,team,incoming,undefined,6)).toMatchObject({excess:1,delta:null,after:4})
  expect(stealImpact(data,team,incoming,outgoing,6)).toMatchObject({excess:0,after:3})
  render(<StealPreview data={data} team={team} week={6} incoming={incoming} outgoing={outgoing}/>)
  expect(screen.getByText(/Without a return/)).toBeVisible()
})
it('keeps automatic resolutions out of review and surfaces score corrections', () => {
  const data = sample('winner')
  const c = data.claims[0]
  expect(reviewReasonFor(data,c,Date.now())).toBe('Check lineup')
  data.lineupRulings.push({claimId:c.id, decision:'excused',source:'automatic',reason:'verified',createdAt:''})
  expect(reviewReasonFor(data,c,Date.now())).toBeNull()
  expect(myTask(c,data.myRosterId,Date.now()+86400000)).toBeNull()
  const locked = sample('locked')
  expect(reviewReasonFor(locked,locked.claims[0],Date.now())).toBe('Score changed')
})
it('uses native starter slots and never counts bench or IR as the starter comparison', () => {
  const data = sample('winner')
  const [team,rival] = data.rosters
  const incoming = rival.players[2]
  team.players.forEach(p => { p.slotType = p === team.players[1] ? 'FLEX' : p.slotType === 'ir' ? 'IR' : 'BENCH' })
  data.playerPresentation = Object.fromEntries([...team.players, incoming].map(p => [p.playerId, {
    ...p, headshotUrl:null, teamLogoUrl:null, weeks:{6:{points:p === incoming ? 17 : p === team.players[1] ? 12 : 1, stats:[]}},
  }]))
  expect(protectionAdvice(data,team)[0].player).toBe(team.players[1])
  expect(stealImpact(data,team,incoming,undefined,6).delta).toBe(5)
})
it('monitors repeated wins separately from net transfers and excludes reversed claims', () => {
  const data = sample('winner')
  data.claims = [1,2,3,4].map(week=>({...data.claims[0],week,status:week===1?'reversed':'transferred',settledReturnPlayerId:week===2?'p2':null}))
  expect(balanceWatch(data)).toMatchObject({alert:true,total:3})
  expect(balanceWatch(data).rows[0]).toMatchObject({net:2,weeks:3})
  render(<WeeklyDeck data={data} commissioner selected={[]} ranking={[]}/>)
  fireEvent.click(screen.getByText(/Competitive balance/))
  expect(screen.getByText('3 steals · +2 net')).toBeVisible()
})
