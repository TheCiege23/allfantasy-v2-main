import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

/*
 * /join/[token] in light mode (2026-12-04). The page is hard-coded dark Tailwind; the global
 * `.mode-readable` rules turned its white text dark but left its navy background, so a light-mode
 * invitee saw dark text on navy on every device. The regular page now carries `af-join` (repainted from
 * the light tokens in join-invite.css) and the Zombie page carries `af-draft-dark` (kept dark, with its
 * white text left white). jsdom applies no stylesheet, so the colours themselves are checked in a real
 * browser; this pins the wiring and keeps every rule off the dark page.
 */

const m = vi.hoisted(() => ({ auth: 'unauthenticated' as 'authenticated' | 'unauthenticated' | 'loading' }))

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: m.auth, data: null }), signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ token: 'TOK123' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))
vi.mock('@/components/ManagerRoleBadge', () => ({ ManagerRoleBadge: () => null }))

import JoinLeagueInvitePage from '@/app/join/[token]/page'

const team = { id: 't1', externalId: 'e1', teamName: 'Open Team 4', ownerName: '', avatarUrl: null, role: 'member', isOrphan: false, isClaimed: false, claimEligibility: 'open' }
const ZOMBIE = {
  teamCount: 12, joined: 9, inviter: 'Guap', season: 2026, draftAt: null, backgroundTheme: 'quarantine-zone',
  whispererSecret: false, lossToZombieInfects: false, bashingMargin: 128, maulingMargin: 211, reviveSerums: 3, bashShare: 0.25, maulShare: 0.5,
}

let status = 200
let payload: Record<string, unknown> = {}

beforeEach(() => {
  m.auth = 'unauthenticated'
  status = 200
  payload = { leagueId: 'L1', leagueName: 'Hoops Sunday', sport: 'NBA', teamCount: 10, inviterName: 'Mike', teams: [team] }
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(payload), { status })) as never
})

afterEach(() => vi.restoreAllMocks())

const pageRoot = () => document.querySelector('main') as HTMLElement

describe('/join/[token] follows light mode', () => {
  it('marks the regular invite page and its card for the light repaint', async () => {
    render(<JoinLeagueInvitePage />)
    const welcome = await screen.findByTestId('invite-join-welcome')
    expect(pageRoot().classList.contains('af-join')).toBe(true)
    expect(pageRoot().classList.contains('af-draft-dark')).toBe(false)
    expect(welcome.closest('.af-join-card')).toBeTruthy()
  })

  it('leaves room at the foot for the floating theme button, which covers 86-130px from the bottom', async () => {
    render(<JoinLeagueInvitePage />)
    await screen.findByTestId('invite-join-welcome')
    expect(pageRoot().classList.contains('pb-36')).toBe(true)
    expect(pageRoot().classList.contains('py-10')).toBe(false)
  })

  it('marks the dead-link page too, which shares the same wrapper', async () => {
    status = 404
    payload = { error: 'Invite not found or expired', reason: 'expired', inviterName: 'Mike', leagueName: 'Hoops Sunday' }
    render(<JoinLeagueInvitePage />)
    const dead = await screen.findByTestId('join-invite-dead')
    expect(pageRoot().classList.contains('af-join')).toBe(true)
    expect(dead.closest('.af-join-card')).toBeTruthy()
  })

  it('keeps the Zombie invite as its dark themed screen', async () => {
    payload = { ...payload, zombie: ZOMBIE }
    render(<JoinLeagueInvitePage />)
    await screen.findByTestId('zombie-join-hero')
    expect(pageRoot().classList.contains('af-draft-dark')).toBe(true)
    expect(pageRoot().classList.contains('af-join')).toBe(false)
  })
})

describe('join-invite.css', () => {
  const dir = path.join(process.cwd(), 'app/join/[token]')
  const css = fs.readFileSync(path.join(dir, 'join-invite.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((r) => r[1].split(',').map((s) => s.trim()))

  it('is imported by the page', () => {
    const page = fs.readFileSync(path.join(dir, 'page.tsx'), 'utf8')
    expect(page).toMatch(/^import '\.\/join-invite\.css'\s*$/m)
  })

  it('touches light mode only, so the dark page and a first visit are unchanged', () => {
    expect(selectors.length).toBeGreaterThan(8)
    for (const s of selectors) expect(s.startsWith('html[data-mode="light"] .af-join')).toBe(true)
  })

  it('repaints the background, the card, the pale accents and the focus ring', () => {
    const rule = (sel: string) => css.slice(css.indexOf(sel)).split('}')[0]
    expect(rule('html[data-mode="light"] .af-join {')).toMatch(/background-color:\s*var\(--bg\)/)
    expect(rule('html[data-mode="light"] .af-join .af-join-card')).toMatch(/background-color:\s*var\(--panel\)/)
    expect(rule('[class*="text-cyan-"]')).toMatch(/var\(--accent-cyan-strong\)/)
    expect(rule('[class*="text-red-"]')).toMatch(/var\(--accent-red-strong\)/)
    expect(rule('[class*="border-white/"]')).toMatch(/border-color/)
    expect(rule('[class*="ring-cyan-"]:focus-visible')).toMatch(/--tw-ring-color:\s*var\(--accent-cyan-strong\)/)
    // The card rule must come after the wash rule it shares a specificity with, or the card turns grey.
    expect(css.indexOf('.af-join .af-join-card')).toBeGreaterThan(css.indexOf('[class*="bg-white/"]'))
  })
})
