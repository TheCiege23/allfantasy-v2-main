import { describe, expect, it, vi } from 'vitest'
import { describeReview, reviewClaim, type PendingClaim } from '@/lib/decision-os/waiver/claimReview'
import { decideWaiverClaim, type WaiverClaimRecommendation } from '@/lib/decision-os/waiver/decision'
import type { WaiverPool } from '@/lib/decision-os/waiver/pool'
import type { WaiverWorldFacts } from '@/lib/decision-os/waiver/loader'
import { decisionToSlice } from '@/lib/decision-os/grounding/decisionToSlice'
import type { WaiverDCO } from '@/lib/decision-os/waiver/dco'

const facts = { leagueId: 'L', rosterId: 'R', settingsKnown: true, settings: { normalizedWaiverType: 'faab' } } as WaiverWorldFacts
const ctx = { platform: 'af', rosterId: 'R', balance: 19, priority: 2, limit: 15, held: 15,
  transactionIds: new Map([['engine-key', '77']]) }
const bench = { id: '80', name: 'Bench Back', slot: 'bench' }
const pool = { claimContext: ctx, myRoster: [bench], poolIncomplete: false } as unknown as WaiverPool
const claim: WaiverClaimRecommendation = {
  addPlayerId: 'engine-key', addPlayerName: 'Jordan Test', position: 'RB', team: null,
  dropPlayerId: null, dropPlayerName: 'Bench Back', faabBid: 8, priorityRank: 1, compositeScore: 80,
  recommendation: 'Strong Add', reason: 'Running back depth',
}
const pending = { addPlayerId: '22', dropPlayerId: null, faabBid: 12 }
function review(changes: Partial<typeof ctx> = {}, rows: PendingClaim[] = [pending], type = 'faab') {
  return reviewClaim({ ...facts, settings: { ...facts.settings, normalizedWaiverType: type } },
    { ...pool, claimContext: { ...ctx, ...changes } }, claim, { pending: async () => rows, check: async () => {} })
}

describe('shared waiver review', () => {
  it('keeps the scoring key out of submissions and separates pending bids from current balance', async () => {
    const r = await review()
    expect(r).toMatchObject({ status: 'ready', claim: { addPlayerId: '77', dropPlayerId: '80', faabBid: 8 },
      balance: 19, outstanding: 12, pending: 1, priority: null })
    expect(describeReview(r)).toContain('Drop Bench Back')
    expect(describeReview(r)).toContain('$12 in pending bids')
  })
  it('does not cut anyone to fill an empty spot or bid in a priority league', async () => {
    const r = await review({ held: 14 }, [], 'rolling')
    expect(r).toMatchObject({ priority: 2, drop: null, claim: { dropPlayerId: null, faabBid: null } })
    expect(describeReview(r)).not.toContain('$')
  })
  it('preserves a real zero and refuses a bid above it', async () => {
    expect(await review({ balance: 0 })).toMatchObject({ balance: 0, claim: null, status: 'blocked' })
    const r = await reviewClaim(facts, { ...pool, claimContext: { ...ctx, balance: 0 } }, { ...claim, faabBid: 0 },
      { pending: async () => [], check: async () => {} })
    expect(r.claim?.faabBid).toBe(0)
  })
  it('ignores cancelled or processed bids', async () => {
    const r = await review({}, [{ ...pending, status: 'cancelled' }, { ...pending, status: 'won' }])
    expect(r).toMatchObject({ status: 'ready', pending: 0, outstanding: 0 })
  })
  it('will not reuse a queued add or drop', async () => {
    for (const row of [{ ...pending, addPlayerId: '77' }, { ...pending, dropPlayerId: '80' }]) {
      expect((await review({}, [row])).claim).toBeNull()
    }
  })
  it('will not guess identities, spend unknown funds, or invent a roster limit', async () => {
    for (const patch of [{ transactionIds: new Map() }, { balance: null }, { limit: null }]) {
      expect((await reviewClaim(facts, { ...pool, claimContext: { ...ctx, ...patch } }, claim,
        { pending: async () => [], check: async () => {} })).claim).toBeNull()
    }
    const check = vi.fn()
    await reviewClaim(facts, { ...pool, myRoster: [...pool.myRoster, ...pool.myRoster] }, claim, { check, pending: async () => [] })
    expect(check).not.toHaveBeenCalled()
  })
  it('leaves provider activity unknown and hides invented Fantrax rules', async () => {
    const check = vi.fn()
    const read = vi.fn()
    const result = await reviewClaim(facts, { ...pool, claimContext: { ...ctx, platform: 'sleeper' } }, claim, { pending: read, check })
    expect(result).toMatchObject({ status: 'provider', pending: null, claim: null })
    expect(read).not.toHaveBeenCalled()
    expect(check).not.toHaveBeenCalled()
    expect(await review({ platform: 'fantrax' })).toMatchObject({ kind: 'unknown', balance: null, bid: null })
  })
  it('fails closed without exposing storage errors or suggesting a watch-only move', async () => {
    const error = async () => { throw new Error('private data') }
    for (const settings of [{ check: error, pending: async () => [] }, { pending: error, check: vi.fn() }]) {
      const r = await reviewClaim(facts, pool, claim, settings)
      expect(r.claim).toBeNull()
      expect(r.message).not.toContain('private data')
    }
    expect(await reviewClaim(facts, pool, { ...claim, recommendation: 'Monitor' },
      { pending: async () => [], check: error })).toMatchObject({ status: 'monitor', claim: null })
  })
  it('sends Chimmy the same move, reason and stop conditions as the card', async () => {
    const dco = { user: { userId: 'U' }, league: { leagueId: 'L' }, roster: { rosterId: 'R' }, uncertainty: [],
      data_completeness: 100, provenance: { weakest_trust: 'high', weakest_source: 'test' } } as unknown as WaiverDCO
    for (const r of [await review(), await review({ balance: 0 })]) {
      const decision = await decideWaiverClaim(dco, {
        recommend: async () => ({ deterministic: { suggestions: [{ ...claim, playerId: 'engine-key', playerName: claim.addPlayerName }] } } as never),
        review: async () => r, ruleDeps: { assertEligibility: vi.fn() },
      })
      const slice = decisionToSlice(decision, { reason: 'not_computed', detail: '', remedy: '' })
      expect(slice.value?.whatToDo).toBe(describeReview(r))
      expect(slice.value?.whyItMatters).toBe(r.reason)
      expect(slice.value?.legal).toBe(r.status === 'ready')
      expect(decision.recommended_actions).toHaveLength(r.claim ? 1 : 0)
    }
  })
})
