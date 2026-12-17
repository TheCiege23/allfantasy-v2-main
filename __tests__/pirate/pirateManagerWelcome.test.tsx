/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'

const request = vi.fn()
beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  cleanup()
  request.mockReset()
  vi.unstubAllGlobals()
})

const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))

it('an imported manager can protect an IR player, win and take a player without writing to the league', async () => {
  render(<PirateActionLauncher leagueId="connected" primary="protections" home live={false} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  await click('Preview protections')
  await click('Lock Josh Allen')
  await click('Lock Christian Watson')
  await click('Save protections')
  expect(await screen.findByText('2 protected at kickoff')).toBeTruthy()
  await click('Choose your steal')
  const blocked = await screen.findByRole('button', { name: /Lamar Jackson/ })
  expect(blocked.hasAttribute('disabled')).toBe(true)
  await click(/Breece Hall/)
  await click('Send claim')
  expect(await screen.findByText('Breece Hall joined your team')).toBeTruthy()
  expect(screen.getByText(/one player over the limit/)).toBeTruthy()
  await click('Finish preview')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(request).not.toHaveBeenCalled()
  expect(window.localStorage.length).toBe(0)
})

it('an example exchange updates both roster slots, and a new preview can pass', async () => {
  render(<PirateActionLauncher leagueId="connected" primary="steal" home live={false} />)
  await click('Preview a steal')
  await click(/Breece Hall/)
  fireEvent.change(screen.getByLabelText('Optional player offered in return'), { target: { value: 'p7' } })
  await click('Send claim')
  expect(await screen.findByText(/accepted Jaylen Waddle/)).toBeTruthy()
  expect(screen.getByText(/Black Pearl Ballers · 10 players/)).toBeTruthy()
  expect(screen.queryByText('Jaylen Waddle')).toBeNull()
  await click('Finish preview')
  await click('Preview a steal')
  await click('Pass on this claim')
  expect(await screen.findByText('You passed on the steal')).toBeTruthy()
  expect(request).not.toHaveBeenCalled()
})

it('a hosted manager sees the weekly prompt after onboarding closes, without a second visit', async () => {
  const welcome = document.createElement('dialog')
  welcome.setAttribute('open', '')
  document.body.appendChild(welcome)
  try {
    request.mockResolvedValueOnce({ ok: true, json: async () => ({
      action: { label: 'Choose your player', week: 6, deadline: '2099-09-15T18:00:00Z' },
    }) }).mockResolvedValue({ ok: false, json: async () => ({ error: 'Test dashboard unavailable' }) })
    render(<PirateActionLauncher leagueId="native" primary="protections" live home />)
    await screen.findByRole('button', { name: 'Choose your player' })
    expect(request).toHaveBeenCalledTimes(1)
    expect(window.localStorage.length).toBe(0)
    welcome.removeAttribute('open')
    await screen.findByRole('dialog', { name: 'Pirate steals' })
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    await click('Close')
    expect(screen.queryByRole('dialog', { name: 'Pirate steals' })).toBeNull()
  } finally {
    welcome.remove()
  }
})
