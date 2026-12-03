import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Current-draft picks outside redraft (audit, 2026-12-02).
 *
 *  - KEEPER leagues were in neither pick model, so the Trade Center offered no pick at all. They now trade
 *    this season's draft picks like redraft, before and during the draft. A pick holding a keeper never trades.
 *  - DYNASTY-family leagues keep their future inventory, and their OPEN draft's picks now trade through the
 *    same book from the moment the draft is created (they used to trade only in the room, once it started).
 *
 * The REAL validator and the REAL settlement against a transaction double, as redraft-pick-trading.test.ts.
 */

const h = vi.hoisted(() => ({
  session: null as null | Record<string, unknown>,
  league: null as null | Record<string, unknown>,
  rosters: [] as Array<{ id: string; leagueId: string; playerData: unknown; faabRemaining: number }>,
  sessionWrites: [] as Array<{ where: unknown; data: Record<string, unknown> }>,
}))

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/salary-cap/TradeContractSettlement', () => ({ settleTradeContracts: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/league-runtime/redraftRosterMoveSync', () => ({ applyRedraftRosterMoves: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/draft-archive/events', () => ({ recordArchiveEvent: vi.fn().mockResolvedValue(undefined) }))

import { validateTradeAssets } from '@/lib/league-trade-engine/tradeValidationService'
import { resolveLeagueTradeSettings } from '@/lib/league-trade-engine/tradeSettingsResolver'
import { applyTradeAssetsInTransaction } from '@/lib/league-trade-engine/tradeProcessor'
import {
  DRAFT_PICK_HOLDS_KEEPER,
  FUTURE_PICKS_KEEPER_REASON,
  FUTURE_PICKS_NOT_ALLOWED_IN_REDRAFT,
  REDRAFT_NO_DRAFT_PICKS,
  buildRedraftPickBook,
  loadRedraftPickBook,
  redraftPickId,
  type RedraftSessionView,
} from '@/lib/league-trade-engine/redraftDraftPicks'
import { isCurrentDraftPickLeague, isRedraftPickLeague } from '@/lib/league/keeper-policy'
import { resolvePickOwner } from '@/lib/live-draft-engine/PickOwnershipResolver'
import type { TradedPickRecord } from '@/lib/live-draft-engine/types'
import { buildEngineTestLeague, buildEngineTestRoster } from '@/lib/engine-testing/fixtures/enginePayloadBuilders'

const SLOT_ORDER = [
  { slot: 1, rosterId: 'ra', displayName: 'Alpha' },
  { slot: 2, rosterId: 'rb', displayName: 'Beta' },
]

function session(over: Partial<RedraftSessionView> = {}): RedraftSessionView {
  return { id: 'ds-1', status: 'pre_draft', draftType: 'snake', rounds: 3, teamCount: 2, thirdRoundReversal: false, version: 4, slotOrder: SLOT_ORDER, tradedPicks: [], picks: [], ...over }
}

const RA_R1 = redraftPickId({ sessionId: 'ds-1', round: 1, originalRosterId: 'ra' })
const RA_R2 = redraftPickId({ sessionId: 'ds-1', round: 2, originalRosterId: 'ra' })

function validate(leagueType: string, assets: Parameters<typeof validateTradeAssets>[0]['assets'], book: ReturnType<typeof buildRedraftPickBook> | null, isDynasty = false) {
  const league = buildEngineTestLeague({ leagueType, isDynasty, platform: 'manual', season: 2026 })
  return validateTradeAssets({
    league,
    settings: resolveLeagueTradeSettings(league),
    proposer: buildEngineTestRoster('ra', 'league-1', 'ua', { players: ['p-ra'] }),
    receiver: buildEngineTestRoster('rb', 'league-1', 'ub', { players: ['p-rb'] }),
    assets,
    currentWeek: 1,
    redraftDraftPicks: book,
    nativeFuturePickOwners: null,
  })
}

function tx() {
  return {
    league: { findUnique: async () => h.league },
    roster: { findMany: async () => h.rosters, update: async () => ({}) },
    draftSession: {
      findFirst: async () => h.session,
      findUnique: async () => h.session,
      updateMany: async (args: { where: { id: string; version: number }; data: Record<string, unknown> }) => {
        const s = h.session as Record<string, unknown>
        if (!s || s.id !== args.where.id || s.version !== args.where.version) return { count: 0 }
        h.sessionWrites.push(args)
        h.session = { ...s, tradedPicks: args.data.tradedPicks, version: (s.version as number) + 1 }
        return { count: 1 }
      },
    },
  }
}

function seed(leagueType: string, isDynasty = false, over: Partial<RedraftSessionView> = {}) {
  h.session = session(over) as unknown as Record<string, unknown>
  h.league = { id: 'league-1', leagueType, isDynasty, platform: 'manual', season: 2026, settings: null }
}

beforeEach(() => {
  h.rosters = [
    { id: 'ra', leagueId: 'league-1', playerData: { players: ['p-ra'] }, faabRemaining: 100 },
    { id: 'rb', leagueId: 'league-1', playerData: { players: ['p-rb'] }, faabRemaining: 100 },
  ]
  h.sessionWrites = []
})

const settle = (ref: string) =>
  applyTradeAssetsInTransaction(tx() as never, {
    leagueId: 'league-1', proposerRosterId: 'ra', receiverRosterId: 'rb', tradeId: 't1',
    assets: [{ itemType: 'rookie_pick', itemReference: ref, fromRosterId: 'ra', toRosterId: 'rb' }],
  })

describe('which leagues trade their current draft’s picks', () => {
  it('keeper joins redraft; the redraft classifier other features read is unchanged', () => {
    expect(isCurrentDraftPickLeague({ leagueType: 'keeper' })).toBe(true)
    expect(isCurrentDraftPickLeague({ leagueType: 'redraft' })).toBe(true)
    for (const t of ['dynasty', 'devy', 'c2c', 'salary_cap', 'keeper_dynasty']) expect(isCurrentDraftPickLeague({ leagueType: t })).toBe(false)
    expect(isCurrentDraftPickLeague({ leagueType: 'keeper', isDynasty: true })).toBe(false)
    // Draft-order carryover (consolationPlaysFor) still treats a keeper league as multi-season.
    expect(isRedraftPickLeague({ leagueType: 'keeper' })).toBe(false)
  })

  it('a keeper league has a pick book; a salary-cap league still has none', async () => {
    seed('keeper')
    const book = await loadRedraftPickBook('league-1', tx() as never)
    expect(book?.closed).toBe(false)
    expect(book?.picks).toHaveLength(6)
    seed('salary_cap')
    expect(await loadRedraftPickBook('league-1', tx() as never)).toBeNull()
  })
})

describe('a keeper league', () => {
  it.each(['pre_draft', 'in_progress'] as const)('trades a current-draft pick while the draft is %s', async (status) => {
    seed('keeper', false, { status })
    const book = buildRedraftPickBook(session({ status }), 2026)
    const asset = { itemType: 'rookie_pick' as const, itemReference: RA_R2, fromRosterId: 'ra', toRosterId: 'rb' }
    expect(validate('keeper', [asset], book)).toMatchObject({ ok: true })
    await settle(RA_R2)
    const traded = (h.session as { tradedPicks: TradedPickRecord[] }).tradedPicks
    expect(resolvePickOwner(2, 1, SLOT_ORDER, traded)?.rosterId).toBe('rb')
  })

  it('refuses a future pick, and says keeper', () => {
    const book = buildRedraftPickBook(session(), 2026)
    const out = validate('keeper', [{ itemType: 'future_pick', itemReference: 'fdp:2027:1:ra', fromRosterId: 'ra', toRosterId: 'rb' }], book)
    expect(out).toMatchObject({ ok: false, code: FUTURE_PICKS_NOT_ALLOWED_IN_REDRAFT, message: FUTURE_PICKS_KEEPER_REASON })
  })

  it('a pick that holds a keeper is not listed, is refused by name, and does not settle', async () => {
    // Alpha keeps a player at a round-1 cost; Beta's keeper sits on the column its pickSlot names.
    const keeperSelections = [
      { rosterId: 'ra', roundCost: 1, playerName: 'Kept One' },
      { rosterId: 'rb', roundCost: 3, pickSlot: 1, playerName: 'Kept Two' },
    ]
    const book = buildRedraftPickBook(session({ keeperSelections }), 2026)
    expect(book.picks.map((p) => p.pickId)).not.toContain(RA_R1)
    expect(book.picks.map((p) => p.pickId)).not.toContain(redraftPickId({ sessionId: 'ds-1', round: 3, originalRosterId: 'ra' }))
    expect(book.picks).toHaveLength(4)
    const asset = { itemType: 'rookie_pick' as const, itemReference: RA_R1, fromRosterId: 'ra', toRosterId: 'rb' }
    expect(validate('keeper', [asset], book)).toMatchObject({ ok: false, code: DRAFT_PICK_HOLDS_KEEPER })
    // The same team's other pick still trades.
    expect(validate('keeper', [{ ...asset, itemReference: RA_R2 }], book)).toMatchObject({ ok: true })

    seed('keeper', false, { keeperSelections })
    await expect(settle(RA_R1)).rejects.toMatchObject({ code: DRAFT_PICK_HOLDS_KEEPER })
    expect(h.sessionWrites).toHaveLength(0)
  })
})

describe('a dynasty league’s open draft', () => {
  it.each([['dynasty', false], ['devy', false], ['redraft', true]] as const)('%s (isDynasty %s): a pick in a draft that has not started trades', async (leagueType, isDynasty) => {
    seed(leagueType, isDynasty)
    const book = await loadRedraftPickBook('league-1', tx() as never)
    expect(book?.closed).toBe(false)
    const asset = { itemType: 'rookie_pick' as const, itemReference: RA_R1, fromRosterId: 'ra', toRosterId: 'rb' }
    expect(validate(leagueType, [asset], book, isDynasty)).toMatchObject({ ok: true })
    await settle(RA_R1)
    const traded = (h.session as { tradedPicks: TradedPickRecord[] }).tradedPicks
    expect(resolvePickOwner(1, 1, SLOT_ORDER, traded)?.rosterId).toBe('rb')
  })

  it('a pick the sender does not hold, or with no book, is refused', () => {
    const book = buildRedraftPickBook(session(), 2026)
    const notMine = { itemType: 'rookie_pick' as const, itemReference: redraftPickId({ sessionId: 'ds-1', round: 1, originalRosterId: 'rb' }), fromRosterId: 'ra', toRosterId: 'rb' }
    expect(validate('dynasty', [notMine], book)).toMatchObject({ ok: false, code: 'PICK_NOT_OWNED' })
    expect(validate('dynasty', [{ ...notMine, itemReference: RA_R1 }], null)).toMatchObject({ ok: false, code: REDRAFT_NO_DRAFT_PICKS })
  })

  it('once the draft completes there is nothing left to trade here', async () => {
    seed('dynasty', false, { status: 'completed' })
    const book = await loadRedraftPickBook('league-1', tx() as never)
    expect(book?.closed).toBe(true)
    await expect(settle(RA_R1)).rejects.toMatchObject({ code: REDRAFT_NO_DRAFT_PICKS })
  })
})
