import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AFTER_NAVIGATION_MS, afterPageLoad, inTurn } from '@/lib/core-app/afterPageLoad'

const readyState = (value: DocumentReadyState) => vi.spyOn(document, 'readyState', 'get').mockReturnValue(value)
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('afterPageLoad', () => {
  it('waits for a page that is still streaming in, however long that takes', () => {
    readyState('interactive')
    const run = vi.fn()
    afterPageLoad(run)
    vi.advanceTimersByTime(60_000)
    expect(run).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(1_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('after an in-app navigation there is no load event, so it waits a moment instead', () => {
    readyState('complete')
    const run = vi.fn()
    afterPageLoad(run)
    vi.advanceTimersByTime(AFTER_NAVIGATION_MS - 1)
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('does nothing once cancelled, before or after load', () => {
    readyState('interactive')
    const early = vi.fn()
    afterPageLoad(early)()
    const late = vi.fn()
    const cancel = afterPageLoad(late)
    window.dispatchEvent(new Event('load'))
    cancel()
    vi.advanceTimersByTime(60_000)
    expect(early).not.toHaveBeenCalled()
    expect(late).not.toHaveBeenCalled()
  })
})

describe('inTurn', () => {
  it('runs jobs one after another, and a failure does not hold up the next', async () => {
    vi.useRealTimers()
    let running = 0
    let most = 0
    const job = (fail = false) => async () => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 3))
      running -= 1
      if (fail) throw new Error('no')
      return 'ok'
    }
    const results = await Promise.allSettled([inTurn(job()), inTurn(job(true)), inTurn(job())])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    expect(most).toBe(1)
  })
})
