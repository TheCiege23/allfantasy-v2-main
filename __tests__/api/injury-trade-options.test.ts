import { beforeEach, describe, expect, it, vi } from 'vitest'

const { access, load } = vi.hoisted(() => ({ access: vi.fn(), load: vi.fn() }))
vi.mock('@/lib/api/require-league-access', () => ({ requireLeagueApiAccess: access }))
vi.mock('@/lib/decision-os/trade/loadTradeAdvice', () => ({ loadTradeAdvice: load }))

import { POST } from '@/app/api/trades/injury-options/route'

const body = (data: unknown) => new Request('http://test.local/api/trades/injury-options', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})

describe('injury trade options route', () => {
  beforeEach(() => {
    access.mockReset()
    load.mockReset()
  })

  it('checks membership before building a search from league data', async () => {
    access.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) })
    expect((await POST(body({ leagueId: 'league-1', goal: 'win-now' }))).status).toBe(403)
    expect(load).not.toHaveBeenCalled()
  })

  it('passes the verified league, viewer, injury target and playoff goal through', async () => {
    access.mockResolvedValue({ ok: true, leagueId: 'canonical-l', userId: 'manager-1' })
    const options = { goal: 'win-now', alternatives: [], injuries: [] }
    load.mockResolvedValue({ options })
    const response = await POST(body({ leagueId: 'provider-l', player: 'Injured Player', userId: 'other', goal: 'win-now' }))
    expect(await response.json()).toEqual({ options })
    expect(load).toHaveBeenCalledWith(expect.objectContaining({
      leagueId: 'canonical-l', userId: 'manager-1',
      alternatives: { goal: 'win-now', injuryOnly: true, injuredPlayerName: 'Injured Player' },
    }))
  })
})
