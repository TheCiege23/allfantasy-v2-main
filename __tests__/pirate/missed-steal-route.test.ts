// @vitest-environment node
/** The commissioner route is the only way in: it must refuse everyone else and hand the reason through. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { session, gate, restore } = vi.hoisted(() => ({ session: vi.fn(), gate: vi.fn(), restore: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', () => ({ getServerSession: session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueCommissioner: gate }))
vi.mock('@/lib/pirate/service', () => ({
  commissionerRestorePirateClaim: restore, commissionerRetryPirateClaim: vi.fn(), commissionerReversePirateClaim: vi.fn(),
  commissionerRulePirateLineup: vi.fn(), commissionerSelectPirateClaim: vi.fn(), commissionerVoidPirateClaim: vi.fn(),
}))

import { POST } from '@/app/api/leagues/[leagueId]/pirate/claims/[claimId]/commissioner/route'

const send = (body: unknown) => POST(
  new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }) as never,
  { params: Promise.resolve({ leagueId: 'league', claimId: 'claim' }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  session.mockResolvedValue({ user: { id: 'commish' } })
  gate.mockResolvedValue({ ok: true, league: { leagueType: 'pirate', leagueVariant: 'pirate' } })
  restore.mockResolvedValue({ id: 'claim', status: 'awaiting_selection' })
})

describe('reopening a missed steal over the API', () => {
  it('acts as the signed-in commissioner, whatever the request claims', async () => {
    const res = await send({ action: 'restore', reason: 'Ann was on a flight', actorUserId: 'someone-else', leagueId: 'other' })
    expect(res.status).toBe(200)
    expect(gate).toHaveBeenCalledWith('league', 'commish', 'rosters')
    expect(restore).toHaveBeenCalledWith({ leagueId: 'league', claimId: 'claim', actorUserId: 'commish', reason: 'Ann was on a flight' })
    expect(await res.json()).toMatchObject({ message: 'Steal reopened. We’re letting both managers know.' })
  })

  it('refuses a signed-out visitor, a manager, and another kind of league', async () => {
    session.mockResolvedValueOnce(null)
    expect((await send({ action: 'restore', reason: 'Ann was on a flight' })).status).toBe(401)
    gate.mockResolvedValueOnce({ ok: false, status: 403 })
    expect((await send({ action: 'restore', reason: 'Ann was on a flight' })).status).toBe(403)
    gate.mockResolvedValueOnce({ ok: true, league: { leagueType: 'keeper', leagueVariant: null } })
    expect((await send({ action: 'restore', reason: 'Ann was on a flight' })).status).toBe(400)
    expect(restore).not.toHaveBeenCalled()
  })

  it('needs a reason, and passes a refusal back in plain words', async () => {
    expect((await send({ action: 'restore' })).status).toBe(400)
    expect(restore).not.toHaveBeenCalled()
    restore.mockRejectedValueOnce(new Error('Steals ended with the regular season.'))
    const res = await send({ action: 'restore', reason: 'Ann was on a flight' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Steals ended with the regular season.' })
  })
})
