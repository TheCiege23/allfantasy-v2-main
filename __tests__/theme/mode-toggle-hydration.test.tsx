/**
 * The theme pill told the truth only on System (2026-12-04). The server cannot read the stored setting,
 * so it rendered the default ("Dark"); the browser's first render read the real one; and
 * `suppressHydrationWarning` kept the server's text and data-mode-setting. With Light or AF Legacy chosen
 * the pill said "Dark" until the setting changed, which is what made it look like it "says Dark in both
 * modes". These tests hydrate real server HTML, which is the only way to see that bug: a plain client
 * render never has a server pass to disagree with.
 *
 * The cycle button now names what a tap does ("Switch to Dark"); its accessible name and
 * data-mode-setting still carry the setting itself.
 */
import React from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/components/auth/useOptionalSession', () => ({ useOptionalSession: () => ({ data: null }) }))

import { ThemeProvider } from '@/components/theme/ThemeProvider'
import { ModeToggle } from '@/components/theme/ModeToggle'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) as never
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  container.remove()
  window.localStorage.clear()
  delete document.documentElement.dataset.mode
})

/** Server pass with no document mode (what the server knows), then hydrate where `stored` is saved. */
async function serverThenHydrate(stored: string, painted: string, node: React.ReactNode) {
  delete document.documentElement.dataset.mode
  const html = renderToString(<ThemeProvider>{node}</ThemeProvider>)
  container.innerHTML = html
  const serverText = container.textContent
  window.localStorage.setItem('af_mode', stored)
  document.documentElement.dataset.mode = painted // the inline script paints before React hydrates
  const errors: unknown[] = []
  await act(async () => {
    root = hydrateRoot(container, <ThemeProvider>{node}</ThemeProvider>, { onRecoverableError: (e) => errors.push(e) })
  })
  return { serverText, errors }
}

describe('theme pill after hydration', () => {
  it.each([
    ['light', 'light', 'Switch to Dark', 'Current theme: Light · Switch to Dark theme'],
    ['legacy', 'legacy', 'Switch to System', 'Current theme: AF Legacy · Switch to System theme'],
    ['dark', 'dark', 'Switch to AF Legacy', 'Current theme: Dark · Switch to AF Legacy theme'],
    ['system', 'light', 'Switch to Light', 'Current theme: System · Switch to Light theme'],
  ])('stored %s: names the setting and the tap, never the server default', async (stored, painted, text, aria) => {
    const { serverText, errors } = await serverThenHydrate(stored, painted, <ModeToggle />)
    // The server pass is neutral: it cannot know the setting, so it does not guess one.
    expect(serverText).toBe('Theme')
    const button = container.querySelector('button')!
    expect(button.textContent).toBe(text)
    expect(button.getAttribute('data-mode-setting')).toBe(stored)
    expect(button.getAttribute('aria-label')).toBe(aria)
    // The visible words are inside the accessible name (WCAG 2.5.3, label in name).
    expect(aria).toContain(text)
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(errors).toEqual([])
  })

  it('the picker checks the stored setting after hydration, not the server default', async () => {
    const { errors } = await serverThenHydrate('light', 'light', <ModeToggle variant="picker" />)
    const checked = [...container.querySelectorAll('[role="radio"]')].filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(checked.map((r) => r.textContent)).toEqual(['Light'])
    expect(errors).toEqual([])
  })
})
