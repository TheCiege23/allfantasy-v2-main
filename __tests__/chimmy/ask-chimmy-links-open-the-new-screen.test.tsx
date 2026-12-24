// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

/*
 * "Move the Ask Chimmy links" (owner, 2026-12-24). They opened two older Chimmy screens: the old inbox's
 * Chimmy tab, and the chat at /ai-chat that the phone's bottom bar went to.
 */

const { getServerSession, redirect } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`)
  }),
}))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({ redirect, usePathname: () => '/profile' }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={String(href)} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/seo/AIToolSeoLanding', () => ({ default: () => <p>public page</p> }))
vi.mock('@/components/landing/LandingToolVisitTracker', () => ({ LandingToolVisitTracker: () => null }))

import AIChatPage from '@/app/ai-chat/page'
import MobileBottomTabs from '@/components/navigation/MobileBottomTabs'
import { getPrimaryChimmyEntry } from '@/lib/ai-product-layer'
import { getToolToAIChatHref } from '@/lib/chimmy-chat'
import { readChimmyLinkContext } from '@/lib/chimmy/chatPage'

beforeEach(() => vi.clearAllMocks())

describe('Ask Chimmy', () => {
  it('opens the new screen from the top bar and the phone\'s bottom bar', () => {
    expect(getPrimaryChimmyEntry({ source: 'top_bar' }).href).toMatch(/^\/chimmy\/chat\?/)
    render(<MobileBottomTabs />)
    expect(screen.getByRole('link', { name: 'Chimmy' }).getAttribute('href')).toBe('/chimmy/chat')
  })

  it('takes a forecast\'s topic, team, season and week to the page that sends them', () => {
    const href = getToolToAIChatHref('playoff', { prompt: 'Odds?', leagueId: 'l1', teamId: 't7', season: 2026, week: 9 })
    const params = new URLSearchParams(href.split('?')[1])
    expect(readChimmyLinkContext((k) => params.get(k))).toEqual({ insightType: 'playoff', teamId: 't7', season: 2026, week: 9 })
  })
})

describe('/ai-chat', () => {
  it('sends a signed-in visitor to Chimmy with the question and league', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'u1' } })
    await expect(AIChatPage({ searchParams: Promise.resolve({ leagueId: 'l1', prompt: 'Start him?' }) })).rejects.toThrow(
      'REDIRECT /chimmy/chat?leagueId=l1&prompt=Start+him%3F',
    )
    await expect(AIChatPage({})).rejects.toThrow(/REDIRECT \/chimmy\/chat$/)
  })

  it('stays the public page for everyone else', async () => {
    getServerSession.mockResolvedValue(null)
    render(await AIChatPage({}))
    expect(screen.getByText('public page')).toBeTruthy()
    expect(redirect).not.toHaveBeenCalled()
  })
})

describe('links saved before the move', () => {
  it('forward from the old inbox\'s Chimmy tab, and only from that tab', async () => {
    const config = createRequire(import.meta.url)(resolve(process.cwd(), 'next.config.js'))
    const redirects = (await (config.default ?? config).redirects()) as Array<{ source: string }>
    expect(redirects.filter((r) => r.source === '/messages')).toEqual([
      {
        source: '/messages',
        has: [{ type: 'query', key: 'tab', value: 'ai' }],
        destination: '/chimmy/chat',
        permanent: false,
      },
    ])
  })
})

describe('nothing links to /ai-chat any more', () => {
  const LINK = /["'`]\/ai-chat(?=["'`?/])/

  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'api' ? [] : sources(path)
      return /\.tsx?$/.test(name) ? [path] : []
    })
  }

  it('in app, components or lib', () => {
    expect(LINK.test('{ href: "/ai-chat", label: "Chimmy" }')).toBe(true)
    expect(LINK.test('href={`/ai-chat?leagueId=${id}`}')).toBe(true)
    /* The page itself, and the ad tracker that names its visits. */
    const own = new Set(['app/ai-chat/page.tsx', 'components/meta/MetaPixelPageViewTracker.tsx'])
    const files = ['app', 'components', 'lib'].flatMap(sources)
    expect(files.length).toBeGreaterThan(1000)
    expect(files.filter((f) => !own.has(f) && LINK.test(readFileSync(f, 'utf8')))).toEqual([])
  })
})
