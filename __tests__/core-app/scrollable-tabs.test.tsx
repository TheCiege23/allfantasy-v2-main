import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScrollableTabs } from '@/components/core-app/ScrollableTabs'

/** A 300px row holding 600px of tabs; each tab is 100px wide and moves with the row's scroll. */
let rowWidth = 300
beforeEach(() => {
  rowWidth = 300
  const px = (get: (el: HTMLElement) => number) => ({ configurable: true, get(this: HTMLElement) { return get(this) } })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', px(() => rowWidth))
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', px((el) => (el.tagName === 'NAV' ? 600 : rowWidth)))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const nav = this.closest('nav')
    const left = nav && this !== nav ? [...nav.children].indexOf(this) * 100 - nav.scrollLeft : 0
    const width = this === nav || !nav ? rowWidth : 100
    return { left, right: left + width, width, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth
})

const tabs = (current: number, count = 0) => (
  <ScrollableTabs>
    <nav>{['A', 'B', 'C', 'D', 'E', 'F'].map((name, i) => <button key={name} type="button" aria-current={i === current ? 'page' : undefined}>{name}{i === 0 && count ? count : ''}</button>)}</nav>
  </ScrollableTabs>
)
const frame = () => act(async () => { await new Promise((done) => requestAnimationFrame(() => done(null))) })

describe('ScrollableTabs', () => {
  it('shows an arrow only on a side with more tabs, and opens on the current tab', async () => {
    const { container, getByLabelText } = render(tabs(0))
    await frame()
    expect(container.querySelector('.af-scroll-tabs')!.getAttribute('data-overflow')).toBe('true')
    expect((getByLabelText('Show previous tabs') as HTMLButtonElement).disabled).toBe(true)
    expect((getByLabelText('Show next tabs') as HTMLButtonElement).disabled).toBe(false)

    const far = render(tabs(4))
    await frame()
    expect(far.container.querySelector('nav')!.scrollLeft).toBeGreaterThanOrEqual(200)
  })

  it('a redraw of the same tabs leaves the row where the reader scrolled it; a new current tab is brought into view', async () => {
    const { container, rerender } = render(tabs(0))
    await frame()
    const row = container.querySelector('nav')!
    row.scrollLeft = 300
    rerender(tabs(0, 3))
    await frame()
    expect(row.scrollLeft).toBe(300)
    rerender(tabs(1, 3))
    await frame()
    expect(row.scrollLeft).toBeLessThanOrEqual(100)
  })
})
