'use client'

import { useEffect, useRef, type RefObject } from 'react'

/**
 * What every full-screen Guilly layer owes the keyboard: focus goes to the box when it opens (`tabIndex={-1}` on it, so
 * its name is read and no button lights up by itself) and back where it was when it closes, Tab stays inside, Esc closes
 * it, and the page behind does not scroll.
 */
export function useModalFocus(active: boolean, boxRef: RefObject<HTMLElement | null>, onClose: (() => void) | undefined) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!active) return
    const before = document.activeElement as HTMLElement | null
    const stops = () => [...(boxRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? [])]
    boxRef.current?.focus({ preventScroll: true })
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current?.()
        return
      }
      if (e.key !== 'Tab') return
      const all = stops()
      const first = all[0]
      const last = all[all.length - 1]
      if (!first || !last) return
      if (e.shiftKey && (document.activeElement === first || document.activeElement === boxRef.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [active, boxRef])
}
