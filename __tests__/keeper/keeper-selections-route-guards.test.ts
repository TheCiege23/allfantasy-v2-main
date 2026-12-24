/**
 * /api/keeper/selections: the two writes that skipped a check.
 *
 *  - DELETE removed a keeper at any time. Saving a set stops at the keeper deadline; removing one did not, so
 *    the deadline only half applied (and it kept working after the lock that builds the draft board).
 *  - PATCH (the commissioner's confirm / reject / re-cost) checked rights on the league the request named and
 *    then updated by record id alone, so a commissioner of one league could change a keeper in another.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  session: vi.fn(),
  member: vi.fn(),
  canCommish: vi.fn(),
  requireCommish: vi.fn(),
  recordFindFirst: vi.fn(),
  recordDelete: vi.fn(),
  recordUpdate: vi.fn(),
  windowFindFirst: vi.fn(),
  rosterFindFirst: vi.fn(),
  auditCreate: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: m.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember: m.member }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: m.canCommish }))
vi.mock('@/lib/league/permissions', () => ({ requireCommissionerRole: m.requireCommish }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    keeperRecord: { findFirst: m.recordFindFirst, delete: m.recordDelete, update: m.recordUpdate, findMany: vi.fn() },
    keeperSelectionSession: { findFirst: m.windowFindFirst },
    redraftRoster: { findFirst: m.rosterFindFirst },
    keeperAuditLog: { create: m.auditCreate },
  },
}))

import { DELETE, PATCH } from '@/app/api/keeper/selections/route'
import { keeperSelectionsClosed } from '@/lib/keeper/selectionEngine'

const HOUR = 60 * 60 * 1000
const record = (over: Record<string, unknown> = {}) => ({
  id: 'K1', leagueId: 'L1', seasonId: 'S2', rosterId: 'R1', playerId: 'p1', playerName: 'Keeper One', status: 'pending', ...over,
})
const call = (handler: typeof DELETE, method: string, body: unknown) =>
  handler(new Request('http://localhost/api/keeper/selections', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as never)

beforeEach(() => {
  vi.clearAllMocks()
  m.session.mockResolvedValue({ user: { id: 'manager' } })
  m.member.mockResolvedValue({ ok: true })
  m.canCommish.mockResolvedValue(false)
  m.requireCommish.mockResolvedValue(undefined)
  m.recordFindFirst.mockResolvedValue(record())
  m.recordDelete.mockResolvedValue({})
  m.recordUpdate.mockImplementation(async ({ where }: { where: { id: string } }) => record({ id: where.id, status: 'confirmed' }))
  m.rosterFindFirst.mockResolvedValue({ id: 'R1', ownerId: 'manager' })
  m.windowFindFirst.mockResolvedValue({ status: 'open', deadline: new Date(Date.now() + 24 * HOUR) })
  m.auditCreate.mockResolvedValue({})
})

describe('keeperSelectionsClosed', () => {
  const now = Date.parse('2027-08-01T12:00:00.000Z')
  it('open until the deadline, closed from it', () => {
    expect(keeperSelectionsClosed({ status: 'open', deadline: new Date(now + 1) }, now)).toBe(false)
    expect(keeperSelectionsClosed({ status: 'open', deadline: new Date(now) }, now)).toBe(true)
    expect(keeperSelectionsClosed({ status: 'open', deadline: new Date(now - HOUR) }, now)).toBe(true)
  })
  it('closed once locked, whatever the deadline says', () => {
    expect(keeperSelectionsClosed({ status: 'locked', deadline: new Date(now + HOUR) }, now)).toBe(true)
  })
  it('a season with no window is not closed', () => {
    expect(keeperSelectionsClosed(null, now)).toBe(false)
    expect(keeperSelectionsClosed(undefined, now)).toBe(false)
  })
})

describe('DELETE: removing a keeper obeys the keeper deadline', () => {
  it('[control] a manager removes their own keeper while the window is open', async () => {
    const res = await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })
    expect(res.status).toBe(200)
    expect(m.windowFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { leagueId: 'L1', seasonId: 'S2' } }))
    expect(m.recordDelete).toHaveBeenCalledWith({ where: { id: 'K1' } })
  })

  it('after the deadline a manager cannot, even before the hourly lock has run', async () => {
    m.windowFindFirst.mockResolvedValue({ status: 'open', deadline: new Date(Date.now() - 60_000) })
    const res = await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Keeper selections are closed' })
    expect(m.recordDelete).not.toHaveBeenCalled()
  })

  it('after the lock a manager cannot', async () => {
    m.windowFindFirst.mockResolvedValue({ status: 'locked', deadline: new Date(Date.now() + 24 * HOUR) })
    expect((await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })).status).toBe(409)
    expect(m.recordDelete).not.toHaveBeenCalled()
  })

  it('a locked keeper stays, even if the window row is gone', async () => {
    m.recordFindFirst.mockResolvedValue(record({ status: 'locked' }))
    m.windowFindFirst.mockResolvedValue(null)
    expect((await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })).status).toBe(409)
    expect(m.recordDelete).not.toHaveBeenCalled()
  })

  it('the commissioner can still remove one after the deadline', async () => {
    m.session.mockResolvedValue({ user: { id: 'commish' } })
    m.canCommish.mockResolvedValue(true)
    m.windowFindFirst.mockResolvedValue({ status: 'locked', deadline: new Date(Date.now() - 24 * HOUR) })
    const res = await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })
    expect(res.status).toBe(200)
    expect(m.canCommish).toHaveBeenCalledWith('L1', 'commish', 'rosters')
    expect(m.recordDelete).toHaveBeenCalledWith({ where: { id: 'K1' } })
  })

  it('another manager still cannot touch it', async () => {
    m.session.mockResolvedValue({ user: { id: 'someone-else' } })
    expect((await call(DELETE, 'DELETE', { keeperRecordId: 'K1', rosterId: 'R1' })).status).toBe(403)
    expect(m.recordDelete).not.toHaveBeenCalled()
  })

  it.each([{}, { keeperRecordId: 'K1' }, { rosterId: 'R1' }, { keeperRecordId: '  ', rosterId: 'R1' }, { keeperRecordId: 7, rosterId: 'R1' }])(
    'a body without both ids is refused before any record is read: %j',
    async (body) => {
      const res = await call(DELETE, 'DELETE', body)
      expect(res.status).toBe(400)
      expect(m.recordFindFirst).not.toHaveBeenCalled()
      expect(m.recordDelete).not.toHaveBeenCalled()
    },
  )
})

describe('PATCH: the commissioner override stays inside the league', () => {
  beforeEach(() => {
    m.session.mockResolvedValue({ user: { id: 'commish' } })
    m.recordFindFirst.mockImplementation(async ({ where }: { where: { id: string; leagueId: string } }) =>
      where.id === 'K1' && where.leagueId === 'L1' ? { id: 'K1' } : null)
  })

  it('a record in another league is not found, and nothing is written', async () => {
    // Commissioner of L-mine names their own league and a record that lives in L1.
    const res = await call(PATCH, 'PATCH', { leagueId: 'L-mine', keeperRecordId: 'K1', action: 'reject' })
    expect(m.requireCommish).toHaveBeenCalledWith('L-mine', 'commish', 'rosters')
    expect(res.status).toBe(404)
    expect(m.recordUpdate).not.toHaveBeenCalled()
    expect(m.auditCreate).not.toHaveBeenCalled()
  })

  it('[control] a record in the commissioner’s own league is updated and logged', async () => {
    const res = await call(PATCH, 'PATCH', { leagueId: 'L1', keeperRecordId: 'K1', action: 'reject', newCostRound: 4 })
    expect(res.status).toBe(200)
    expect(m.recordFindFirst).toHaveBeenCalledWith({ where: { id: 'K1', leagueId: 'L1' }, select: { id: true } })
    expect(m.recordUpdate).toHaveBeenCalledWith({ where: { id: 'K1' }, data: { status: 'rejected', costRound: 4 } })
    expect(m.auditCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ leagueId: 'L1', action: 'commissioner_override', performedBy: 'commish' }) })
  })

  it('confirming without a new cost leaves the cost alone', async () => {
    await call(PATCH, 'PATCH', { leagueId: 'L1', keeperRecordId: 'K1', action: 'confirm' })
    expect(m.recordUpdate).toHaveBeenCalledWith({ where: { id: 'K1' }, data: { status: 'confirmed' } })
  })

  it.each([0, -1, 51, 2.5, '3', Number.NaN])('a cost of %j is not a draft round', async (newCostRound) => {
    const res = await call(PATCH, 'PATCH', { leagueId: 'L1', keeperRecordId: 'K1', action: 'confirm', newCostRound })
    // NaN does not survive JSON (it becomes null = "no new cost"), so that one is simply a confirm.
    if (typeof newCostRound === 'number' && Number.isNaN(newCostRound)) {
      expect(res.status).toBe(200)
      return
    }
    expect(res.status).toBe(400)
    expect(m.recordUpdate).not.toHaveBeenCalled()
  })

  it('a caller who is not a commissioner gets the role check’s own response', async () => {
    m.requireCommish.mockRejectedValue(new Response(JSON.stringify({ error: 'Only the commissioner can change league settings.' }), { status: 403 }))
    const res = await call(PATCH, 'PATCH', { leagueId: 'L1', keeperRecordId: 'K1', action: 'reject' })
    expect(res.status).toBe(403)
    expect(m.recordFindFirst).not.toHaveBeenCalled()
  })
})
