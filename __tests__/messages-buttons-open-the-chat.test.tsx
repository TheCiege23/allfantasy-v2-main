// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ usePathname: () => '/settings', useRouter: () => ({ push: vi.fn() }) }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={String(href)} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/i18n/LanguageToggle', () => ({ default: () => null }))

import { MobileNavigationDrawer } from '@/components/shell/MobileNavigationDrawer'
import { getPrimaryNavGroups, getPrimaryNavItems } from '@/lib/navigation'
import { getTopBarUtilities } from '@/lib/notification-center'

/*
 * "Send every Messages button to the new chat" (owner, 2026-12-23). They opened the old inbox page,
 * with none of the new chat in it.
 */

describe('the Messages buttons', () => {
  it('open the chat from the top bar and the menus', () => {
    const all = [...getPrimaryNavItems(false), ...getPrimaryNavGroups(false).flatMap((g) => g.items)]
    const messages = all.filter((i) => i.label === 'Messages')
    expect(messages).toHaveLength(2)
    for (const item of messages) expect(item.href).toBe('/core?openChat=dms')
    expect(getTopBarUtilities({ isAuthenticated: true, isAdmin: false }).find((u) => u.id === 'messages')?.href).toBe('/core?openChat=dms')
  })

  it('are in the phone menu, where Notifications opens notifications and not messages', () => {
    render(<MobileNavigationDrawer open onClose={() => {}} />)
    expect(screen.getByRole('link', { name: 'Messages' }).getAttribute('href')).toBe('/core?openChat=dms')
    expect(screen.getByRole('link', { name: 'Notifications' }).getAttribute('href')).toBe('/app/notifications')
  })
})

describe('nothing links to the old inbox any more', () => {
  /** Files that name the address without sending anyone there. */
  const NOT_LINKS = new Set([
    'lib/routing/DeepLinkHandler.ts',
    'lib/demo-league/demoLinks.ts',
    'lib/monetization/feature-monetization-matrix.ts',
    // "Ask Chimmy" opens that page's Chimmy screen with a question and a league attached.
    'lib/chimmy-chat/AIContextRouter.ts',
    'components/ai-hub/UnifiedAIWorkbench.tsx',
  ])
  const LINK = /["'`]\/messages(?=["'`?/])/

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'api' ? [] : sources(path)
      return /\.tsx?$/.test(name) ? [path] : []
    })
  }

  it('recognises one when it sees it', () => {
    expect(LINK.test('<Link href="/messages">')).toBe(true)
    expect(LINK.test('router.push(`/messages?thread=${id}`)')).toBe(true)
    expect(LINK.test("fetch('/api/x' + '/messages-archive')")).toBe(false)
  })

  it('in app, components or lib', () => {
    const files = ['app', 'components', 'lib'].flatMap(sources).filter((f) => !f.startsWith('app/messages/') && !NOT_LINKS.has(f))
    expect(files.length).toBeGreaterThan(1000)
    const offenders = files.filter((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .some((line) => LINK.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line) && !/endsWith|includes|\.startsWith/.test(line)),
    )
    expect(offenders).toEqual([])
  })
})
