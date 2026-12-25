// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { afterRoomPaint, DRAFT_ROWS_READY } from '@/lib/analytics/afterRoomPaint'

beforeEach(() => {
  vi.useFakeTimers()
  history.replaceState(null, '', '/drafts/private')
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
  vi.stubGlobal('requestIdleCallback', undefined)
})
afterEach(() => {
  history.replaceState(null, '', '/')
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for rows and a paint opportunity, starts once and cancels the fallback', () => {
  const start = vi.fn()
  const cancel = afterRoomPaint(start)
  vi.advanceTimersByTime(10000)
  expect(start).not.toHaveBeenCalled()
  window.dispatchEvent(new Event(DRAFT_ROWS_READY))
  window.dispatchEvent(new Event(DRAFT_ROWS_READY))
  vi.advanceTimersByTime(16)
  expect(start).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
  expect(start).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(60000)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})

it('handles rows already mounted and cancels on cleanup', () => {
  document.body.innerHTML = '<div data-draft-rows-ready></div>'
  const start = vi.fn()
  afterRoomPaint(start)()
  const cancel = afterRoomPaint(start)
  vi.advanceTimersByTime(100)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})

it('falls back when a room has no player rows', () => {
  const start = vi.fn()
  const cancel = afterRoomPaint(start)
  vi.advanceTimersByTime(60100)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})

it('preserves normal startup outside a draft', () => {
  history.replaceState(null, '', '/drafts')
  const start = vi.fn()
  const cancel = afterRoomPaint(start)
  vi.advanceTimersByTime(10)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})

it('leaves searchable rows responsive through typing then starts once after quiet', () => {
  document.body.innerHTML = '<div data-draft-rows-ready><input data-testid="draft-player-search-input"></div>'
  const start = vi.fn()
  const cancel = afterRoomPaint(start)
  vi.advanceTimersByTime(11000)
  expect(start).not.toHaveBeenCalled()
  document.querySelector('input')!.dispatchEvent(new Event('input'))
  vi.advanceTimersByTime(11000)
  expect(start).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1100)
  expect(start).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(60000)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})

it('bounds continuous input and cleans up pending work on unmount', () => {
  document.body.innerHTML = '<input data-draft-rows-ready data-testid="draft-player-search-input">'
  const start = vi.fn()
  const first = afterRoomPaint(start)
  vi.advanceTimersByTime(500)
  first()
  const cancel = afterRoomPaint(start)
  for (let i = 0; i < 6; i++) {
    vi.advanceTimersByTime(10000)
    document.querySelector('input')!.dispatchEvent(new Event('input'))
  }
  vi.advanceTimersByTime(20000)
  expect(start).toHaveBeenCalledOnce()
  cancel()
})
