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
