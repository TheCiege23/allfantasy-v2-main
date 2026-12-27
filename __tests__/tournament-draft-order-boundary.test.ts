/**
 * PATCH /api/leagues/[leagueId]/draft/order — who may set the draft order by hand, and when.
 *
 * Rewritten 2026-12-27: the body was a raw `slotOrder` the route stored unread. It is `teamIds` now, and the rules are
 * in lib/draft-order/saveManualDraftOrder.ts (tested in __tests__/draft-order). The tournament and access boundaries
 * this file has always pinned are unchanged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({
  user: 'owner' as string | null, commissioner: true, settings: {} as unknown,
  read: vi.fn(), save: vi.fn(), chat: vi.fn(), log: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: async () => m.user ? { user: { id: m.user } } : null }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: async () => m.commissioner }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: async () => true }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  league: { findUnique: async () => ({ settings: m.settings }) },
  draftSession: { findFirst: m.read },
} }))
vi.mock('@/lib/draft-order/saveManualDraftOrder', () => ({ saveManualDraftOrder: m.save }))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: m.chat }))
vi.mock('@/lib/draft-room/commissionerDraftActions', () => ({ recordCommissionerDraftAction: m.log }))
// Routes ask lib/league/commissionerAccess.ts (2026-11-16); this defers to the old check this test mocks.
vi.mock('@/lib/league/commissionerAccess', async () => (await import('./helpers/commissionerAccessMock')).accessFromBoolean(() => async () => Boolean(m.commissioner)))
import { PATCH, GET } from '@/app/api/leagues/[leagueId]/draft/order/route'
const ctx = { params: Promise.resolve({ leagueId: 'native' }) }
const request = (body: unknown = { teamIds: ['t2', 't1'] }) => new Request('https://local.test/api', { method: 'PATCH', body: JSON.stringify(body) }) as any
beforeEach(() => {
  vi.clearAllMocks()
  m.user = 'owner'; m.commissioner = true; m.settings = {}
  m.read.mockResolvedValue({ id: 'd1', status: 'pre_draft', teamCount: 1, slotOrder: [] })
  m.save.mockResolvedValue({ ok: true, changed: true, seats: [{ slot: 1, rosterId: 'r2', displayName: 'Bees' }], chatMessage: 'the new order' })
  m.chat.mockResolvedValue({ id: 'msg' })
})
describe('tournament order API mutation boundary', () => {
  it.each([null, {}, { freezeId: 'invalid' }])('rejects any native marker even with a pre_draft status: %j', async marker => {
    m.settings = { seasonTournament: marker }
    const response = await PATCH(request(), ctx)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'TOURNAMENT_RULES_FROZEN' })
    expect(m.save).not.toHaveBeenCalled()
  })
  it('retains ordinary commissioner order updates', async () => {
    expect((await PATCH(request(), ctx)).status).toBe(200)
    expect(m.save).toHaveBeenCalledWith('native', 'owner', ['t2', 't1'])
  })
  it('preserves access checks before the frozen-rules response', async () => {
    m.settings = { seasonTournament: {} }; m.user = null
    expect((await PATCH(request(), ctx)).status).toBe(401)
    m.user = 'member'; m.commissioner = false
    expect((await PATCH(request(), ctx)).status).toBe(403)
    expect(m.save).not.toHaveBeenCalled()
  })
  it('keeps authorized read access to frozen tournament orders', async () => {
    m.settings = { seasonTournament: {} }
    expect((await GET(request(), ctx)).status).toBe(200)
    expect(m.save).not.toHaveBeenCalled()
  })
})
describe('what a saved order does next', () => {
  it('posts it in league chat and in the league log', async () => {
    const res = await PATCH(request(), ctx)
    expect(await res.json()).toMatchObject({ ok: true, changed: true, chatPosted: true, slotOrder: [{ rosterId: 'r2' }] })
    expect(m.chat.mock.calls[0]!.slice(0, 3)).toEqual(['native', 'owner', 'the new order'])
    expect(m.log).toHaveBeenCalledWith('native', 'owner', 'order', expect.anything())
  })
  it('the same order again is not announced', async () => {
    m.save.mockResolvedValue({ ok: true, changed: false, seats: [], chatMessage: 'x' })
    expect(await (await PATCH(request(), ctx)).json()).toMatchObject({ ok: true, changed: false })
    expect(m.chat).not.toHaveBeenCalled()
    expect(m.log).not.toHaveBeenCalled()
  })
  it('a chat that refuses the post does not undo the order, and the screen is told', async () => {
    m.chat.mockRejectedValue(new Error('chat down'))
    const res = await PATCH(request(), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, chatPosted: false })
  })
  it('a refusal keeps its reason and announces nothing', async () => {
    m.save.mockResolvedValue({ ok: false, status: 409, code: 'DRAFT_STARTED', error: 'The draft has already started; its order can no longer change.' })
    const res = await PATCH(request(), ctx)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ code: 'DRAFT_STARTED', error: 'The draft has already started; its order can no longer change.' })
    expect(m.chat).not.toHaveBeenCalled()
  })
  it.each([[{}], [{ teamIds: [] }], [{ teamIds: 'all' }], [{ teamIds: ['t1', 3] }], [{ teamIds: ['t1', ''] }], [{ slotOrder: [{ slot: 1, rosterId: 'r1' }] }]])('refuses a body that is not a list of teams: %j', async (body) => {
    expect((await PATCH(request(body), ctx)).status).toBe(400)
    expect(m.save).not.toHaveBeenCalled()
  })
})
