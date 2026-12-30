/**
 * The site's floating light and dark button stays off player pages (2026-12-30). On a phone it sat on the answer,
 * the main button and the reader's own leagues. The page has the same switch in its top bar (page.test.tsx).
 */
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const pathname = vi.hoisted(() => ({ current: '/' }))
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }))
vi.mock('@/components/auth/useOptionalSession', () => ({ useOptionalSession: () => ({ data: null }) }))

import { GlobalModeToggle } from '@/components/theme/GlobalModeToggle'
import { ModeToggle } from '@/components/theme/ModeToggle'
import { ThemeProvider } from '@/components/theme/ThemeProvider'

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) as never
  window.localStorage.setItem('af_mode', 'light')
  document.documentElement.dataset.mode = 'light'
})
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  delete document.documentElement.dataset.mode
})

describe('the floating button', () => {
  it('is not drawn on a player page', () => {
    for (const p of ['/players/saquon-barkley-nfl-4866', '/players/lebron-james-nba-80']) {
      pathname.current = p
      const { container, unmount } = render(<GlobalModeToggle />)
      expect(container, p).toBeEmptyDOMElement()
      unmount()
    }
  })

  it('is still drawn where it was, the list of players included', () => {
    for (const p of ['/', '/pricing', '/players', '/players-guide']) {
      pathname.current = p
      const { unmount } = render(<GlobalModeToggle />)
      expect(screen.getByRole('button'), p).toBeInTheDocument()
      unmount()
    }
  })
})

describe('the switch in the top bar', () => {
  it('shows a sign the page can keep when it hides the words, and has the same name either way', () => {
    render(<ThemeProvider><ModeToggle icon /></ThemeProvider>)
    const button = screen.getByRole('button', { name: 'Current theme: Light · Switch to Dark theme' })
    expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(button.querySelector('[data-mode-words]')).toHaveTextContent('Switch to Dark')
    cleanup()
    // The control: everywhere else the button is only its words.
    render(<ThemeProvider><ModeToggle /></ThemeProvider>)
    expect(screen.getByRole('button', { name: 'Current theme: Light · Switch to Dark theme' }).querySelector('svg, span')).toBeNull()
  })

  it('changes the theme when it is pressed', () => {
    render(<ThemeProvider><ModeToggle icon /></ThemeProvider>)
    fireEvent.click(screen.getByRole('button'))
    expect(document.documentElement.dataset.mode).toBe('dark')
    expect(screen.getByRole('button', { name: /^Current theme: Dark/ })).toBeInTheDocument()
  })
})
