import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { summary } from '@/app/e2e/salary-cap-league/fixtures'
import { ContractsPage } from '@/components/salary-cap/ContractsPage'
vi.mock('@/components/core-app/player-card/PlayerName', () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('searches across teams, limits actions to own contracts and confirms the displayed terms', async () => {
  const s = summary('in_season')
  const own = { ...s.contracts[0], id: 'mine', playerName: 'Local', yearsRemaining: 0,
    extension: { extensionPrice: 42, maxExtensionYears: 3 }, canPreviewTag: true }
  s.contracts = [own]
  s.leagueTeams = [{ rosterId: s.myRosterId!, teamName: 'Home', contracts: [own] },
    { rosterId: 'b', teamName: 'Rival', contracts: [{ ...own, id: 'other', playerName: 'Away', yearsRemaining: 1 }] }]
  const update = vi.fn()
  const send = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }))
  vi.stubGlobal('fetch', send)
  render(<ContractsPage summary={s} leagueId="L" onUpdated={update} />)
  const select = screen.getByLabelText('Team')
  const change = (value: string) => fireEvent.change(select, { target: { value } })
  for (const value of ['b', '']) {
    change(value)
    expect(screen.queryByText('Confirm extension')).toBeNull()
    expect(screen.queryByText('Preview franchise tag')).toBeNull()
    expect(screen.getAllByText('Away').length).toBeGreaterThan(0)
  }
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'rival' } })
  expect(screen.queryByText('Local')).toBeNull()
  fireEvent.click(screen.getByText('Expiring only'))
  expect(screen.queryByText('Away')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  change(s.myRosterId!)
  expect(send).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Added seasons'), { target: { value: '2' } })
  fireEvent.click(screen.getByText('Confirm extension'))
  await waitFor(() => expect(update).toHaveBeenCalledOnce())
  expect(send).toHaveBeenCalledWith('/api/leagues/L/salary-cap/extension', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ contractId: 'mine', newYears: 2, newSalary: 42 }),
  }))
})
