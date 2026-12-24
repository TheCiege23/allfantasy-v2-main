// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { observePoolViewport } from '@/components/app/draft-room/observePoolViewport'

describe('pool viewport startup', () => {
  it('avoids forced layout on mount and reports the measured border box', () => {
    const disconnect = vi.fn()
    const observe = vi.fn()
    let report!: ResizeObserverCallback
    class Observer {
      constructor(callback: ResizeObserverCallback) { report = callback }
      observe = observe
      disconnect = disconnect
    }
    const update = vi.fn()
    const scrollElement = document.createElement('div')
    const width = vi.spyOn(scrollElement, 'offsetWidth', 'get')
    const height = vi.spyOn(scrollElement, 'offsetHeight', 'get')
    const stop = observePoolViewport({
      scrollElement, targetWindow: { ResizeObserver: Observer } as unknown as Window,
    }, update)
    expect(observe).toHaveBeenCalledWith(scrollElement, { box: 'border-box' })
    expect(update).not.toHaveBeenCalled()
    report([{ borderBoxSize: [{ inlineSize: 360.4, blockSize: 611.7 }] }] as unknown as ResizeObserverEntry[], {} as ResizeObserver)
    expect(update).toHaveBeenCalledWith({ width: 360, height: 612 })
    expect(width).not.toHaveBeenCalled()
    expect(height).not.toHaveBeenCalled()
    stop?.()
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('measures on older browsers and removes the resize listener', () => {
    const target = new EventTarget() as Window
    const update = vi.fn()
    const stop = observePoolViewport({ scrollElement: document.createElement('div'), targetWindow: target }, update)
    target.dispatchEvent(new Event('resize'))
    expect(update).toHaveBeenCalledTimes(2)
    stop?.()
    target.dispatchEvent(new Event('resize'))
    expect(update).toHaveBeenCalledTimes(2)
  })
})
