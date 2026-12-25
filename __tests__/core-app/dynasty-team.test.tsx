import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { dynastyMyTeamFixture } from '@/app/e2e/dynasty-core/myteam/fixture'
import type { LineupPlayer, MyTeamData } from '@/lib/core-app/myTeam'
import { PracticeLineup, practiceSwap } from '@/components/core-app/screens/PracticeLineup'
import { DynastyTeam } from '@/components/core-app/screens/DynastyTeam'

vi.mock('server-only', () => ({}))
vi.mock('@/components/merged-devy-c2c/C2CPromotionPanel', () => ({
  C2CPromotionPanel: ({ onPromoted }: { onPromoted: () => void }) => <button onClick={onPromoted}>Promotions</button>,
}))
vi.mock('@/components/core-app/screens/MyTeam', () => ({
  default: ({ data, onLineupSaved }: { data: MyTeamData; onLineupSaved: () => void }) =>
    <button onClick={onLineupSaved}>{data.league.name}</button>,
}))

function roster(): MyTeamData {
  const data = dynastyMyTeamFixture({ markers: true })
  const player = (name: string, position = 'QB') => ({ name, position, sleeperId: name, kickoff: null, afProjectedPoints: 10 } as LineupPlayer)
  return { ...data, league: { ...data.league, platform: 'sleeper', sport: 'NFL' },
    starters: { available: true, data: [{ slotLabel: 'QB', player: player('First'), empty: false, unresolvedId: null, benchCheck: null }] },
    bench: { available: true, data: [player('Second'), player('Third', 'WR')] } }
}

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

it('restricts swaps by slot and kickoff and preserves reserves and source roster', () => {
  const data = roster()
  expect(practiceSwap(data, [0, 'Third'], Date.now())).toBeNull()
  const changed = practiceSwap(data, [0, 'Second'], Date.now())!
  expect(changed.starters).toMatchObject({ data: [{ player: { name: 'Second' } }] })
  expect(changed.bench).toMatchObject({ data: [{ name: 'Third' }, { name: 'First' }] })
  expect(changed.taxi).toBe(data.taxi)
  expect(changed.ir).toBe(data.ir)
  expect(data.starters).toMatchObject({ data: [{ player: { name: 'First' } }] })
  if (data.bench.available) data.bench.data[0].kickoff = new Date(10)
  expect(practiceSwap(data, [0, 'Second'], 11)).toBeNull()
})

it('saves only a practice lineup, restores it after reload and resets it', () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const data = roster()
  const view = render(<PracticeLineup data={data} />)
  fireEvent.click(screen.getByText(/Practice lineup ·/))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Second' } })
  fireEvent.click(screen.getByText(/Start Second over First/))
  view.unmount()
  render(<PracticeLineup data={data} />)
  fireEvent.click(screen.getByText(/Practice lineup ·/))
  expect(screen.getByRole('button', { name: /QB Second/ })).toBeTruthy()
  fireEvent.click(screen.getByText('Reset practice lineup'))
  expect(screen.getByRole('button', { name: /QB First/ })).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
})

it('refreshes the shared native screen after save and keeps the roster manager reachable', async () => {
  const data = roster()
  data.league.platform = 'allfantasy'
  const fetch = vi.fn().mockImplementation(async () => Response.json({ leagueId: 'L', data }))
  vi.stubGlobal('fetch', fetch)
  render(<DynastyTeam leagueId="L" pirate={false} manager={<div>Full manager</div>} />)
  fireEvent.click(await screen.findByText(data.league.name))
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(screen.queryByText(/Practice lineup/)).toBeNull()
  fireEvent.click(screen.getByText('Manage roster'))
  expect(screen.getByText('Full manager')).toBeTruthy()
})

it('shows college promotions in a Campus to Canton league only, and reloads the roster after one', async () => {
  const data = roster()
  const fetch = vi.fn().mockImplementation(async () => Response.json({ leagueId: 'L', data }))
  vi.stubGlobal('fetch', fetch)
  const view = render(<DynastyTeam leagueId="L" pirate={false} manager={<div>Full manager</div>} />)
  await screen.findByText(data.league.name)
  expect(screen.queryByText('Promotions')).toBeNull()
  view.unmount()
  fetch.mockClear()
  render(<DynastyTeam leagueId="L" pirate={false} campusToCanton manager={<div>Full manager</div>} />)
  await screen.findByText(data.league.name)
  fireEvent.click(screen.getByText('Promotions'))
  expect(fetch).toHaveBeenCalledTimes(2)
})
