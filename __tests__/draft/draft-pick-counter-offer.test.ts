/**
 * Countering a draft pick offer (owner, 2026-12-25). "Counter" used to mark the offer 'countered' and stop: no new
 * offer existed and nobody was told. A counter is now a new offer that names the one it answers. The new offer is
 * created and the old one closed in one transaction, and every rule a new offer meets still applies.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMockNextRequest } from '../helpers/createMockNextRequest'

type Row = Record<string, any>

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, any>>,
  /** Counts tests: messages are sent after the reply, so ids must not repeat from one test to the next. */
  run: 0,
  /** Runs after the route has read the offer and before the transaction writes. */
  beforeWrite: null as null | (() => void),
  posts: [] as string[],
  notice: vi.fn(async () => null),
  pickTradeEnabled: true,
  keepers: null as unknown,
}))

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'uA' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: async () => false }))
vi.mock('@/lib/live-draft-engine/auth', () => ({
  canAccessLeagueDraft: async () => true,
  getCurrentUserRosterIdForLeague: async () => 'rA',
}))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({
  getDraftSessionByLeague: async () => ({
    id: 'sess-1', status: 'in_progress', rounds: 6, teamCount: 3, draftType: 'snake', thirdRoundReversal: false,
    slotOrder: [
      { slot: 1, rosterId: 'rA', displayName: 'Alpha' },
      { slot: 2, rosterId: 'rB', displayName: 'Beta' },
      { slot: 3, rosterId: 'rC', displayName: 'Gamma' },
    ],
    // Alpha traded for Gamma's round 5 pick, so 5.03 is Alpha's to offer.
    tradedPicks: [{ round: 5, originalRosterId: 'rC', previousOwnerName: 'Gamma', newRosterId: 'rA', newOwnerName: 'Alpha' }],
    picks: [{ overall: 1 }, { overall: 2 }, { overall: 3 }],
    keeperSelections: h.keepers,
  }),
  buildSessionSnapshot: async () => ({}),
}))
vi.mock('@/lib/tournament-mode/safety', () => ({ isDraftPickTradingAllowedForLeague: async () => true }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({
  getDraftUISettingsForLeague: async () => ({ pickTradeEnabled: h.pickTradeEnabled }),
}))
vi.mock('@/lib/trade-deadline/tradeDeadlineWindow', () => ({ tradeDeadlineRefusal: async () => null }))
vi.mock('@/lib/commissioner-ai-draft-manager', () => ({
  canAiProposeTrade: () => ({ allowed: true }),
  checkAiProposalRoundCap: () => ({ ok: true }),
  isRosterAiControlled: () => false,
  maybeAutoRespondToTradeProposal: vi.fn(),
  parseCommissionerAiManagers: () => ({}),
  saveCommissionerAiManagers: vi.fn(),
}))
vi.mock('@/lib/draft-notifications', () => ({
  createDraftNotification: h.notice,
  getAppUserIdForRoster: async () => 'uB',
  notifyDraftAiTradeReviewAvailable: async () => null,
}))
vi.mock('@/lib/live-draft-engine/draftPickTradeCanonicalReview', () => ({
  draftPickTradeGraderSource: () => ({}),
  reviewDraftPickSwap: async () => ({ review: { verdict: 'even', summary: '', reasons: [], counterReasons: [], declineReasons: [] } }),
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: async () => undefined }))
vi.mock('@/lib/trade-ai-dm/TradeAIDMService', () => ({ sendPrivateTradeAIDM: async () => ({ sent: false, counterSuggestion: null }) }))
vi.mock('@/lib/chat-notifications/tradeOfferDm', () => ({
  postTradeStatusToDm: async (i: { tradeId: string; status: string; actorUserId: string }) => {
    await new Promise((r) => setTimeout(r, 20))
    h.posts.push(`${i.tradeId} ${i.status} by ${i.actorUserId}`)
  },
  postTradeOfferToDm: async (i: { tradeId: string }) => void h.posts.push(`${i.tradeId} offer`),
  queueTradeStatusInDm: vi.fn(),
}))
vi.mock('@/lib/chat-notifications/tradeOfferSources', () => ({ loadDraftPickTradeOffer: vi.fn() }))

vi.mock('@/lib/prisma', () => {
  const matches = (row: Record<string, any>, where: Record<string, any>) => Object.entries(where).every(([k, v]) => row[k] === v)
  const table = {
    findFirst: async ({ where }: { where: Record<string, any> }) => {
      const row = h.rows.find((r) => matches(r, where))
      return row ? { ...row } : null
    },
    create: async ({ data }: { data: Record<string, any> }) => {
      const row = { id: `new-${h.run}`, createdAt: new Date(), ...data }
      h.rows.push(row)
      return row
    },
    updateMany: async ({ where, data }: { where: Record<string, any>; data: Record<string, any> }) => {
      const hit = h.rows.filter((r) => matches(r, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
  }
  return {
    prisma: {
      draftPickTradeProposal: table,
      league: { findUnique: async () => ({ name: 'Pirate League' }) },
      // Like the database: a throw puts every row back.
      $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
        h.beforeWrite?.()
        const before = h.rows.map((r) => ({ ...r }))
        try {
          return await work({ draftPickTradeProposal: table })
        } catch (e) {
          h.rows.splice(0, h.rows.length, ...before)
          throw e
        }
      },
    },
  }
})

/** Their offer's id in this test, and the messages this test caused. */
const theirs = () => `tp-${h.run}`
const posts = () => h.posts.filter((p) => p.startsWith(`${theirs()} `) || p.startsWith(`new-${h.run} `))

/** Beta offers 3.02 for Alpha's 4.01. */
const betaOffer = (extra: Row = {}): Row => ({
  id: theirs(), sessionId: 'sess-1', proposerRosterId: 'rB', receiverRosterId: 'rA', status: 'pending',
  giveRound: 3, giveSlot: 2, receiveRound: 4, receiveSlot: 1, createdAt: new Date(), ...extra,
})

async function send(body: Row) {
  const { POST } = await import('@/app/api/leagues/[leagueId]/draft/trade-proposals/route')
  const res = await POST(
    createMockNextRequest('http://localhost/api/leagues/L1/draft/trade-proposals', { method: 'POST', body }) as never,
    { params: Promise.resolve({ leagueId: 'L1' }) },
  )
  return { status: res.status, data: (await res.json()) as Row }
}
/** Alpha gives 5.01 instead, for the same 3.02. */
const counter = (extra: Row = {}) =>
  send({
    giveRound: 5, giveSlot: 1, receiveRound: 3, receiveSlot: 2, receiverRosterId: 'rB', receiverName: 'Beta',
    counterForProposalId: theirs(), ...extra,
  })

beforeEach(() => {
  h.run += 1
  h.rows.splice(0, h.rows.length, betaOffer())
  h.beforeWrite = null
  h.notice.mockClear()
  h.pickTradeEnabled = true
  h.keepers = null
})

describe('a counter is a new offer that closes the one it answers', () => {
  it('sends the new offer, closes the old one and links the two', async () => {
    const { status, data } = await counter()
    expect(status).toBe(200)
    expect(h.rows).toHaveLength(2)
    const [old, fresh] = h.rows
    expect(old).toMatchObject({ id: theirs(), status: 'countered', responsePayload: { counterProposalId: fresh!.id } })
    expect(old!.respondedAt).toBeInstanceOf(Date)
    expect(fresh).toMatchObject({
      id: data.proposal.id, status: 'pending', proposerRosterId: 'rA', receiverRosterId: 'rB',
      giveRound: 5, giveSlot: 1, receiveRound: 3, receiveSlot: 2, responsePayload: { counterFor: theirs() },
    })
  })

  it('tells the other manager: the usual offer notice, then "countered" above the new offer in their messages', async () => {
    const { data } = await counter()
    expect(h.notice).toHaveBeenCalledWith('uB', 'draft_trade_offer_received', expect.objectContaining({ tradeProposalId: data.proposal.id }))
    await vi.waitFor(() => expect(posts()).toEqual([`${theirs()} countered by uA`, `${data.proposal.id} offer`]))
  })

  it('can offer a pick the manager traded for', async () => {
    expect((await counter({ giveSlot: 3 })).status).toBe(200)
    expect(h.rows[1]).toMatchObject({ giveRound: 5, giveSlot: 3, giveOriginalRosterId: 'rC' })
  })

  it('an ordinary offer still closes nothing and says nothing about a counter', async () => {
    const { status, data } = await counter({ counterForProposalId: undefined })
    expect(status).toBe(200)
    expect(h.rows.map((r) => r.status)).toEqual(['pending', 'pending'])
    expect(h.rows[1]!.responsePayload).toBeUndefined()
    await vi.waitFor(() => expect(posts()).toEqual([`${data.proposal.id} offer`]))
  })
})

describe('the old offer stays open when the counter is refused', () => {
  const untouched = () => expect(h.rows).toEqual([expect.objectContaining({ id: theirs(), status: 'pending' })])

  it.each<[string, Row, number, RegExp]>([
    ['nothing was changed', { giveRound: 4 }, 400, /same trade/],
    ['the pick is not theirs to give', { giveSlot: 2 }, 400, /only offer picks your roster currently owns/],
    ['the other manager does not own the pick asked for', { receiveSlot: 3 }, 400, /not currently owned by Beta/],
    ['a pick has already been made', { giveRound: 1 }, 400, /already on the board/],
  ])('%s', async (_why, body, code, message) => {
    const { status, data } = await counter(body)
    expect(status).toBe(code)
    expect(data.error).toMatch(message)
    untouched()
  })

  it('pick trades are turned off', async () => {
    h.pickTradeEnabled = false
    expect((await counter()).status).toBe(403)
    untouched()
  })
})

describe('an offer that is not open to this manager cannot be countered', () => {
  it.each<[string, Row]>([
    ['it was sent to someone else', { receiverRosterId: 'rC' }],
    ['it came from a different team than the counter goes to', { proposerRosterId: 'rC' }],
    ['it belongs to another draft', { sessionId: 'sess-2' }],
  ])('%s', async (_why, row) => {
    h.rows.splice(0, 1, betaOffer(row))
    expect((await counter()).status).toBe(404)
    expect(h.rows).toHaveLength(1)
    expect(h.rows[0]!.status).toBe('pending')
  })

  it.each(['cancelled', 'accepted', 'countered'])('it is already %s', async (status) => {
    h.rows.splice(0, 1, betaOffer({ status }))
    const res = await counter()
    expect(res.status).toBe(409)
    expect(res.data.error).toMatch(/no longer open, so your counter was not sent/)
    expect(h.rows).toHaveLength(1)
  })

  it('withdrawn at the same moment: no counter is left behind and nobody is told', async () => {
    h.beforeWrite = () => void (h.rows[0]!.status = 'cancelled')
    const res = await counter()
    expect(res.status).toBe(409)
    expect(h.rows).toEqual([expect.objectContaining({ id: theirs(), status: 'cancelled' })])
    expect(h.notice).not.toHaveBeenCalled()
    // Longer than the slowest message here takes.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(posts()).toEqual([])
  })
})
