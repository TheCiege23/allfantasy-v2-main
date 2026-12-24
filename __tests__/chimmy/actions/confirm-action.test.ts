import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The ONE place a Chimmy action changes anything. What must hold:
 *   - nothing runs without a valid, unexpired token minted for THIS user;
 *   - an action runs at most once, however many times the card is tapped;
 *   - every executed action is written to the league audit log.
 */

const h = vi.hoisted(() => {
  const rows = new Map<string, { cacheKey: string; data: unknown; expiresAt: Date }>()
  return {
    rows,
    create: vi.fn(async ({ data }: { data: { cacheKey: string; data: unknown; expiresAt: Date } }) => {
      if (rows.has(data.cacheKey)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      rows.set(data.cacheKey, { ...data })
      return data
    }),
    findUnique: vi.fn(async ({ where }: { where: { cacheKey: string } }) => rows.get(where.cacheKey) ?? null),
    update: vi.fn(async ({ where, data }: { where: { cacheKey: string }; data: { data: unknown } }) => {
      const cur = rows.get(where.cacheKey)
      if (cur) cur.data = data.data
      return cur
    }),
    lineup: vi.fn(),
    trade: vi.fn(),
    automation: vi.fn(),
    queue: vi.fn(),
    audit: vi.fn(async () => ({ id: 'audit-1' })),
  }
})

vi.mock('@/lib/prisma', () => ({
  prisma: { sportsDataCache: { create: h.create, findUnique: h.findUnique, update: h.update } },
}))
vi.mock('@/server/services/auditService', () => ({ logAction: h.audit }))
vi.mock('@/lib/chimmy/actions/lineupAction', () => ({ executeLineupAction: h.lineup }))
vi.mock('@/lib/chimmy/actions/tradeAction', () => ({ executeTradeAction: h.trade }))
vi.mock('@/lib/chimmy/actions/automationAction', () => ({ executeAutomationAction: h.automation }))
vi.mock('@/lib/chimmy/actions/queueAction', () => ({ executeQueueAction: h.queue }))

import { confirmChimmyAction } from '@/lib/chimmy/actions/confirmAction'
import { signChimmyActionToken } from '@/lib/chimmy/actions/actionToken'

const NOW = new Date('2026-09-25T15:00:00Z')
const prevSecret = process.env.NEXTAUTH_SECRET

const lineupToken = (userId = 'u1') =>
  signChimmyActionToken({
    userId,
    leagueId: 'L1',
    now: NOW,
    spec: { kind: 'lineup', rosterId: 'r1', week: 4, season: 2026, moves: [{ playerId: 'p1', to: 'starters' }], baseFingerprint: 'fp' },
  })!.token

const tradeToken = () =>
  signChimmyActionToken({
    userId: 'u1',
    leagueId: 'L1',
    now: NOW,
    spec: { kind: 'trade', proposerRosterId: 'r1', receiverRosterId: 'r2', week: 4, season: 2026, assets: [{ playerId: 'p1', fromRosterId: 'r1', toRosterId: 'r2' }] },
  })!.token

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = 'test-secret'
  h.rows.clear()
  vi.clearAllMocks()
  h.lineup.mockResolvedValue({ ok: true, message: 'Done — started A for week 4.', before: ['x'], after: ['p1'], rosterId: 'r1' })
  h.trade.mockResolvedValue({ ok: true, message: 'Offer sent.', tradeId: 'T1' })
})
afterEach(() => {
  if (prevSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = prevSecret
})

describe('confirmChimmyAction', () => {
  it("passes on which rule refused a lineup, on the first tap and on a repeat of it", async () => {
    h.lineup.mockResolvedValue({ ok: false, message: "Nothing was changed: A's game has already started", code: 'started', players: ['A'] })
    const token = lineupToken()
    const first = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(first).toMatchObject({ ok: false, status: 'refused', code: 'started', players: ['A'] })
    expect(await confirmChimmyAction({ token, userId: 'u1', now: NOW })).toMatchObject({ ok: false, status: 'refused', code: 'started', players: ['A'] })
    expect(h.lineup).toHaveBeenCalledTimes(1)
    expect(h.audit).not.toHaveBeenCalled()
  })

  it('runs an automation card once through its executor', async () => {
    h.automation.mockResolvedValue({ ok: true, message: 'Saved — 3 automation settings changed.' })
    const token = signChimmyActionToken({
      userId: 'u1',
      leagueId: 'L1',
      now: NOW,
      spec: { kind: 'automation', change: { type: 'preset', preset: 'recommended' }, expectedKeys: ['fill_empty_starters'] },
    })!.token
    expect(await confirmChimmyAction({ token, userId: 'u1', now: NOW })).toMatchObject({ ok: true, status: 'executed', kind: 'automation' })
    expect(await confirmChimmyAction({ token, userId: 'u1', now: NOW })).toMatchObject({ ok: true, status: 'already_executed' })
    expect(h.automation).toHaveBeenCalledTimes(1)
    expect(h.lineup).not.toHaveBeenCalled()
    expect(h.trade).not.toHaveBeenCalled()
  })

  it('runs a valid lineup card once and logs it to the league audit trail', async () => {
    const r = await confirmChimmyAction({ token: lineupToken(), userId: 'u1', now: NOW })
    expect(r).toMatchObject({ ok: true, status: 'executed', kind: 'lineup' })
    expect(h.lineup).toHaveBeenCalledTimes(1)
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ leagueId: 'L1', userId: 'u1', actionType: 'chimmy_lineup_set', entityId: 'r1' }),
    )
    const claim = [...h.rows.values()][0]!
    expect(claim.cacheKey).toMatch(/^chimmy-action:/)
    expect(claim.data).toMatchObject({ status: 'executed', userId: 'u1', leagueId: 'L1' })
  })

  it('never runs the same card twice — the second tap gets the recorded outcome', async () => {
    const token = tradeToken()
    const first = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    const second = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(first).toMatchObject({ ok: true, status: 'executed', tradeId: 'T1' })
    expect(second).toMatchObject({ ok: true, status: 'already_executed', tradeId: 'T1' })
    expect(h.trade).toHaveBeenCalledTimes(1)
    expect(h.audit).toHaveBeenCalledTimes(1)
  })

  it('two taps racing each other execute once', async () => {
    const token = lineupToken()
    let release: () => void = () => {}
    h.lineup.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, message: 'Done.', before: [], after: [], rosterId: 'r1' })
        }),
    )
    const a = confirmChimmyAction({ token, userId: 'u1', now: NOW })
    const b = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    release()
    expect(await a).toMatchObject({ status: 'executed' })
    expect(b).toMatchObject({ ok: false, status: 'refused', retryable: true })
    expect(h.lineup).toHaveBeenCalledTimes(1)
  })

  it("refuses a card minted for someone else and runs nothing", async () => {
    const r = await confirmChimmyAction({ token: lineupToken('someone-else'), userId: 'u1', now: NOW })
    expect(r).toMatchObject({ ok: false, status: 'invalid' })
    expect(h.lineup).not.toHaveBeenCalled()
    expect(h.create).not.toHaveBeenCalled()
  })

  it('refuses when nobody is signed in', async () => {
    expect(await confirmChimmyAction({ token: lineupToken(), userId: null, now: NOW })).toMatchObject({ ok: false, status: 'invalid' })
    expect(h.lineup).not.toHaveBeenCalled()
  })

  it('refuses an expired card and runs nothing', async () => {
    const later = new Date(NOW.getTime() + 11 * 60 * 1000)
    expect(await confirmChimmyAction({ token: lineupToken(), userId: 'u1', now: later })).toMatchObject({ ok: false, status: 'expired' })
    expect(h.lineup).not.toHaveBeenCalled()
  })

  it('refuses a tampered card and runs nothing', async () => {
    const [encoded] = lineupToken().split('.')
    expect(await confirmChimmyAction({ token: `${encoded}.forged`, userId: 'u1', now: NOW })).toMatchObject({ ok: false, status: 'invalid' })
    expect(h.lineup).not.toHaveBeenCalled()
  })

  it('records a refusal, logs nothing, and burns the card', async () => {
    h.lineup.mockResolvedValue({ ok: false, message: "Nothing was changed: Bijan's game has already started." })
    const token = lineupToken()
    const r = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(r).toMatchObject({ ok: false, status: 'refused', message: expect.stringMatching(/already started/) })
    expect(h.audit).not.toHaveBeenCalled()
    const again = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(again).toMatchObject({ ok: false, status: 'refused', message: expect.stringMatching(/already started/) })
    expect(h.lineup).toHaveBeenCalledTimes(1)
  })

  it('refuses without running anything when the claim cannot be recorded', async () => {
    h.create.mockRejectedValueOnce(new Error('db down'))
    const r = await confirmChimmyAction({ token: lineupToken(), userId: 'u1', now: NOW })
    expect(r).toMatchObject({ ok: false, status: 'refused' })
    expect(h.lineup).not.toHaveBeenCalled()
  })
})

