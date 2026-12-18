import { useEffect, type RefObject } from 'react'

type Box = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>

// Find the nearest clear slot along the user's chosen edge. Only the
// displayed offset changes. The drag preference remains the anchor.
export function clearLauncherOffset(anchor: Box, controls: Box[], minTop = 72, maxBottom = anchor.bottom): number {
  const height = anchor.bottom - anchor.top
  const blocked = controls
    .filter(r => r.right > anchor.left - 4 && r.left < anchor.right + 4 && r.bottom > minTop && r.top < maxBottom + 4)
    .sort((a, b) => b.bottom - a.bottom)
  let top = anchor.top
  for (const r of blocked) {
    if (r.bottom + 4 <= top) break
    if (r.top - 4 < top + height) top = r.top - height - 4
  }
  if (top >= minTop) return top - anchor.top
  // A dragged launcher can be close to the header. Try below it too.
  top = anchor.top
  for (const r of blocked.sort((a, b) => a.top - b.top)) {
    if (r.top - 4 >= top + height) break
    if (r.bottom + 4 > top) top = r.bottom + 4
  }
  return top + height <= maxBottom ? top - anchor.top : 0
}

export function useLauncherClearance(ref: RefObject<HTMLButtonElement | null>, enabled: boolean) {
  useEffect(() => {
    const button = ref.current
    const shell = button?.closest('.af-shell')
    const content = shell?.querySelector('.af-content')
    if (!enabled || !button || !content || !shell || typeof ResizeObserver === 'undefined') return

    let offset = 0
    let frame = 0
    const measure = () => {
      frame = 0
      const rect = button.getBoundingClientRect()
      if (!rect.width || rect.top >= innerHeight) return
      const anchor = { left: rect.left, right: rect.right, top: rect.top - offset, bottom: rect.bottom - offset }
      const controls = content.querySelectorAll('a[href],button,summary,input,select,textarea,label,[role="button"],[role="switch"],[contenteditable="true"]')
      const boxes = Array.from(controls, el => el.getBoundingClientRect()).filter(r => r.width && r.height)
      const bar = shell.querySelector('.af-tabbar')?.getBoundingClientRect()
      const ceiling = shell.querySelector('.af-topbar')?.getBoundingClientRect().bottom ?? 0
      const floor = bar?.height ? bar.top - 8 : innerHeight - 16
      const next = clearLauncherOffset(anchor, boxes, Math.max(72, ceiling + 4), floor)
      if (next !== offset) {
        offset = next
        button.style.translate = next ? `0 ${next}px` : ''
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(content)
    observer.observe(button)
    const changes = new MutationObserver(schedule)
    changes.observe(content, { childList: true, subtree: true })
    changes.observe(button, { attributes: true, attributeFilter: ['data-moved', 'data-scroll-hidden', 'style'] })
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    button.addEventListener('transitionend', schedule)
    schedule()
    return () => {
      observer.disconnect()
      changes.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      button.removeEventListener('transitionend', schedule)
      cancelAnimationFrame(frame)
      button.style.translate = ''
    }
  }, [enabled, ref])
}
