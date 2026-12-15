/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { UserLeague } from '@/app/dashboard/types'
import { TradeIdeasScreen } from '@/components/league/native/screens/TradeIdeasScreen'
import { DraftIntelHome } from '@/components/decide/DraftIntelHome'

vi.mock('@/app/league/[leagueId]/tabs/ProposeTradeModal', () => ({
  ProposeTradeModal: (props: { initialGetPlayerId: string; initialPartnerRosterId: string; onSubmitted: () => void }) =>
    <button onClick={props.onSubmitted}>{props.initialGetPlayerId} from {props.initialPartnerRosterId}</button>,
}))

const league = {
  id: 'league1', name: 'Island League', sport: 'NFL', season: 2026, currentWeek: 5,
  leagueType: 'pirate', leagueVariant: 'pirate', platform: 'allfantasy', lifecycleState: 'in_season',
} as UserLeague

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('offers other managers’ available listings first by position fit and opens the correct builder', async () => {
  const open = vi.fn()
  const listing = (name: string, position: string) => ({
    id: name, name, playerId: name, rosterId: 'partner', ownerName: 'Another team',
    positions: [position], seasonStatsSummary: [], mine: false, tradeHold: null,
  })
  const request = vi.fn(async () => new Response(JSON.stringify({
    myPlayers: [{ id: 'qb', name: 'My QB', position: 'QB' }],
    items: [listing('Other', 'WR'), { ...listing('Mine', 'QB'), mine: true },
      { ...listing('Held', 'QB'), tradeHold: 'Claim in progress' }, listing('Fit', 'QB')],
  })))
  vi.stubGlobal('fetch', request)
  render(<TradeIdeasScreen league={league} teams={[]} onOpenTab={open} />)
  const ideas = await screen.findByRole('complementary', { name: 'Available from other teams' })
  const rows = await within(ideas).findAllByRole('listitem')
  expect(rows).toHaveLength(2)
  expect(rows[0]!.textContent).toContain('Fit')
  expect(rows[1]!.textContent).toContain('Other')
  expect(screen.queryByText('Mine')).toBeNull()
  expect(screen.queryByText('Held')).toBeNull()
  expect(screen.queryByText('Post a listing')).toBeNull()
  fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Propose trade' }))
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith('/api/redraft/trades/trade-block?view=pirate&leagueId=league1', expect.anything())
  fireEvent.click(screen.getByText('Fit from partner'))
  expect(open).toHaveBeenCalledWith('trades')
})

it('gives the hosted manager a way to the trade center even when the block is empty', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [], myPlayers: [] }))))
  const open = vi.fn()
  render(<TradeIdeasScreen league={league} onOpenTab={open} />)
  expect(await screen.findByText(/No other team/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Trade center' }))
  expect(open).toHaveBeenCalledWith('trades')
})

it('offers native draft destinations without asking a hosted manager to link Sleeper', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ linked: false, drafts: null }))))
  render(<DraftIntelHome league={league} leagueId={league.id} />)
  const links = await screen.findByTestId('pirate-intel-home')
  expect(within(links).getByText('Draft room').getAttribute('href')).toBe('/league/league1/draft')
  expect(within(links).getByText('War Room').getAttribute('href')).toContain('war_room')
  expect(screen.queryByText('No linked Sleeper account')).toBeNull()
})

it('keeps the existing provider experience for a connected Sleeper league', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ linked: false, drafts: null }))))
  render(<DraftIntelHome league={{ ...league, platform: 'sleeper' }} leagueId={league.id} />)
  expect(await screen.findByText('No linked Sleeper account')).toBeTruthy()
  expect(screen.queryByTestId('pirate-intel-home')).toBeNull()
})
