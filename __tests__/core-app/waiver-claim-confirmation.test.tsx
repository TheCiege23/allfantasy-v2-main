import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WaiverDecisionCard } from '@/components/waivers/WaiverDecisionCard'
import { WaiverWireClient } from '@/app/waiver-wire/WaiverWireClient'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('posthog-js', () => ({ default: { capture: vi.fn() } }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const review = {
  leagueId: 'L', rosterId: 'R', player: 'Jordan Test', position: 'RB', reason: 'Bench depth', drop: 'Taylor Test',
  held: 15, limit: 15, kind: 'faab', bid: 8, balance: 19, pending: 1, outstanding: 12, status: 'ready',
  message: 'Review before confirming.', claim: { addPlayerId: '77', dropPlayerId: '80', faabBid: 8 },
}
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))
const mount = async () => {
  const view = render(<WaiverDecisionCard leagueId="L" rosterId="R" language="en" />)
  await click('Check waivers')
  await click('Review claim')
  return view
}

describe('waiver confirmation', () => {
  it('only posts the rechecked move after confirmation, with the reviewed roster', async () => {
    const fetch = vi.fn(async (url: string) => url.endsWith('/claims') ? reply({ claim: {} }) : reply({ review }))
    vi.stubGlobal('fetch', fetch)
    await mount()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/exceed your balance/)).toBeTruthy()
    await click('Confirm and submit claim')
    expect(await screen.findByText('Claim submitted for Jordan Test')).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenLastCalledWith('/api/waiver-wire/leagues/L/claims', expect.objectContaining({
      headers: expect.objectContaining({ 'x-af-roster-id': 'R' }), body: JSON.stringify(review.claim),
    }))
  })
  it('clears confirmation after a change or league switch', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply({ review })).mockResolvedValueOnce(reply({ review: { ...review, balance: 15 } }))
    vi.stubGlobal('fetch', fetch)
    const view = await mount()
    await click('Confirm and submit claim')
    expect(await screen.findByText(/review changed/)).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(2)
    view.rerender(<WaiverDecisionCard leagueId="other" language="en" />)
    expect(screen.queryByText(/Jordan Test/)).toBeNull()
    expect(screen.queryByText(/Confirm and submit/)).toBeNull()
  })
  it('requires a separate acceptance for a lineup warning', async () => {
    const fetch = vi.fn().mockImplementation(async () => reply({ review }))
    vi.stubGlobal('fetch', fetch)
    await mount()
    fetch.mockResolvedValueOnce(reply({ review })).mockResolvedValueOnce(reply({ code: 'LINEUP_WARNING', error: 'No starter' }, 409))
    await click('Confirm and submit claim')
    expect((await screen.findByRole('alert')).textContent).toBe('No starter')
    expect(fetch).toHaveBeenCalledTimes(3)
    await click('Accept lineup risk and submit')
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(5))
    expect(JSON.parse(fetch.mock.calls[4][1].body)).toEqual({ ...review.claim, confirmLineupWarning: true })
  })
  it('never submits on a cancellation or a roster mismatch', async () => {
    const fetch = vi.fn(async () => reply({ review }))
    vi.stubGlobal('fetch', fetch)
    const view = await mount()
    await click('Cancel')
    view.rerender(<WaiverDecisionCard leagueId="L" rosterId="wrong" language="en" />)
    await click('Check waivers')
    expect(await screen.findByText(/No verified recommendation/)).toBeTruthy()
    expect(screen.queryByText(/Jordan Test/)).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('requires an explicit zero bid and a second click on the manual wire', async () => {
    const fetch = vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === 'POST') return reply({ claim: { id: 'c', addPlayerId: '77', faabBid: 0, status: 'pending' } })
      if (url.endsWith('/players')) return reply({ players: [{ id: '77', name: 'Jordan Test', position: 'RB' }] })
      if (url.endsWith('/claims')) return reply({ claims: [], scope: 'mine' })
      return reply({ settings: { normalizedWaiverType: 'faab' }, claimRoster: { id: 'R', faabRemaining: 0 } })
    })
    vi.stubGlobal('fetch', fetch)
    render(<WaiverWireClient leagueId="L" preselectPlayerId="77" />)
    await click('Review claim')
    expect(await screen.findByText(/whole-dollar bid/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Bid Amount ($)'), { target: { value: '0' } })
    await click('Review claim')
    expect(fetch).toHaveBeenCalledTimes(3)
    await click('Confirm and submit claim')
    expect(await screen.findByText(/Claim submitted for Jordan Test/)).toBeTruthy()
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toEqual({ addPlayerId: '77', faabBid: 0 })
  })
})
