import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { automationLock: db } }))

import { resetFantraxHoldsForTests } from '@/lib/league-import/fantrax/accessHold'
import { FANTRAX_ACCESS_REQUIRED } from '@/lib/league-import/fantrax/accessMessage'
import { getFantraxLeagueInfo, getFantraxLeagueTeams } from '@/lib/league-import/fantrax/fantraxApi'

const HOUR = 3_600_000
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const DENIED = { error: { message: 'This API requires an API key' } }
const refused = { ok: false, failure: { kind: 'unavailable', message: FANTRAX_ACCESS_REQUIRED } }
let ask: ReturnType<typeof vi.fn>
let rows: Map<string, Date>

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T12:00:00Z') })
  resetFantraxHoldsForTests()
  rows = new Map()
  db.findUnique.mockImplementation(async ({ where }) => (rows.has(where.lockKey) ? { expiresAt: rows.get(where.lockKey) } : null))
  db.upsert.mockImplementation(async ({ where, update }) => { rows.set(where.lockKey, update.expiresAt) })
  ask = vi.fn(async () => reply(DENIED))
  vi.stubGlobal('fetch', ask)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks() })

describe('a refused Fantrax endpoint', () => {
  it('is asked once, and every other league gets the same answer without a request', async () => {
    for (const id of ['a', 'b', 'c']) expect(await getFantraxLeagueInfo(id)).toEqual(refused)
    expect(await getFantraxLeagueTeams('d')).toEqual(refused)
    expect(ask).toHaveBeenCalledOnce()
    expect([...rows.keys()]).toEqual(['fantrax-denied:getLeagueInfo'])
  })

  it('is held on the other servers too', async () => {
    await getFantraxLeagueInfo('a')
    resetFantraxHoldsForTests()
    expect(await getFantraxLeagueInfo('a')).toEqual(refused)
    expect(ask).toHaveBeenCalledOnce()
  })

  it('is tried again after an hour, and works as soon as Fantrax allows it', async () => {
    await getFantraxLeagueInfo('a')
    vi.setSystemTime(Date.now() + HOUR - 1)
    await getFantraxLeagueInfo('a')
    expect(ask).toHaveBeenCalledTimes(1)
    ask.mockImplementation(async () => reply({ leagueName: 'Back' }))
    vi.setSystemTime(Date.now() + 1)
    expect(await getFantraxLeagueInfo('a')).toEqual({ ok: true, data: { leagueName: 'Back' } })
    expect(await getFantraxLeagueInfo('b')).toEqual({ ok: true, data: { leagueName: 'Back' } })
  })
})

describe('what must never cause a hold', () => {
  it('a league that does not exist', async () => {
    ask.mockImplementation(async () => reply({ error: { message: "Invalid 'leagueId' parameter - league ID: x not found" } }))
    await getFantraxLeagueInfo('x')
    await getFantraxLeagueInfo('y')
    expect(ask).toHaveBeenCalledTimes(2)
    expect(rows.size).toBe(0)
  })

  it('a database that cannot be read or written', async () => {
    db.findUnique.mockRejectedValue(new Error('down'))
    db.upsert.mockRejectedValue(new Error('down'))
    ask.mockImplementation(async () => reply({ leagueName: 'Fine' }))
    expect(await getFantraxLeagueInfo('a')).toEqual({ ok: true, data: { leagueName: 'Fine' } })
    ask.mockImplementation(async () => reply(DENIED))
    expect(await getFantraxLeagueInfo('a')).toEqual(refused)
  })
})
