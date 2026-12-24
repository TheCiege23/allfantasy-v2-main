import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AFTER_NAVIGATION_MS, afterPageLoad, inTurn } from '@/lib/core-app/afterPageLoad'
import { SCREEN_WAIT_LIMIT_MS, resetScreenLoads, screenRequest, trackScreen } from '@/lib/core-app/screenLoads'

const readyState = (value: DocumentReadyState) => vi.spyOn(document, 'readyState', 'get').mockReturnValue(value)
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); resetScreenLoads() })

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

  it('waits for the screen you tapped to finish streaming, not a fixed moment', async () => {
    readyState('complete')
    let body!: ReadableStreamDefaultController<Uint8Array>
    const load = trackScreen(screenRequest('/core?_rsc=a1', { headers: { rsc: '1' } }))
    const response = load(new Response(new ReadableStream<Uint8Array>({ start: (c) => { body = c } })))
    const run = vi.fn()
    afterPageLoad(run)
    body.enqueue(new Uint8Array([1]))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(run).not.toHaveBeenCalled()
    body.close()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run).toHaveBeenCalledTimes(1)
    expect(await response!.text()).toHaveLength(1) // the router still gets the whole body
  })

  it.each([['failed', (load: ReturnType<typeof trackScreen>) => load(null)], ['never finishes', () => {}]])(
    'a screen that %s does not hold the work back for good',
    async (_name, settle) => {
      readyState('complete')
      settle(trackScreen(screenRequest('/core', { headers: { rsc: '1' } })))
      const run = vi.fn()
      afterPageLoad(run)
      await vi.advanceTimersByTimeAsync(AFTER_NAVIGATION_MS + SCREEN_WAIT_LIMIT_MS + 1_000)
      expect(run).toHaveBeenCalledTimes(1)
    },
  )

  it('with no settling time asked for, runs at once when nothing is loading', () => {
    readyState('complete')
    const run = vi.fn()
    afterPageLoad(run, 0)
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
