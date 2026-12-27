// @vitest-environment node
/** The commissioner's "Reveal the new tribes now" is refused, with the reason, while a vote is running. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ reveal: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'host' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/survivor/survivorHostGuard', () => ({ survivorHostGuard: vi.fn(async () => null) }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueCommissioner: vi.fn(async () => ({ ok: true })), assertLeagueMember: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/survivor/tribeEngine', () => ({ assignPlayersToTribes: vi.fn(), executeMerge: vi.fn(), executeTribeSwap: vi.fn(), rebalanceTribes: vi.fn() }))
vi.mock('@/lib/survivor/tribeSwapService', () => ({ revealDueTribeSwap: m.reveal, castMergeNameVote: vi.fn(), getTribeShuffleView: vi.fn(), nameMergedTribe: vi.fn() }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/survivor/tribes/route'

const reveal = async () => {
  const res = await POST(new NextRequest('http://localhost/api/survivor/tribes', { method: 'POST', body: JSON.stringify({ leagueId: 'L', action: 'reveal_swap' }) }))
  return { status: res.status, body: await res.json() }
}

describe('reveal_swap', () => {
  beforeEach(() => m.reveal.mockReset())

  it('says the vote comes first', async () => {
    m.reveal.mockResolvedValue({ revealed: false, waitsForVote: true })
    expect(await reveal()).toEqual({ status: 409, body: { error: "Finish this week's Tribal Council before revealing the new tribes." } })
    expect(m.reveal).toHaveBeenCalledWith('L', { force: true, actorUserId: 'host' })
  })

  it('still says when nothing is sealed, and still reveals', async () => {
    m.reveal.mockResolvedValue({ revealed: false })
    expect(await reveal()).toEqual({ status: 409, body: { error: 'There is no sealed tribe swap to reveal.' } })
    m.reveal.mockResolvedValue({ revealed: true, swapId: 'swap-1' })
    expect(await reveal()).toEqual({ status: 200, body: { ok: true } })
  })
})
