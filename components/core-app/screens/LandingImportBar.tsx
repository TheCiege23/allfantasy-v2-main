'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'

/** Anything that already offers the import, and the footer, where the page's small print must stay readable. */
const ALREADY_THERE = '[data-import-cta], .af-lp-footer'
const TYPING = 'input, textarea, select'

/**
 * The home page's main button, kept in reach: a bar along the bottom once the button itself has scrolled away.
 *
 * It is never a second copy of something on screen. It waits until no import button is visible, and it
 * steps aside while someone is typing, because a phone's keyboard would lift it over the box they are in.
 */
export function LandingImportBar({ href, cta, line }: { href: string; cta: string; line: string }) {
  const [away, setAway] = useState(false)
  const [typing, setTyping] = useState(false)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const onScreen = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(entry.target)
        else onScreen.delete(entry.target)
      }
      setAway(onScreen.size === 0)
    })
    document.querySelectorAll(ALREADY_THERE).forEach((el) => observer.observe(el))

    const onFocusIn = (e: FocusEvent) => setTyping(e.target instanceof Element && e.target.matches(TYPING))
    const onFocusOut = () => setTyping(false)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      observer.disconnect()
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  if (!away || typing) return null
  return (
    <div className="af-lp-import-bar" data-testid="landing-import-bar">
      <span className="af-lp-import-bar-line">{line}</span>
      <Link href={href} className="af-btn af-lp-import-btn" data-testid="landing-import-bar-link">
        {cta}
      </Link>
    </div>
  )
}
