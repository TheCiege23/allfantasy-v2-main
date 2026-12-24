/**
 * Counter-offers for an offer waiting on the user (Trade OS, 2026-11-16): the offer popup's own plan, read off the
 * same evaluation of the same offer (2026-12-23), at AF Pro depth.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/decision-os/trade/evaluateStoredTrade', () => ({ evaluateStoredTrade: vi.fn() }))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: vi.fn() }))
vi.mock('@/lib/chimmy-trade/pendingTradeDecisionGrounding', () => ({ listPendingOfferRefs: vi.fn() }))

import { buildPendingCounterOffers } from '@/lib/chimmy-trade/pendingCounterOffers'

const unlocked = { unlocked: true, planName: 'AF Pro', label: 'Trade depth' }
const locked = { unlocked: false, planName: 'AF Pro', label: 'Trade depth' }
const losing = { graded: true, letter: 'D', partnerLetter: 'B', giveValue: 7000, getValue: 4000 }

const mine = { kind: 'player', id: '6794', name: 'My Star' }
const theirs = { kind: 'player', id: '4034', name: 'Their Guy' }
const counter = (move: string, added: string | null, removed: string | null, letter = 'C', partnerLetter = 'C') => ({
  move, added, removed, letter, partnerLetter, leagueValuePct: -4, give: [mine],
  get: [theirs, ...(added ? [{ kind: 'player', id: added, name: added }] : [])],
})
const other = (team: string) => ({ team, teamId: team, give: { name: 'My Star' }, get: { name: `${team} Guy` }, letter: 'B', partnerLetter: 'C' })

function evaluated(args: { grade?: Record<string, unknown>; counters?: unknown[]; note?: unknown; others?: unknown[]; origin?: Record<string, unknown>; advice?: null; capUnchecked?: true }) {
  return {
    ok: true,
    trade: { id: 't', origin: args.origin ?? { source: 'af', platform: 'manual' } },
    receipt: {
      grade: args.grade ?? losing,
      tradeAdvice: args.advice === null ? null : {
        counterPlan: { partner: 'Night Shift', partnerRosterId: 'R-them', note: args.note ?? null, counters: args.counters ?? [], ...(args.capUnchecked ? { capUnchecked: true } : {}) },
        options: { alternatives: args.others ?? [] },
      },
    },
    perspectiveTeamId: 'R-me',
    viewerInTrade: true,
  }
}

let deps: Record<string, ReturnType<typeof vi.fn>>
beforeEach(() => {
  deps = {
    depth: vi.fn().mockResolvedValue(unlocked),
    pendingRefs: vi.fn().mockResolvedValue([{ kind: 'af', tradeId: 'af-1' }, { kind: 'provider', provider: 'espn', providerTradeId: 'es-9' }]),
    evaluate: vi.fn().mockResolvedValue(evaluated({
      counters: [counter('ask_player', 'Tight End A', null, 'B', 'C')], note: { kind: 'fewer' }, others: [other('Kings'), other('Bears'), other('Foxes')],
    })),
  }
})

const run = (offerId = 'af-1') => buildPendingCounterOffers({ leagueId: 'L', userId: 'me', offerId }, deps as never)

describe('suggest_counter_offer', () => {
  it('reads the popup’s plan off one evaluation: one counter, then two other teams, with both letters', async () => {
    const out = await run()
    expect(deps.evaluate).toHaveBeenCalledTimes(1)
    expect(deps.evaluate).toHaveBeenCalledWith({ leagueId: 'L', ref: { kind: 'af', tradeId: 'af-1' }, userId: 'me', surface: 'chimmy-counter', includeAdvice: true })
    expect(out).toContain('As offered: you D, them B.')
    expect(out).toContain('- Counter: Ask Night Shift to add Tight End A. You send [My Star], you receive [Their Guy, Tight End A]. Grades: you B, them C.')
    expect(out).toContain('- Another team: offer Kings My Star for Kings Guy. Grades: you B, them C.')
    expect(out).toContain('- Another team: offer Bears')
    expect(out).not.toContain('Foxes')
  })

  it('says when the salary cap was not checked', async () => {
    deps.evaluate.mockResolvedValue(evaluated({ counters: [counter('ask_player', 'A', null)], capUnchecked: true }))
    expect(await run()).toContain('so the salary cap was not checked. Check it before you send.')
  })

  it('says when a counter means dropping a player', async () => {
    deps.evaluate.mockResolvedValue(evaluated({ counters: [{ ...counter('ask_player', 'A', null), drops: 1 }] }))
    expect(await run()).toContain('Grades: you C, them C. Your roster is full, so you would drop 1 player.')
  })

  it('names three counters and no other team when there are three', async () => {
    deps.evaluate.mockResolvedValue(evaluated({
      counters: [counter('ask_player', 'A', null), counter('ask_faab', '$12 FAAB', null), counter('keep', null, 'My Star')], others: [other('Kings')],
    }))
    const out = await run()
    expect(out.match(/^- Counter:/gm)).toHaveLength(3)
    expect(out).not.toContain('Another team')
  })

  it('is AF Pro depth: a locked user gets the plan name, no counters and no link', async () => {
    deps.depth.mockResolvedValue(locked)
    const out = await run()
    expect(out).toContain('part of AF Pro (Trade depth)')
    expect(out).toMatch(/Do NOT suggest a counter of your own, and do not include a link/)
    expect(out).not.toMatch(/https?:|\//)
    expect(deps.evaluate).not.toHaveBeenCalled()
  })

  it('fails closed when the plan cannot be read', async () => {
    deps.depth.mockRejectedValue(new Error('down'))
    expect(await run()).toContain('part of AF Pro')
    expect(deps.evaluate).not.toHaveBeenCalled()
  })

  it('only accepts an offer actually waiting on this user', async () => {
    expect(await run('someone-elses-trade')).toContain('someone-elses-trade is not an offer waiting on this user')
    expect(deps.evaluate).not.toHaveBeenCalled()
  })

  it('an unreadable inbox is not "no such offer"', async () => {
    deps.pendingRefs.mockRejectedValue(new Error('down'))
    expect(await run()).toContain('the trade inbox could not be read')
  })

  it('says the offer already works, or that nothing was found, rather than leaving room to invent one', async () => {
    deps.evaluate.mockResolvedValue(evaluated({ grade: { ...losing, letter: 'A' }, note: { kind: 'works' } }))
    const works = await run()
    expect(works).toContain('none. This offer already works for you')
    expect(works).toContain('It grades A for the user as it stands. Do not invent a counter.')
    deps.evaluate.mockResolvedValue(evaluated({ note: { kind: 'none' } }))
    expect(await run()).toContain('No counter we checked leaves both teams at a C or better.')
  })

  it('an imported offer is answered on its own platform, by name', async () => {
    deps.evaluate.mockResolvedValue(evaluated({ counters: [counter('ask_player', 'A', null)], origin: { source: 'provider', platform: 'espn' } }))
    const out = await run('es-9')
    expect(deps.evaluate.mock.calls[0]![0].ref).toEqual({ kind: 'provider', provider: 'espn', providerTradeId: 'es-9' })
    expect(out).toContain('The user sends it on ESPN themselves; AllFantasy cannot send it.')
    expect(out).not.toContain('Sleeper')
  })

  it('gives the league’s own reason when no trade can be sent at all', async () => {
    const closed = evaluated({ advice: null })
    closed.receipt.tradeAdvice = { eligibility: { status: 'blocked', notes: ['The configured trade deadline has passed.'] } } as never
    deps.evaluate.mockResolvedValue(closed)
    expect(await run()).toBe('COUNTER-OFFERS: none. The configured trade deadline has passed. Do not suggest a counter of your own.')
  })

  it('refuses rather than guesses when the search did not run, the offer has no grade, or the evaluator refuses', async () => {
    deps.evaluate.mockResolvedValue(evaluated({ advice: null }))
    expect(await run()).toContain('the counter search could not run just now')
    deps.evaluate.mockResolvedValue(evaluated({ grade: { graded: false, reason: 'No price' } }))
    expect(await run()).toContain('the offer is not graded (No price)')
    deps.evaluate.mockResolvedValue({ ok: false, refusal: { code: 'asset_moved', reason: 'Their Guy is no longer on the roster.' } })
    expect(await run()).toContain('not available — Their Guy is no longer on the roster.')
  })
})
