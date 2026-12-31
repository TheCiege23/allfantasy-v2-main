/**
 * GET /api/players/status (app/api/players/status/route.ts): the guest "Is he playing?" answer passes
 * the player's own team and position to the injury matcher, and when the matcher cannot tell him from
 * a namesake on the report, says so ("unclear") instead of "no injury report".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ findFirst: vi.fn() }))
const injuries = vi.hoisted(() => ({ resolveInjuryFacts: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsPlayer: { findFirst: db.findFirst } } }))
vi.mock('@/lib/injuries/injuryReadPort', () => injuries)
vi.mock('@/lib/rate-limit', () => ({
  consumeRateLimit: () => ({ success: true }),
  buildRateLimit429: () => ({}),
  getClientIp: () => '127.0.0.1',
}))

const page = vi.hoisted(() => ({ guestPlayerAnswer: vi.fn() }))
vi.mock('@/lib/landing/guestPlayerAnswer', () => page)

import { GET } from '@/app/api/players/status/route'

const josh = { id: 'lb', name: 'Josh Allen', sport: 'NFL', position: 'LB', team: 'JAX' }
const coverage = { sourceAvailable: true, reason: null }
const ask = (id: string) => GET(new Request(`http://localhost/api/players/status?id=${id}`))

beforeEach(() => {
  db.findFirst.mockReset().mockResolvedValue(josh)
  injuries.resolveInjuryFacts.mockReset()
  page.guestPlayerAnswer.mockReset().mockResolvedValue(null)
})

describe('GET /api/players/status', () => {
  it("asks the injury matcher with the player's own team and position, not his name alone", async () => {
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: [], coverage })
    await ask('lb')
    expect(injuries.resolveInjuryFacts).toHaveBeenCalledWith({ sport: 'NFL', players: [{ name: 'Josh Allen', position: 'LB', team: 'JAX' }] })
  })

  it('a namesake the matcher could not split is "unclear", not "no injury report"', async () => {
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: ['Josh Allen'], coverage })
    const body = await (await ask('lb')).json()
    expect(body.status.kind).toBe('unclear')
  })

  it('no match and no collision is still "none"', async () => {
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: [], coverage })
    expect((await (await ask('lb')).json()).status.kind).toBe('none')
  })

  it("sends the player page's answer, asked for in the visitor's language and time zone", async () => {
    db.findFirst.mockResolvedValue({ ...josh, source: 'sleeper', externalId: 'sleeper:13', sleeperId: '13' })
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: [], coverage })
    const answer = { tone: 'none', verdict: 'No hay partido esta semana', lines: [] }
    page.guestPlayerAnswer.mockResolvedValue(answer)
    expect((await (await ask('lb&lang=es&tz=America%2FDenver')).json()).answer).toEqual(answer)
    expect(page.guestPlayerAnswer).toHaveBeenCalledWith(
      { name: 'Josh Allen', sport: 'NFL', team: 'JAX', source: 'sleeper', externalId: 'sleeper:13', sleeperId: '13' },
      { lang: 'es', timeZone: 'America/Denver' },
    )
  })

  it('an unknown language or an overlong time zone is ignored, not refused', async () => {
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: [], coverage })
    expect((await ask(`lb&lang=fr&tz=${'x'.repeat(80)}`)).status).toBe(200)
    expect(page.guestPlayerAnswer.mock.calls[0]![1]).toEqual({ lang: 'en', timeZone: undefined })
  })

  it('the injury report still answers when the page cannot be read', async () => {
    injuries.resolveInjuryFacts.mockResolvedValue({ byPlayer: new Map(), ambiguous: ['Josh Allen'], coverage })
    page.guestPlayerAnswer.mockRejectedValue(new Error('no database'))
    expect(await (await ask('lb')).json()).toMatchObject({ status: { kind: 'unclear' }, answer: null })
  })
})
