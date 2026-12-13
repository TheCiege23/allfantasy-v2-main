// @vitest-environment jsdom
/** onFirstInteraction: the add-ons start at the visitor's first interaction, or after the fallback. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADD_ON_FALLBACK_MS, ADD_ON_START_EVENTS, onFirstInteraction } from '@/lib/analytics/posthogAddOns'

describe('onFirstInteraction', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it.each(ADD_ON_START_EVENTS)('starts once on %s, and not again', (type) => {
    const start = vi.fn()
    onFirstInteraction(start)
    expect(start).not.toHaveBeenCalled()
    window.dispatchEvent(new Event(type))
    expect(start).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(ADD_ON_FALLBACK_MS)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('counts a scroll inside an element, which does not bubble', () => {
    const start = vi.fn()
    const box = document.createElement('div')
    document.body.appendChild(box)
    onFirstInteraction(start)
    box.dispatchEvent(new Event('scroll', { bubbles: false }))
    expect(start).toHaveBeenCalledTimes(1)
    box.remove()
  })

  it('starts after the fallback for a visitor who touches nothing', () => {
    const start = vi.fn()
    onFirstInteraction(start)
    vi.advanceTimersByTime(ADD_ON_FALLBACK_MS - 1)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('a mouse moving over the page does not count', () => {
    const start = vi.fn()
    onFirstInteraction(start)
    window.dispatchEvent(new Event('mousemove'))
    window.dispatchEvent(new Event('pointermove'))
    expect(start).not.toHaveBeenCalled()
  })

  it('cancel stops both the listeners and the fallback', () => {
    const start = vi.fn()
    const cancel = onFirstInteraction(start)
    cancel()
    window.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(ADD_ON_FALLBACK_MS)
    expect(start).not.toHaveBeenCalled()
  })

  it('a throwing start does not escape into the page', () => {
    onFirstInteraction(() => {
      throw new Error('boom')
    })
    expect(() => window.dispatchEvent(new Event('keydown'))).not.toThrow()
  })
})
