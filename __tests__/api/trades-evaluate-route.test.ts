/**
 * POST /api/trades/evaluate — session, validation, and how a refusal maps to an HTTP status.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getServerSession, evaluateStoredTrade, assertLeagueMember, readSettlementTradeContext } = vi.hoisted(() => ({
  getServerSession: vi.fn(), evaluateStoredTrade: vi.fn(), assertLeagueMember: vi.fn(), readSettlementTradeContext: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/decision-os/trade/evaluateStoredTrade', () => ({ evaluateStoredTrade }))
vi.mock('@/lib/league/league-access', () => ({ assertLeagueMember }))
vi.mock('@/lib/decision-os/trade/settlementTradeContext', () => ({ readSettlementTradeContext }))

import { POST } from '@/app/api/trades/evaluate/route'

const req = (body: unknown) =>
  ({ json: async () => body }) as unknown as Parameters<typeof POST>[0]

let n = 0
beforeEach(() => {
  getServerSession.mockReset()
  // A fresh user per test, so the in-memory rate limit never carries between tests.
  getServerSession.mockResolvedValue({ user: { id: `u-${++n}` } })
  evaluateStoredTrade.mockReset()
  assertLeagueMember.mockReset()
  readSettlementTradeContext.mockReset()
})

const BODY = { leagueId: 'L1', trade: { kind: 'af', tradeId: 'T1' } }

describe('POST /api/trades/evaluate', () => {
  it('401 without a session, and nothing is evaluated', async () => {
    getServerSession.mockResolvedValue(null)
    expect((await POST(req(BODY))).status).toBe(401)
    expect(evaluateStoredTrade).not.toHaveBeenCalled()
  })

  it.each([
    [{}],
    [{ leagueId: 'L1' }],
    [{ leagueId: 'L1', trade: { kind: 'provider', provider: 'unknown', providerTradeId: 'x' } }],
    [{ leagueId: 'L1', trade: { kind: 'af' } }],
  ])('400 on an invalid body %j', async (body) => {
    expect((await POST(req(body))).status).toBe(400)
    expect(evaluateStoredTrade).not.toHaveBeenCalled()
  })

  it('passes the SESSION user — never one from the body — and returns the receipt', async () => {
    evaluateStoredTrade.mockResolvedValue({ ok: true, receipt: { grade: { graded: true } }, trade: { id: 'T1' }, perspectiveTeamId: 'r1', viewerInTrade: true })
    const res = await POST(req({ ...BODY, userId: 'someone-else' }))
    expect(res.status).toBe(200)
    expect(evaluateStoredTrade).toHaveBeenCalledWith(expect.objectContaining({ leagueId: 'L1', ref: { kind: 'af', tradeId: 'T1' }, userId: `u-${n}` }))
    expect(await res.json()).toMatchObject({ ok: true, perspectiveTeamId: 'r1' })
  })

  it.each([
    ['yahoo', '461.l.1.tr.2'],
    ['espn', '19'],
  ])('uses the signed-in viewer for a %s pending offer reference', async (provider, providerTradeId) => {
    evaluateStoredTrade.mockResolvedValue({ ok: true, receipt: {}, trade: {}, perspectiveTeamId: '1', viewerInTrade: true })
    const ref = { kind: 'provider', provider, providerTradeId }
    expect((await POST(req({ leagueId: 'L1', trade: ref }))).status).toBe(200)
    expect(evaluateStoredTrade).toHaveBeenCalledWith(expect.objectContaining({ ref, userId: `u-${n}` }))
  })

  it('reads the immutable settlement without re-evaluating assets', async () => {
    assertLeagueMember.mockResolvedValue({ ok: true })
    readSettlementTradeContext.mockResolvedValue({ executedAt: '2026-12-01T00:00:00.000Z' })
    const res = await POST(req({ ...BODY, mode: 'settlement' }))
    expect(await res.json()).toMatchObject({ ok: true, settlement: { executedAt: '2026-12-01T00:00:00.000Z' } })
    expect(readSettlementTradeContext).toHaveBeenCalledWith('L1', BODY.trade)
    expect(evaluateStoredTrade).not.toHaveBeenCalled()
  })

  it('requires league membership before reading settlement', async () => {
    assertLeagueMember.mockResolvedValue({ ok: false })
    expect((await POST(req({ ...BODY, mode: 'settlement' }))).status).toBe(403)
    expect(readSettlementTradeContext).not.toHaveBeenCalled()
  })

  it.each([
    ['not_member', 403],
    ['not_party', 403],
    ['not_found', 404],
    ['unresolved_player', 200], // "can't evaluate yet" is an answer, not an error
    ['asset_moved', 200],
  ])('refusal %s → %i', async (code, status) => {
    evaluateStoredTrade.mockResolvedValue({ ok: false, refusal: { code, reason: 'r', missingAssets: [] } })
    const res = await POST(req(BODY))
    expect(res.status).toBe(status)
    expect(await res.json()).toMatchObject({ ok: false, refusal: { code } })
  })
})
