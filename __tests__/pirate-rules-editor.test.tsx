// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PirateRulesEditor } from '@/components/league-settings/home/PirateRulesEditor'
import { readPirateRules } from '@/lib/pirate/rules'

let persisted = readPirateRules({})
let failSave = false
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  if (init?.method === 'PATCH') {
    if (failSave) return { ok: false, json: async () => ({ error: 'Settings are locked.' }) }
    persisted = JSON.parse(String(init.body))
  }
  return { ok: true, json: async () => ({ rules: { ...persisted } }) }
})

/** As the Settings hub draws it (2026-12-02): in its card, outside any shared save bar, so it saves itself. */
function editor() {
  return render(<PirateRulesEditor leagueId="test-league" />)
}

beforeEach(() => {
  persisted = readPirateRules({})
  failSave = false
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

describe('Pirate rules in the Settings hub', () => {
  it('saves with its own button and reloads server-confirmed values', async () => {
    const first = editor()
    const input = await screen.findByLabelText('Locks per team')
    expect((input as HTMLInputElement).value).toBe('3')
    fireEvent.change(input, { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText(/Require acceptance before/))
    expect(persisted.protectionLimit).toBe(3)
    fireEvent.click(screen.getByTestId('pirate-rules-save'))
    await screen.findByText('Pirate rules saved.')
    expect(persisted.protectionLimit).toBe(2)
    expect(persisted.exchangeRequiresConsent).toBe(true)
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')?.[0]).toBe('/api/leagues/test-league/pirate')
    first.unmount()
    editor()
    expect((await screen.findByLabelText('Locks per team') as HTMLInputElement).value).toBe('2')
  })

  it('saves the weekly jobs and the balance rules, and blocks a number outside its range', async () => {
    editor()
    fireEvent.click(await screen.findByLabelText(/Keep last week’s locks/))
    fireEvent.click(screen.getByLabelText(/Undo a steal when a scoring correction/))
    const cap = screen.getByLabelText('Most steals per team')
    fireEvent.change(cap, { target: { value: '21' } })
    expect((screen.getByTestId('pirate-rules-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(cap, { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('Wait before robbing the same team'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText(/one more lock for the bottom third/))
    fireEvent.click(screen.getByTestId('pirate-rules-save'))
    await screen.findByText('Pirate rules saved.')
    expect(persisted).toMatchObject({ keepLastWeekLocks: true, autoReverseCorrections: true, maxStealsPerSeason: 6, stealCooldownWeeks: 2, standingsLocks: true })
  })

  it('retains edits and shows the server error when save is rejected', async () => {
    failSave = true
    editor()
    fireEvent.change(await screen.findByLabelText('Locks per team'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('pirate-rules-save'))
    await screen.findByText('Settings are locked.')
    expect(screen.queryByText('Pirate rules saved.')).toBeNull()
    expect((screen.getByLabelText('Locks per team') as HTMLInputElement).value).toBe('2')
    expect(persisted.protectionLimit).toBe(3)
    await waitFor(() => expect((screen.getByTestId('pirate-rules-save') as HTMLButtonElement).disabled).toBe(false))
  })
})
