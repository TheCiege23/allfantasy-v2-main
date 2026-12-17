// @vitest-environment node
/** Who may call the Salary Cap adjustment and rookie option routes, and what reaches the services. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  session: vi.fn(), tender: vi.fn(), withdraw: vi.fn(), offer: vi.fn(), answer: vi.fn(), cancel: vi.fn(), notify: vi.fn(), commissioner: vi.fn(), member: vi.fn(), isCap: vi.fn(), add: vi.fn(), undo: vi.fn(), option: vi.fn(), alerts: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ commissionerAccessResponse: h.commissioner }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: h.member }))
vi.mock('@/lib/salary-cap/SalaryCapLeagueConfig', () => ({ isSalaryCapLeague: h.isCap }))
vi.mock('@/lib/salary-cap/CapAdjustmentService', () => ({ addCapAdjustment: h.add, reverseCapAdjustment: h.undo }))
vi.mock('@/lib/salary-cap/RookieOptionService', () => ({ applyRookieOption: h.option }))
vi.mock('@/lib/salary-cap/TenderService', () => ({ placeTender: h.tender, withdrawTender: h.withdraw, offerOnTender: h.offer,
  answerTenderOffer: h.answer, cancelTenderOffer: h.cancel }))
vi.mock('@/lib/salary-cap/capNotifications', () => ({ syncOverCapAlerts: h.alerts, notifyTender: h.notify }))

import { DELETE, POST } from '@/app/api/leagues/[leagueId]/salary-cap/adjustment/route'
import { POST as OPTION } from '@/app/api/leagues/[leagueId]/salary-cap/rookie-option/route'
import { POST as TENDER } from '@/app/api/leagues/[leagueId]/salary-cap/tender/route'

const ctx = { params: Promise.resolve({ leagueId: 'L' }) }
const req = (body: unknown, method = 'POST') => new NextRequest('http://localhost/x', { method, body: JSON.stringify(body) })
const charge = { requestId: 'r', rosterId: 'team', amount: 12, capYear: 2026, reason: 'Missed lineup', by: 'someone-else' }

beforeEach(() => {
  vi.resetAllMocks()
  h.session.mockResolvedValue({ user: { id: 'U' } })
  h.commissioner.mockResolvedValue(null)
  h.member.mockResolvedValue(true)
  h.isCap.mockResolvedValue(true)
  for (const fn of [h.add, h.undo, h.option, h.tender, h.withdraw, h.offer, h.answer, h.cancel]) fn.mockResolvedValue({ ok: true })
  h.alerts.mockResolvedValue(undefined)
})

describe('cap adjustments', () => {
  it('needs a signed-in user', async () => {
    h.session.mockResolvedValue(null)
    expect((await POST(req(charge), ctx)).status).toBe(401)
    expect(h.add).not.toHaveBeenCalled()
  })

  it('refuses a member who does not run the league, for adding and undoing', async () => {
    h.commissioner.mockImplementation(async () => NextResponse.json({ error: 'Commissioner only' }, { status: 403 }))
    expect((await POST(req(charge), ctx)).status).toBe(403)
    expect((await DELETE(req({ adjustmentId: 'a' }, 'DELETE'), ctx)).status).toBe(403)
    expect(h.add).not.toHaveBeenCalled()
    expect(h.undo).not.toHaveBeenCalled()
  })

  it('records the signed-in commissioner, never a name from the request', async () => {
    expect((await POST(req(charge), ctx)).status).toBe(200)
    const { by: _ignored, ...sent } = charge
    expect(h.add).toHaveBeenCalledWith('L', sent, 'U')
  })

  it('passes a refusal through, and a failed alert does not undo a saved change', async () => {
    h.add.mockResolvedValueOnce({ ok: false, status: 409, error: 'That change was already saved. Reload the page.' })
    const refused = await POST(req(charge), ctx)
    expect([refused.status, (await refused.json()).error]).toEqual([409, 'That change was already saved. Reload the page.'])
    expect(h.alerts).not.toHaveBeenCalled()

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.alerts.mockRejectedValue(new Error('push is down'))
    expect((await POST(req(charge), ctx)).status).toBe(200)
  })

  it('is not there for other leagues, and an empty body is refused', async () => {
    expect((await POST(new NextRequest('http://localhost/x', { method: 'POST' }), ctx)).status).toBe(400)
    h.isCap.mockResolvedValue(false)
    expect((await POST(req(charge), ctx)).status).toBe(404)
    expect(h.add).not.toHaveBeenCalled()
  })
})

describe('rookie option', () => {
  it('refuses a signed-out user, an outsider, another league type and a missing contract', async () => {
    h.session.mockResolvedValueOnce(null)
    expect((await OPTION(req({ contractId: 'c' }), ctx)).status).toBe(401)
    h.member.mockResolvedValueOnce(false)
    expect((await OPTION(req({ contractId: 'c' }), ctx)).status).toBe(403)
    h.isCap.mockResolvedValueOnce(false)
    expect((await OPTION(req({ contractId: 'c' }), ctx)).status).toBe(404)
    expect((await OPTION(req({}), ctx)).status).toBe(400)
    expect(h.option).not.toHaveBeenCalled()
  })

  it('hands the service the signed-in user, who checks they own the contract', async () => {
    expect((await OPTION(req({ contractId: 'c' }), ctx)).status).toBe(200)
    expect(h.option).toHaveBeenCalledWith('L', 'c', 'U')
  })
})

describe('tenders', () => {
  it('refuses a signed-out user, an outsider, another league type and an unknown action', async () => {
    const act = { action: 'match', tenderId: 't' }
    h.session.mockResolvedValueOnce(null)
    expect((await TENDER(req(act), ctx)).status).toBe(401)
    h.member.mockResolvedValueOnce(false)
    expect((await TENDER(req(act), ctx)).status).toBe(403)
    h.isCap.mockResolvedValueOnce(false)
    expect((await TENDER(req(act), ctx)).status).toBe(404)
    for (const action of ['steal', 'constructor', undefined]) expect((await TENDER(req({ action }), ctx)).status).toBe(400)
    expect(h.answer).not.toHaveBeenCalled()
  })

  it('sends each action to its service as the signed-in user', async () => {
    await TENDER(req({ action: 'tender', contractId: 'c' }), ctx)
    expect(h.tender).toHaveBeenCalledWith('L', 'c', 'U')
    await TENDER(req({ action: 'withdraw', tenderId: 't' }), ctx)
    expect(h.withdraw).toHaveBeenCalledWith('L', 't', 'U')
    await TENDER(req({ action: 'offer', tenderId: 't', rosterId: 'r', salary: 9, years: 2, by: 'x' }), ctx)
    expect(h.offer).toHaveBeenCalledWith('L', { tenderId: 't', rosterId: 'r', salary: 9, years: 2 }, 'U')
    await TENDER(req({ action: 'match', tenderId: 't' }), ctx)
    await TENDER(req({ action: 'decline', tenderId: 't' }), ctx)
    expect(h.answer.mock.calls).toEqual([['L', 't', true, 'U'], ['L', 't', false, 'U']])
    await TENDER(req({ action: 'cancel', tenderId: 't' }), ctx)
    expect(h.cancel).toHaveBeenCalledWith('L', 't', 'U')
  })

  it('reports what happened, and a failed alert does not undo it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.answer.mockResolvedValueOnce({ ok: true, notice: { kind: 'moved' } })
    h.notify.mockRejectedValueOnce(new Error('push is down'))
    const moved = await TENDER(req({ action: 'decline', tenderId: 't' }), ctx)
    expect([moved.status, await moved.json()]).toEqual([200, { ok: true, outcome: 'moved' }])
    h.offer.mockResolvedValueOnce({ ok: false, status: 409, error: 'Another offer is already being decided' })
    const refused = await TENDER(req({ action: 'offer' }), ctx)
    expect([refused.status, (await refused.json()).error]).toEqual([409, 'Another offer is already being decided'])
  })
})
