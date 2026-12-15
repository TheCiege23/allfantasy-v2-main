import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DeadlineAutopilot } from '@/components/core-app/commissioner/DeadlineAutopilot'

const state = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => state }))

const deadline = { key: 'custom:example', label: 'Trade deadline', kind: 'trade', at: '2099-06-11T14:00:00.000Z',
  targeted: false, recipients: 2, manualAllowed: true, lastSent: null }
const view = { canManage: true, enabled: true, entitled: true, sendEnabled: false, custom: [], deadlines: [deadline] }
const data = { ...deadline, enabled: true, entitled: true, sendEnabled: false,
  checkedAt: '2099-06-11T10:00:00.000Z', next: { stage: '24h', due: true, at: '2099-06-11T10:00:00.000Z' },
  audience: [{ name: 'Jules', now: 'custom', next: 'custom' }, { name: 'Avery', now: 'preferences', next: 'preferences' }],
  hasPending: true }
const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body })
const request = vi.fn()
beforeEach(() => {
  state.language = 'en'
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValueOnce(response(view)))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('only requests names on demand and never posts, saves or claims a reminder on refresh', async () => {
  request.mockResolvedValue(response(data))
  render(<DeadlineAutopilot leagueId="one" />)
  const open = await screen.findByText('Preview reminders')
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(open)
  expect(await screen.findByText('Jules')).toBeTruthy()
  expect(screen.getByText(/Automatic delivery is paused/)).toBeTruthy()
  expect(screen.getAllByText('1 of 2 eligible')).toHaveLength(2)
  fireEvent.click(screen.getByText('Refresh preview'))
  await screen.findByText('Jules')
  expect(request).toHaveBeenCalledTimes(3)
  for (const [url, opts] of request.mock.calls) {
    expect(url).toContain('/one/deadline-autopilot')
    expect(opts.method ?? 'GET').toBe('GET')
    expect(opts.cache).toBe('no-store')
  }
  expect(request.mock.calls[1][0]).toContain('preview=custom%3Aexample')
  fireEvent.click(screen.getByText('Close preview'))
  expect(screen.queryByText('Jules')).toBeNull()
})

it('discards an outstanding audience read on league switch', async () => {
  let finish!: (result: unknown) => void
  request.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValue(response(view))
  const screenView = render(<DeadlineAutopilot leagueId="one" />)
  fireEvent.click(await screen.findByText('Preview reminders'))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  screenView.rerender(<DeadlineAutopilot leagueId="two" />)
  expect(request.mock.calls[1][1].signal.aborted).toBe(true)
  finish(response(data))
  await screen.findByText('Preview reminders')
  expect(screen.queryByText('Jules')).toBeNull()
})

it.each([403, 409, 200])('keeps restricted and renamed deadlines out of a Spanish preview (%s)', async status => {
  state.language = 'es'
  request.mockResolvedValue(response({ ...data, label: 'Renamed' }, status))
  render(<DeadlineAutopilot leagueId="one" />)
  fireEvent.click(await screen.findByText('Vista previa de avisos'))
  expect((await screen.findByRole('alert')).textContent).toContain(status === 403 ? 'permiso' : 'venció')
  expect(screen.queryByText('Jules')).toBeNull()
})

it('hides a loaded audience when the commissioner starts changing deadlines', async () => {
  request.mockResolvedValue(response(data))
  render(<DeadlineAutopilot leagueId="one" />)
  fireEvent.click(await screen.findByText('Preview reminders'))
  await screen.findByText('Jules')
  const add = screen.getByRole('button', { name: /add a deadline/i })
  fireEvent.click(add)
  expect(screen.queryByText('Jules')).toBeNull()
  expect(screen.getByText('Save deadline edits before previewing.')).toBeTruthy()
  expect(request).toHaveBeenCalledTimes(2)
})

it('shows the schedule without management controls for a co-commissioner without league access', async () => {
  request.mockReset().mockResolvedValue(response({ ...view, canManage: false }))
  const { container } = render(<DeadlineAutopilot leagueId="one" />)
  await screen.findByText('Trade deadline')
  expect(container.querySelector('button, input, select')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})
