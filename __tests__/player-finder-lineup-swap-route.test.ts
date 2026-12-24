import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* POST /api/core/players/lineup-swap prepares a confirm card for the signed-in user, and nothing else. */

const h = vi.hoisted(() => ({ session: vi.fn(), propose: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/chimmy/actions/lineupAction', () => ({ proposeLineupSwap: h.propose }))

import { POST } from '@/app/api/core/players/lineup-swap/route'

const BODY = { leagueId: 'L1', rosterId: 'r1', startId: 'kraft', benchId: 'kincaid' }
const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/core/players/lineup-swap', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }))
let n = 0

beforeEach(() => {
  vi.clearAllMocks()
  // A user of its own for each test: the limiter counts per user, in memory.
  h.session.mockResolvedValue({ user: { id: `u${++n}` } })
  h.propose.mockResolvedValue({ ok: true, card: { token: 't' }, cautions: [] })
})

describe('POST /api/core/players/lineup-swap', () => {
  it('turns a signed-out caller away before anything is read', async () => {
    h.session.mockResolvedValue(null)
    expect((await post(BODY)).status).toBe(401)
    expect(h.propose).not.toHaveBeenCalled()
  })

  it('asks as the signed-in user, whatever user the body names', async () => {
    const res = await post({ ...BODY, userId: 'someone-else' })
    expect(await res.json()).toEqual({ ok: true, card: { token: 't' }, cautions: [] })
    expect(h.propose).toHaveBeenCalledWith({ ...BODY, userId: `u${n}` })
  })

  it('refuses a body with a missing or malformed id, or one player named twice', async () => {
    for (const bad of ['not json', {}, { ...BODY, rosterId: undefined }, { ...BODY, startId: { $ne: 1 } }, { ...BODY, benchId: 'kraft' }, { ...BODY, leagueId: 'a b' }]) {
      expect((await post(bad)).status).toBe(400)
    }
    expect(h.propose).not.toHaveBeenCalled()
  })

  it('a refusal is an answer, not an error; a crash is reported as "could not check"', async () => {
    h.propose.mockResolvedValueOnce({ ok: false, code: 'started', players: ['Dalton Kincaid'] })
    const refused = await post(BODY)
    expect(refused.status).toBe(200)
    expect(await refused.json()).toEqual({ ok: false, code: 'started', players: ['Dalton Kincaid'] })

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.propose.mockRejectedValueOnce(new Error('db down'))
    expect(await (await post(BODY)).json()).toEqual({ ok: false, code: 'unavailable' })
    quiet.mockRestore()
  })

  it('stops a stuck button after 20 tries in a minute', async () => {
    for (let i = 0; i < 20; i++) expect((await post(BODY)).status).toBe(200)
    const res = await post(BODY)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
  })
})