/*
 * A draft-queue card (2026-11-16). ⚠ The trade branch is the FALLTHROUGH for any kind without its own,
 * so this pins that a queue card reaches the queue executor — and never the trade one.
 */
describe('a queue card', () => {
  const queueToken = () =>
    signChimmyActionToken({
      userId: 'u1',
      leagueId: 'L1',
      now: NOW,
      spec: { kind: 'queue', sessionId: 's1', add: [{ playerName: 'Jaylen Waddle', position: 'WR', team: 'MIA', playerId: 'p' }], addAt: 'top', removeKeys: [], baseFingerprint: '2:abc' },
    })!.token

  it('runs once through the queue executor, never the trade one, and writes no league audit row', async () => {
    h.queue.mockResolvedValue({ ok: true, message: 'Queue saved — Jaylen Waddle at the top.' })
    const token = queueToken()
    const first = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(first).toEqual({ ok: true, status: 'executed', kind: 'queue', message: 'Queue saved — Jaylen Waddle at the top.' })
    const again = await confirmChimmyAction({ token, userId: 'u1', now: NOW })
    expect(again.status).toBe('already_executed')
    expect(h.queue).toHaveBeenCalledTimes(1)
    expect(h.trade).not.toHaveBeenCalled()
    expect(h.audit).not.toHaveBeenCalled()
  })

  it("a refused queue card is final, with the executor's reason", async () => {
    h.queue.mockResolvedValue({ ok: false, message: 'Your queue changed since this card was made, so nothing was saved. Ask Chimmy again for a fresh card.' })
    const r = await confirmChimmyAction({ token: queueToken(), userId: 'u1', now: NOW })
    expect(r).toMatchObject({ ok: false, status: 'refused', kind: 'queue', message: expect.stringMatching(/queue changed/) })
    expect(h.trade).not.toHaveBeenCalled()
  })
})
