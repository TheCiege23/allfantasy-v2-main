import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const { pathname } = vi.hoisted(() => ({ pathname: vi.fn() }))
vi.mock('next/navigation', () => ({ usePathname: pathname }))
vi.mock('@/components/theme/ModeToggle', () => ({
  ModeToggle: () => <button type="button">Theme</button>,
}))

import { GlobalModeToggle } from '@/components/theme/GlobalModeToggle'

describe('tournament invitation theme control', () => {
  it('keeps the floating control away from the invitation actions', () => {
    pathname.mockReturnValue('/tournament-entry/tournament-one')
    expect(renderToStaticMarkup(<GlobalModeToggle />)).toBe('')
  })

  it('retains the control on other routes', () => {
    pathname.mockReturnValue('/pricing')
    expect(renderToStaticMarkup(<GlobalModeToggle />)).toContain('data-af-mode-toggle')
  })
})
