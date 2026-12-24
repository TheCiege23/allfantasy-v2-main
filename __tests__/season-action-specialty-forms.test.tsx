import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import SeasonActionSchedule from '@/components/specialty-automation/SeasonActionSchedule'
import type { SeasonChoices } from '@/lib/specialty-automation/seasonChoices'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const confirmRule = () => fireEvent.click(screen.getByLabelText('I confirm the rule and selections.'))
async function open(variant: string, choices: SeasonChoices, jobs: object[] = []) {
  const posted: object[] = []
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') posted.push(JSON.parse(String(init.body)).action)
    return { ok: true, json: async () => ({ jobs, choices }) }
  })
  vi.stubGlobal('fetch', fetcher)
  render(<SeasonActionSchedule leagueId="L" leagueType="redraft" variant={variant} season={2026} />)
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/Schedule season actions/))
  await waitFor(() => expect(fetcher.mock.calls[0]?.[0]).toMatch(/schedule\?season=2026$/))
  change('Local date and time', '2099-01-10T18:00')
  const submit = () => fireEvent.submit(screen.getByLabelText('Local date and time').closest('form')!)
  return { posted, submit, fetcher }
}

// King of the Hill releases a dethroned King's players on its own (lib/king-of-the-hill/service.ts), so
// there is no release to schedule by hand. A form here would let a commissioner drop three more players.
it.each(['koth', 'king_of_the_hill'])('offers no season action to schedule in a %s league', variant => {
  const { container } = render(<SeasonActionSchedule leagueId="L" leagueType="redraft" variant={variant} season={2026} />)
  expect(container.querySelector('form')).toBeNull()
  expect(screen.queryByText(/Schedule season actions/)).toBeNull()
})

it('invalidates the confirmation when a selection changes', async () => {
  const player = (playerId: string, position: string) => ({ playerId, playerName: playerId, position })
  const { posted, submit } = await open('vampire', {
    kind: 'vampire_swap', games: [{ week: 7, a: 'a', b: 'b' }],
    teams: [{ id: 'b', name: 'Bats', players: [player('give', 'RB'), player('give2', 'RB')] },
      { id: 'a', name: 'Cats', players: [player('take', 'RB')] }],
  })
  const select = await screen.findByLabelText('Week and Vampire team') as HTMLSelectElement
  change('Week and Vampire team', select.options[2]!.value)
  change('Give from Bats', 'give')
  change('Take from Cats', 'take')
  confirmRule()
  change('Give from Bats', 'give2')
  change('Take from Cats', 'take')
  submit()
  expect(posted).toEqual([])
  confirmRule()
  submit()
  await screen.findByText('Schedule updated.')
  expect(posted).toMatchObject([{ kind: 'vampire_swap', week: 7, givePlayerId: 'give2', takePlayerId: 'take' }])
})

it('binds the named swap to the selected matchup and only offers matching positions', async () => {
  const player = (playerId: string, position: string) => ({ playerId, playerName: playerId, position })
  const { posted, submit } = await open('vampire', {
    kind: 'vampire_swap', games: [{ week: 7, a: 'a', b: 'b' }],
    teams: [{ id: 'b', name: 'Bats', players: [player('give', 'RB')] },
      { id: 'a', name: 'Cats', players: [player('take', 'RB'), player('other', 'WR')] }],
  })
  const select = await screen.findByLabelText('Week and Vampire team') as HTMLSelectElement
  change('Week and Vampire team', select.options[2]!.value)
  change('Give from Bats', 'give')
  expect(screen.queryByText(/other · WR/)).toBeNull()
  change('Take from Cats', 'take')
  confirmRule()
  submit()
  await screen.findByText('Schedule updated.')
  expect(posted).toEqual([{ kind: 'vampire_swap', rule: 'same_position_on_win', season: 2026, week: 7,
    vampireRosterId: 'b', opponentRosterId: 'a', givePlayerId: 'give', takePlayerId: 'take' }])
})

it('retains the home league, rejects duplicate sports and submits only selected weights', async () => {
  const { posted, submit } = await open('royal', { kind: 'royal_standings', leagues: [
    { id: 'L', name: 'Home', sport: 'NFL' }, { id: 'B', name: 'Hoops', sport: 'NBA' },
    { id: 'C', name: 'Other', sport: 'NFL' },
  ] })
  fireEvent.click(await screen.findByLabelText('Other · NFL'))
  confirmRule()
  submit()
  expect(posted).toEqual([])
  fireEvent.click(screen.getByLabelText('Other · NFL'))
  fireEvent.click(screen.getByLabelText('Hoops · NBA'))
  change('Weight Home · NFL', '5')
  confirmRule()
  submit()
  await screen.findByText('Schedule updated.')
  expect(posted).toEqual([{ kind: 'royal_standings', season: 2026, rule: 'weighted_finish',
    legs: [{ leagueId: 'L', weight: 5 }, { leagueId: 'B', weight: 1 }] }])
})

it('allows cancellation without eligible fixtures and disables new jobs', async () => {
  const { fetcher } = await open('vampire', { kind: 'vampire_swap', games: [], teams: [] }, [
    { id: 'old', metadata: { kind: 'vampire_swap', week: 4 }, status: 'scheduled', scheduledFor: '2099-01-01T00:00:00Z' },
  ])
  fireEvent.click(await screen.findByText('Cancel'))
  await screen.findByText('Schedule updated.')
  expect(fetcher.mock.calls.some(([url, init]) => init.method === 'DELETE' && url.endsWith('?id=old'))).toBe(true)
  expect((screen.getByText('Schedule once') as HTMLButtonElement).disabled).toBe(true)
})

it.each(['pirate', 'survivor_guillotine', 'merged_devy'])('does not offer a transfer in %s', variant => {
  const { container } = render(<SeasonActionSchedule leagueId="L" variant={variant} season={2026} />)
  expect(container.querySelector('form')).toBeNull()
})
