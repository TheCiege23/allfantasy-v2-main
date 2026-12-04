import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

/*
 * The floating light/dark pill stays off /create-league (2026-12-04). Pinned top-right there, it sat on
 * the quick-create screens' progress dots and on their Close button, the only way out of a page that
 * hides the app's header and tabs. The route is signed-in only, and signed-in people have the real
 * switch in the /core top bar and Settings › Preferences.
 */

const pathname = vi.hoisted(() => ({ current: '/create-league' }))
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }))
vi.mock('@/components/theme/ModeToggle', () => ({
  ModeToggle: () => <button type="button">Theme</button>,
}))

import { GlobalModeToggle } from '@/components/theme/GlobalModeToggle'

afterEach(() => cleanup())

describe('GlobalModeToggle on create-league', () => {
  it('is absent on every create-league path', () => {
    for (const p of ['/create-league', '/create-league/v2', '/leagues/create']) {
      pathname.current = p
      const { unmount } = render(<GlobalModeToggle />)
      expect(screen.queryByRole('button', { name: 'Theme' }), p).toBeNull()
      unmount()
    }
  })

  it('control: still renders on the landing page and other pages', () => {
    for (const p of ['/', '/pricing', '/leagues', '/create-leagues-guide']) {
      pathname.current = p
      const { unmount } = render(<GlobalModeToggle />)
      expect(screen.getByRole('button', { name: 'Theme' }), p).toBeInTheDocument()
      unmount()
    }
  })
})
