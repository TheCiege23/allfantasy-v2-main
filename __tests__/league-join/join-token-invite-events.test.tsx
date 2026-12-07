import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

/*
 * /join/[token] records invite -> joined (2026-12-03). Simplify Phase 1 redesigned this page, and it sent
 * no open or join event, so the invite step of the front-door funnel could not be measured for it. It now
 * sends the same pair the /join?code= page does, tagged `src: 'token'`.
 */

const m = vi.hoisted(() => ({ auth: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading', beacon: vi.fn(), push: vi.fn() }))

vi.mock('@/lib/analytics/client', () => ({ sendProductAnalyticsBeacon: m.beacon }))
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: m.auth, data: null }), signIn: vi.fn() }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ token: 'TOK123' }),
  useRouter: () => ({ push: m.push, refresh: vi.fn() }),
}))
vi.mock('@/components/league-join/ClassGateNotice', () => ({ ClassGateNotice: () => null, isClassGateBlocked: () => false }))
vi.mock('@/components/ManagerRoleBadge', () => ({ ManagerRoleBadge: () => null }))

import JoinLeagueInvitePage from '@/app/join/[token]/page'

const team = { id: 't1', externalId: 'e1', teamName: 'Open Team 4', ownerName: '', avatarUrl: null, role: 'member', isOrphan: false, isClaimed: false, claimEligibility: 'open' }
const invite = { leagueId: 'L1', leagueName: 'Plain League', sport: 'NFL', teamCount: 12, teams: [team], zombie: null }

const events = (name: string) => m.beacon.mock.calls.filter((c) => c[0] === name).map((c) => c[1])

async function claimOpenTeam() {
  const button = await screen.findByTestId('join-claim')
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}

beforeEach(() => {
  m.auth = 'authenticated'
  m.beacon.mockClear()
  m.push.mockClear()
  window.sessionStorage.clear()
  globalThis.fetch = vi.fn(async (url: string) =>
    String(url).startsWith('/api/league/invite/claim')
      ? new Response(JSON.stringify({ leagueId: 'L1' }), { status: 200 })
      : new Response(JSON.stringify(invite), { status: 200 }),
  ) as never
})

afterEach(() => vi.restoreAllMocks())

describe('/join/[token] invite events', () => {
  it('counts one open, signed out, once the league is known', async () => {
    m.auth = 'unauthenticated'
    render(<JoinLeagueInvitePage />)
    await screen.findByText('Plain League')
    await waitFor(() => expect(events('product.league_invite.open')).toHaveLength(1))
    expect(events('product.league_invite.open')[0]).toEqual({ leagueId: 'L1', src: 'token', signedIn: false, returning: false })
  })

  it('shows the pre-draft type and rounds on a dynasty token invite', async () => {
    m.auth = 'unauthenticated'
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      ...invite,
      card: { draft: { status: 'unscheduled', at: null, type: 'Snake', rounds: 16 } },
    }))) as never
    render(<JoinLeagueInvitePage />)
    expect(await screen.findByTestId('league-invite-draft')).toHaveTextContent('Snake · 16 rounds')
  })

  it('counts the return from Google/Apple as returning, not as a second first open', async () => {
    window.sessionStorage.setItem('af_invite_open_TOK123', '1')
    render(<JoinLeagueInvitePage />)
    await waitFor(() => expect(events('product.league_invite.open')).toHaveLength(1))
    expect(events('product.league_invite.open')[0]).toMatchObject({ signedIn: true, returning: true })
  })

  it('counts the join when the team is claimed', async () => {
    render(<JoinLeagueInvitePage />)
    expect(events('product.league_invite.joined')).toEqual([])
    await claimOpenTeam()
    await waitFor(() => expect(events('product.league_invite.joined')).toHaveLength(1))
    expect(events('product.league_invite.joined')[0]).toMatchObject({ leagueId: 'L1', src: 'token' })
  })

  it.each([
    [true, '/league/L1?tab=draft'],
    [false, '/league/L1'],
  ])('opens the correct league view after a token claim (preDraft=%s)', async (preDraft, href) => {
    globalThis.fetch = vi.fn(async (url: string) =>
      String(url).startsWith('/api/league/invite/claim')
        ? new Response(JSON.stringify({ leagueId: 'L1', preDraft }), { status: 200 })
        : new Response(JSON.stringify(invite), { status: 200 }),
    ) as never

    render(<JoinLeagueInvitePage />)
    await claimOpenTeam()
    await waitFor(() => expect(m.push).toHaveBeenCalledWith(href))
  })

  it('does not count a join the server refused', async () => {
    globalThis.fetch = vi.fn(async (url: string) =>
      String(url).startsWith('/api/league/invite/claim')
        ? new Response(JSON.stringify({ error: 'That team was just taken.' }), { status: 409 })
        : new Response(JSON.stringify(invite), { status: 200 }),
    ) as never
    render(<JoinLeagueInvitePage />)
    await claimOpenTeam()
    await screen.findByText('That team was just taken.')
    expect(events('product.league_invite.joined')).toEqual([])
  })
})
