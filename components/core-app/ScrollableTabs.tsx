'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { createCommandPort, createDOMDriver, createDomainRuntime, createEngine, createRafScheduler, expAnimator } from '@openuji/scrollcraft'
import { useMessages } from '@/components/i18n/useMessages'
import { coreShellMessages } from '@/lib/core-app/messages/coreShell'
import './af-scrollable-tabs.css'

/** Keep touch, wheel and focus scrolling native. Scrollcraft handles only explicit arrow requests. */
export function ScrollableTabs({ children }: { children: ReactElement }) {
  const labels = useMessages(coreShellMessages)
  const strip = useRef<HTMLDivElement>(null)
  const move = useRef<(direction: number) => void>(() => {})
  /** The tab last brought into view, and the row width it was measured at. */
  const revealed = useRef<{ tab: HTMLElement; width: number } | null>(null)
  const [edges, setEdges] = useState({ before: false, after: false })

  useEffect(() => {
    const box = strip.current
    const row = box?.firstElementChild as HTMLElement | null
    if (!box || !row) return
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let engine: ReturnType<typeof createEngine> | undefined
    function stop() {
      engine?.destroy()
      engine = undefined
    }
    const measure = () => {
      const overflows = row.scrollWidth > box.clientWidth + 1
      const before = overflows && row.scrollLeft > 1
      const after = overflows && row.scrollWidth - row.clientWidth - row.scrollLeft > 1
      setEdges((old) => old.before === before && old.after === after ? old : { before, after })
    }
    move.current = (direction) => {
      stop()
      const end = row.scrollWidth - row.clientWidth
      const target = Math.max(0, Math.min(end, row.scrollLeft + direction * row.clientWidth * .8))
      if (motion?.matches) { row.scrollLeft = target; return }
      const driver = createDOMDriver(row, 'inline')
      engine = createEngine(driver, createRafScheduler(), createDomainRuntime(driver.limit))
      createCommandPort({ engine, animator: expAnimator(.28) }).scrollTo(target)
    }
    const bringIntoView = (item: HTMLElement) => {
      const view = row.getBoundingClientRect()
      const tab = item.getBoundingClientRect()
      // Where the arrows lie over the row, its scroll padding is the part they cover.
      const covered = parseFloat(getComputedStyle(row).scrollPaddingInlineStart) || 0
      if (tab.left < view.left + covered || tab.right > view.right - covered) {
        row.scrollLeft += tab.left - view.left - (view.width - tab.width) / 2
      }
    }
    // A browser leaves a half-hidden tab where it is on focus. Keyboard only: moving the row under a press would lose the tap.
    const focused = (event: FocusEvent) => {
      const item = event.target as HTMLElement
      if (item !== row && item.matches(':focus-visible')) bringIntoView(item)
    }
    // A narrower viewport can hide the selected link even when the route hasn't changed.
    // Only reveal on layout changes, never while the user scrolls the row, and never because the
    // page drew again (a new chat count): that would pull the row back from where they scrolled it.
    const reveal = () => {
      const selected = row.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]')
      if (!selected) return
      const width = row.clientWidth
      if (revealed.current?.tab === selected && revealed.current.width === width) return
      revealed.current = { tab: selected, width }
      bringIntoView(selected)
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      measure()
      reveal()
    })
    resize?.observe(box)
    resize?.observe(row)
    for (const item of Array.from(row.children)) resize?.observe(item)
    row.addEventListener('scroll', measure, { passive: true })
    row.addEventListener('focusin', focused)
    row.addEventListener('pointerdown', stop)
    row.addEventListener('wheel', stop, { passive: true })
    motion?.addEventListener?.('change', stop)
    measure()
    // Recheck the selected destination after the arrows take their space.
    const frame = window.requestAnimationFrame?.(reveal)
    return () => {
      if (frame != null) window.cancelAnimationFrame?.(frame)
      stop()
      resize?.disconnect()
      row.removeEventListener('scroll', measure)
      row.removeEventListener('focusin', focused)
      row.removeEventListener('pointerdown', stop)
      row.removeEventListener('wheel', stop)
      motion?.removeEventListener?.('change', stop)
    }
  }, [children])

  return (
    <div className="af-scroll-tabs" ref={strip} data-overflow={edges.after || edges.before || undefined}>
      {children}
      <button disabled={!edges.before} className="af-strip-before" type="button" aria-label={labels.previousTabs} onClick={() => move.current(-1)}>‹</button>
      <button disabled={!edges.after} className="af-strip-after" type="button" aria-label={labels.nextTabs} onClick={() => move.current(1)}>›</button>
    </div>
  )
}
