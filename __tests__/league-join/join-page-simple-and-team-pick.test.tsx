// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * /join: one clear action per screen (no creator links, no password box unless the league has a
 * password), and a join that leaves the person with no team (`claimPrompt`, a league brought over
 * from another platform) takes them to pick their team instead of dropping them on the league home.
 */

const m = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  params: new URLSearchParams(''),
  requiresPassword: false,
  joinBody: { success: true, leagueId: 'L1', alreadyMember: false, claimPrompt: true } as Record<string, unknown>,
}))

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: vi.fn() }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: null }) }))
vi.mock('next/navigation', () => ({ useSearchParams: () => m.params, useRouter: () => m.router }))
vi.mock('@/components/league-join/SleeperTeamClaim', () => ({ SleeperTeamClaim: () => null }))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))

import JoinByCodePage from '@/app/join/page'

let calls: Array<{ url: string; method: string; body?: string }> = []
let claimStatus = 200

beforeEach(() => {
  calls = []
  claimStatus = 200
  m.params = new URLSearchParams('')
  m.requiresPassword = false
  m.joinBody = { success: true, leagueId: 'L1', alreadyMember: false, claimPrompt: true }
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body as string | undefined })
    if (u.startsWith('/api/leagues/join/preview')) {
      return new Response(JSON.stringify({ leagueId: 'L1', name: 'Old Guard', sport: 'NFL', requiresPassword: m.requiresPassword }), { status: 200 })
    }
    if (u === '/api/leagues/join') return new Response(JSON.stringify(m.joinBody), { status: 200 })
    if (u === '/api/leagues/L1/claim-roster' && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ ok: true, alreadyClaimed: false, rosters: [
        { rosterId: 'r-kings', teamName: 'Kings', ownerName: 'Dana' },
        { rosterId: 'r-brigade', teamName: 'Brigade', ownerName: null },
      ] }), { status: 200 })
    }
    if (u === '/api/leagues/L1/claim-roster') {
      return new Response(JSON.stringify(claimStatus === 200 ? { ok: true, rosterId: 'r-kings' } : { error: 'That team was just taken.' }), { status: claimStatus })
    }
    return new Response('{}', { status: 200 })
  }) as never
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('team-specific invitations', () => {
  it.each([
    [true, '/league/L1?tab=draft'],
    [false, '/league/L1'],
  ] as const)('replaces the invitation exactly once after a successful seat claim (preDraft %s)', async (preDraft, href) => {
    m.router.replace.mockClear()
    m.params = new URLSearchParams('code=OLD1&team=roster-01234')
    m.joinBody = { success: true, leagueId: 'L1', preDraft }
    render(<JoinByCodePage />)
    fireEvent.click(await screen.findByTestId('league-join-button'))
    await waitFor(() => expect(m.router.replace).toHaveBeenCalledWith(href))
    expect(m.router.replace).toHaveBeenCalledTimes(1)
    const joins = calls.filter(call => call.url === '/api/leagues/join' && call.method === 'POST')
    expect(joins).toHaveLength(1)
    expect(JSON.parse(joins[0]!.body!)).toMatchObject({ code: 'OLD1', rosterId: 'roster-01234' })
  })
})

describe('the code-entry screen', () => {
  it('asks for the code and nothing else', () => {
    const { container } = render(<JoinByCodePage />)
    expect(container.querySelectorAll('input')).toHaveLength(1)
    expect(container.querySelector('input[type="password"]')).toBeNull()
    expect(screen.queryByText(/creator/i)).toBeNull()
    expect(container.querySelectorAll('button')).toHaveLength(1)
  })

  it('stays put while the code is typed, and looks nothing up until Continue', () => {
    render(<JoinByCodePage />)
    fireEvent.change(screen.getByLabelText('Invite code'), { target: { value: 'ABC' } })
    expect(screen.getByTestId('league-join-continue')).toBeTruthy()
    expect(calls).toHaveLength(0)
  })
})

describe('the password box', () => {
  it('is not shown for a league without a password', async () => {
    m.params = new URLSearchParams('code=OLD1')
    const { container } = render(<JoinByCodePage />)
    await screen.findByTestId('league-join-button')
    expect(container.querySelector('input[type="password"]')).toBeNull()
  })

  it('is shown when the league requires one', async () => {
    m.params = new URLSearchParams('code=OLD1')
    m.requiresPassword = true
    const { container } = render(<JoinByCodePage />)
    await waitFor(() => expect(container.querySelector('input[type="password"]')).not.toBeNull())
  })
})

describe('a join that leaves the member with no team', () => {
  beforeEach(() => {
    m.params = new URLSearchParams('code=OLD1')
  })

  it('goes straight to picking a team, and claims it through the existing endpoint', async () => {
    render(<JoinByCodePage />)
    fireEvent.click(await screen.findByTestId('league-join-button'))
    expect(await screen.findByTestId('league-join-team-pick')).toBeTruthy()
    fireEvent.click(await screen.findByRole('radio', { name: /Kings/ }))
    fireEvent.click(screen.getByTestId('imported-team-pick-confirm'))
    await waitFor(() =>
      expect(calls.find((c) => c.url === '/api/leagues/L1/claim-roster' && c.method === 'POST')?.body).toBe(JSON.stringify({ rosterId: 'r-kings' })),
    )
  })

  it('says why when the team cannot be claimed, and keeps the picker', async () => {
    claimStatus = 409
    render(<JoinByCodePage />)
    fireEvent.click(await screen.findByTestId('league-join-button'))
    fireEvent.click(await screen.findByRole('radio', { name: /Brigade/ }))
    fireEvent.click(screen.getByTestId('imported-team-pick-confirm'))
    expect(await screen.findByText('That team was just taken.')).toBeTruthy()
    expect(screen.getByTestId('imported-team-pick')).toBeTruthy()
  })

  it('an ordinary join shows one action and no unrelated links', async () => {
    m.joinBody = { success: true, leagueId: 'L1', alreadyMember: false }
    render(<JoinByCodePage />)
    fireEvent.click(await screen.findByTestId('league-join-button'))
    expect(await screen.findByText('You joined the league.')).toBeTruthy()
    expect(screen.queryByTestId('league-join-team-pick')).toBeNull()
    expect(screen.queryByText('Dashboard')).toBeNull()
    expect(screen.queryByText('Creators')).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })
})
