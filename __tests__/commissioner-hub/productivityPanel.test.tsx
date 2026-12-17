// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CommissionerProductivity } from '@/components/core-app/commissioner/CommissionerProductivity'

const at = '2026-12-15T15:00:00Z'
const report = {
  start: '2026-12-14T00:00:00Z', checked: at, end: at, name: 'Winter League',
  leagueId: 'L', scope: 'one', previous: false,
  receipts: [{ id: 'receipt001', kind: 'autoPicks', source: 'draft', at, pick: 4 }],
  completed: [{ id: 'task1', title: 'Check waivers', at }],
  pending: [{ title: 'Review vote', status: 'waiting_on_league_vote', due: at }],
}
const result = (data = report) => ({ ok: true, json: async () => data })
const fetchReport = vi.fn()
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', fetchReport.mockReset().mockResolvedValue(result()))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('waits until opened, lists evidence, then requests the previous week without changing the live queue', async () => {
  const { container } = render(<details><summary>Show</summary><CommissionerProductivity leagueId="L" language="en" /></details>)
  expect(fetchReport).not.toHaveBeenCalled()
  const fold = container.querySelector('details')!
  fold.open = true
  fireEvent(fold, new Event('toggle'))
  await screen.findByText('Winter League')
  expect(screen.getByText('Check waivers')).toBeTruthy()
  expect(screen.getByText('Review vote')).toBeTruthy()
  expect(screen.getByText(/#receipt001/)).toBeTruthy()
  expect(screen.getByText('Open task tracker').getAttribute('href')).toBe('#ch-queue')
  fetchReport.mockResolvedValueOnce(result({ ...report, previous: true, receipts: [], completed: [] }))
  fireEvent.click(screen.getByText('Last week'))
  await screen.findByText('No automation receipts for this week.')
  expect(screen.getByText('Review vote')).toBeTruthy()
  expect(screen.queryByText('Check waivers')).toBeNull()
  expect(fetchReport).toHaveBeenLastCalledWith('/api/core/commissioner-productivity?league=L&period=previous',
    expect.objectContaining({ cache: 'no-store' }))
})

it('keeps paired samples local, survives refresh and removes the selected measurement', async () => {
  render(<CommissionerProductivity leagueId="L" language="en" />)
  await screen.findByText('Unmeasured')
  fireEvent.click(screen.getByText(/Automatic draft picks/))
  fireEvent.change(screen.getByLabelText('Manual (seconds)'), { target: { value: '10' } })
  fireEvent.change(screen.getByLabelText('Review (seconds)'), { target: { value: '70' } })
  fireEvent.click(screen.getByText('Save sample'))
  expect(screen.getByText('Est. extra time')).toBeTruthy()
  expect(screen.getByText('1 min')).toBeTruthy()
  expect(fetchReport).toHaveBeenCalledTimes(1)
  const key = 'af:commissioner-time:v1:one'
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ kind: 'autoPicks', manual: 10, review: 70 }])
  fireEvent.click(screen.getByText('Refresh'))
  await screen.findByText('Est. extra time')
  fireEvent.click(screen.getByText('Remove'))
  expect(screen.getByText('Unmeasured')).toBeTruthy()
  expect(localStorage.getItem(key)).toBeNull()
})

it('isolates samples and reports across leagues and supports Spanish', async () => {
  localStorage.setItem('af:commissioner-time:v1:one', JSON.stringify([{ kind: 'autoPicks', manual: 50, review: 0 }]))
  const view = render(<CommissionerProductivity leagueId="L" language="es" />)
  await screen.findByText('50 s')
  fetchReport.mockResolvedValueOnce(result({ ...report, name: 'Dos', leagueId: 'M', scope: 'two' }))
  view.rerender(<CommissionerProductivity leagueId="M" language="es" />)
  await screen.findByText('Dos')
  expect(screen.getByText('Sin medir')).toBeTruthy()
  expect(screen.queryByText('Winter League')).toBeNull()
})

it('offers a retry after denial and handles unavailable storage without losing the report', async () => {
  fetchReport.mockResolvedValueOnce({ ok: false })
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('disabled') })
  render(<CommissionerProductivity leagueId="L" language="en" />)
  await screen.findByText('Could not load league activity.')
  expect(screen.queryByText('Review vote')).toBeNull()
  fireEvent.click(screen.getByText('Try again'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Browser storage'))
  expect(screen.getByText('Review vote')).toBeTruthy()
})
