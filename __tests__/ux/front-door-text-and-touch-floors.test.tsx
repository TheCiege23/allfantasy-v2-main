// @vitest-environment jsdom
/**
 * Front-door floors (docs/simplify/PLAN.md, "Every device", backlog items 2 and 3, 2026-12-04):
 * every piece of text on the landing page, sign-in, sign-up and the invite is 12px or larger, and
 * every control a finger can reach is 44px tall.
 *
 * The device pass measured 11-11.5px text in the shared auth and landing styles, the Terms / Privacy /
 * State notice links at 15-16px tall, the floating theme button at 34px on touch tablets, and the
 * landing bar's Sign in / Sign up buttons at 36px in iPad landscape. jsdom applies no stylesheet and
 * no media query, so the sizes themselves are measured in a real browser; this pins the rules and the
 * touch classes, and keeps a later 11px from creeping back into either stylesheet.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('next-auth/react', () => ({ signIn: vi.fn() }))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth/SocialProviderResolver', () => ({ isSocialProviderEnabled: (p: string) => p === 'google' }))
vi.mock('next/navigation', () => ({ usePathname: () => '/' }))
vi.mock('@/components/theme/ModeToggle', () => ({
  ModeToggle: (props: { className?: string }) => <button className={props.className}>Theme</button>,
}))

import { InviteJoinWelcome } from '@/components/league-join/InviteJoinWelcome'
import { GlobalModeToggle } from '@/components/theme/GlobalModeToggle'

afterEach(cleanup)

const TOUCH_44 = ['[@media(pointer:coarse)]:inline-flex', '[@media(pointer:coarse)]:min-h-[44px]', '[@media(pointer:coarse)]:items-center']

describe('touch targets', () => {
  it('makes the invite legal links 44px on a touch screen', () => {
    render(<InviteJoinWelcome leagueName="Hoops Sunday" sportLabel="NBA" teamCount={10} openTeams={1} inviterName="Mike" callbackUrl="/join/t" />)
    for (const name of ['State notice', 'Terms', 'Privacy']) {
      const link = screen.getByRole('link', { name })
      for (const c of TOUCH_44) expect(link.className.split(' ')).toContain(c)
      expect(link.className.split(' ')).toContain('underline')
    }
  })

  it('makes the floating theme button 44px on any touch screen, not only under 720px', () => {
    render(<GlobalModeToggle />)
    const cls = screen.getByRole('button', { name: 'Theme' }).className.split(' ')
    for (const c of [...TOUCH_44, '[@media(pointer:coarse)]:min-w-[44px]', '[@media(pointer:coarse)]:justify-center']) expect(cls).toContain(c)
    // The phone floor it already had stays.
    expect(cls).toContain('max-[720px]:min-h-[44px]')
  })
})

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const AUTH = read('components/core-app/af-auth.css')
const LANDING = read('components/core-app/af-landing.css')

/** Every px font size declared in a sheet: `font-size: 11px` and the shorthand `font: 700 11px/1 …`. */
function fontSizes(css: string): number[] {
  const out: number[] = []
  for (const m of css.matchAll(/font-size:\s*([\d.]+)px/g)) out.push(Number(m[1]))
  for (const m of css.matchAll(/(?:^|[;{\s])font:[^;]*?\s([\d.]+)px/g)) out.push(Number(m[1]))
  return out
}

/** The body of the first rule whose selector list is exactly `selector` (inside media queries too). */
function ruleBody(css: string, selector: string): string {
  const re = new RegExp(`(?:^|[}{;])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\s*\\{([^}]*)\\}`)
  return css.match(re)?.[1] ?? ''
}

describe('12px text floor in the front-door stylesheets', () => {
  it.each([
    ['af-auth.css', AUTH],
    ['af-landing.css', LANDING],
  ])('%s declares no font size under 12px', (_name, css) => {
    const sizes = fontSizes(css)
    expect(sizes.length).toBeGreaterThan(10)
    expect(sizes.filter((n) => n < 12)).toEqual([])
  })

  it('raises the app-wide 11px .af-label on sign-in / sign-up and in the landing footer only', () => {
    expect(ruleBody(AUTH, '.af-core.af-au .af-label')).toMatch(/font-size:\s*12px/)
    expect(ruleBody(LANDING, '.af-core .af-lp-footer .af-label')).toMatch(/font-size:\s*12px/)
    // Never page-wide on the landing: `.af-lp-chimmy-copy .af-label` is 15px and a (0,3,0) floor would shrink it.
    expect(LANDING).not.toMatch(/\.af-core\.af-lp \.af-label\s*\{/)
  })
})

describe('44px touch rules in the front-door stylesheets', () => {
  const coarse = (css: string) => [...css.matchAll(/@media \(pointer: coarse\)\s*\{([\s\S]*?\})\s*\}/g)].map((m) => m[1]).join('\n')

  it('gives the sign-up legal links a 44px box under a finger', () => {
    const block = coarse(AUTH)
    expect(block).toMatch(/\.af-au-oauth-note a,\s*\.af-au-check a\s*\{[^}]*min-height:\s*44px/)
    expect(block).toMatch(/display:\s*inline-flex/)
  })

  it('gives the landing bar buttons 44px under a finger at every width', () => {
    expect(coarse(LANDING)).toMatch(/\.af-core \.af-lp-nav \.af-btn\s*\{[^}]*min-height:\s*44px/)
  })
})
