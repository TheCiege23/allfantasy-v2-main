import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

import { OpenChoppedLeagues } from '@/components/public-quick-join/OpenChoppedLeagues'

const overview = {
  sports: [
    { sport: 'NFL', available: false, reason: 'too_late_in_season' },
    { sport: 'NBA', available: true, reason: null },
  ],
  leagues: [
    { leagueId: 'L1', name: 'Open Chop NBA #1', sport: 'NBA', filled: 9, size: 12, fillDeadline: '2026-12-07T21:00:00.000Z', draftAt: null, draftScheduledAt: null, joinable: true, mine: false },
  ],
}

afterEach(() => {
  vi.unstubAllGlobals()
  push.mockReset()
})

describe('OpenChoppedLeagues', () => {
  it('lists open leagues with seats filled, and quick join posts the chosen sport then opens the league', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ ok: true, leagueId: 'L1', href: '/league/L1' }), { status: 200 })
        : new Response(JSON.stringify(overview), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<OpenChoppedLeagues />)
    expect(await screen.findByText(/9\/12 seats filled/)).toBeTruthy()
    expect(screen.getByText(/NFL \(too late in the season\)/)).toBeTruthy()
    expect(screen.getByText(/No entry fee, no prizes/)).toBeTruthy()

    fireEvent.click(screen.getByTestId('quick-join-chopped'))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/league/L1'))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ sport: 'NBA' })
  })

  it('a Join button on a row asks for that league', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ ok: true, leagueId: 'L1', href: '/league/L1' }), { status: 200 })
        : new Response(JSON.stringify(overview), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<OpenChoppedLeagues />)
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/league/L1'))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ sport: 'NBA', leagueId: 'L1' })
  })
})
