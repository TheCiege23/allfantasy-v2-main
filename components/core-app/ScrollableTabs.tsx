'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { createCommandPort, createDOMDriver, createDomainRuntime, createEngine, createRafScheduler, expAnimator } from '@openuji/scrollcraft'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import './af-scrollable-tabs.css'

/** Keep touch, wheel and focus scrolling native. Scrollcraft handles only explicit arrow requests. */
export function ScrollableTabs({ children }: { children: ReactElement }) {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  const strip = useRef<HTMLDivElement>(null)
  const move = useRef<(direction: number) => void>(() => {})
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
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    resize?.observe(box)
    resize?.observe(row)
    for (const item of Array.from(row.children)) resize?.observe(item)
    row.addEventListener('scroll', measure, { passive: true })
    row.addEventListener('pointerdown', stop)
    row.addEventListener('wheel', stop, { passive: true })
    motion?.addEventListener?.('change', stop)
    measure()
    // Recheck the selected destination after the arrows take their space.
    const frame = window.requestAnimationFrame?.(() => {
      const selected = row.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]')
      if (!selected) return
      const view = row.getBoundingClientRect()
      const tab = selected.getBoundingClientRect()
      if (tab.left < view.left || tab.right > view.right) {
        row.scrollLeft += tab.left - view.left - (view.width - tab.width) / 2
      }
    })
    return () => {
      if (frame != null) window.cancelAnimationFrame?.(frame)
      stop()
      resize?.disconnect()
      row.removeEventListener('scroll', measure)
      row.removeEventListener('pointerdown', stop)
      row.removeEventListener('wheel', stop)
      motion?.removeEventListener?.('change', stop)
    }
  }, [children])

  return (
    <div className="af-scroll-tabs" ref={strip} data-overflow={edges.after || edges.before || undefined}>
      {children}
      <button disabled={!edges.before} className="af-strip-before" type="button" aria-label={es ? 'Ver anteriores' : 'Show previous tabs'} onClick={() => move.current(-1)}>‹</button>
      <button disabled={!edges.after} className="af-strip-after" type="button" aria-label={es ? 'Ver siguientes' : 'Show next tabs'} onClick={() => move.current(1)}>›</button>
    </div>
  )
}
