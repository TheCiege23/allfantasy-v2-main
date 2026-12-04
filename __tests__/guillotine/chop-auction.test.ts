/**
 * The chop-night auction's rules (lib/guillotine/chopAuction.ts): the setting, the lot order, the clock (anti-snipe),
 * bid validation, who wins a closed lot, and which players it holds off waivers. All pure.
 */
import { describe, expect, it } from 'vitest'
import {
  ANTI_SNIPE_SECONDS,
  auctionHeldPlayerIds,
  auctionNeedsAdvance,
  auctionSummaryLine,
  buildChopAuction,
  cancelAuction,
  CHOP_AUCTION_KEY,
  closeLot,
  describeChopAuction,
  DEFAULT_CHOP_AUCTION,
  highBid,
  lotDueToClose,
  minimumNextBid,
  normalizeChopAuctionRule,
  orderAuctionPlayers,
  placeBid,
  rankBids,
  readAuctionState,
  readChopAuctionRule,
  startIfDue,
  type ChopAuctionState,
} from '@/lib/guillotine/chopAuction'
import { normalizeGuillotineRulesPatch } from '@/lib/guillotine/guillotineRules'

const T0 = new Date('2026-12-03T12:00:00.000Z')
const at = (sec: number) => new Date(T0.getTime() + sec * 1000)
const players = [
  { playerId: 'p1', playerName: 'Alpha', position: 'RB', team: 'BUF' },
  { playerId: 'p2', playerName: 'Bravo', position: 'WR', team: 'KC' },
  { playerId: 'p3', playerName: 'Charlie', position: 'QB', team: 'DAL' },
]
const rule = { enabled: true, minutesPerPlayer: 2, startDelayMinutes: 0 }

function live(): ChopAuctionState {
  return buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule, players, now: T0 })
}
const bid = (rosterId: string, amount: unknown, extra: Partial<{ faabRemaining: number; playerId: string; openingMin: number; dropPlayerId: string | null }> = {}) => ({
  rosterId,
  playerId: extra.playerId ?? 'p1',
  amount,
  dropPlayerId: extra.dropPlayerId ?? null,
  faabRemaining: extra.faabRemaining ?? 100,
  openingMin: extra.openingMin ?? 1,
})

describe('the setting', () => {
  it('is off by default and anything malformed reads as off', () => {
    expect(readChopAuctionRule({})).toEqual(DEFAULT_CHOP_AUCTION)
    expect(readChopAuctionRule({ [CHOP_AUCTION_KEY]: { enabled: 'yes' } }).enabled).toBe(false)
    expect(readChopAuctionRule(null).enabled).toBe(false)
  })
  it('reads a stored rule, falling back on bad clock values', () => {
    expect(readChopAuctionRule({ [CHOP_AUCTION_KEY]: { enabled: true, minutesPerPlayer: 3, startDelayMinutes: 60 } })).toEqual({ enabled: true, minutesPerPlayer: 3, startDelayMinutes: 60 })
    expect(readChopAuctionRule({ [CHOP_AUCTION_KEY]: { enabled: true, minutesPerPlayer: 7, startDelayMinutes: 45 } })).toEqual({ enabled: true, minutesPerPlayer: 2, startDelayMinutes: 0 })
  })
  it('validates a patch: 1/2/3 minutes, 0/30/60 delay; off is always accepted', () => {
    expect(normalizeChopAuctionRule({ enabled: true, minutesPerPlayer: '3', startDelayMinutes: 30 })).toEqual({ ok: true, value: { enabled: true, minutesPerPlayer: 3, startDelayMinutes: 30 } })
    expect(normalizeChopAuctionRule({ enabled: true })).toEqual({ ok: true, value: { enabled: true, minutesPerPlayer: 2, startDelayMinutes: 0 } })
    expect(normalizeChopAuctionRule({ enabled: true, minutesPerPlayer: 5 }).ok).toBe(false)
    expect(normalizeChopAuctionRule({ enabled: true, startDelayMinutes: 15 }).ok).toBe(false)
    expect(normalizeChopAuctionRule({ enabled: false, minutesPerPlayer: 99 })).toEqual({ ok: true, value: DEFAULT_CHOP_AUCTION })
    expect(normalizeChopAuctionRule('on').ok).toBe(false)
  })
  it('is a field of the League rules patch', () => {
    const ok = normalizeGuillotineRulesPatch({ chopAuction: { enabled: true, minutesPerPlayer: 1, startDelayMinutes: 60 } }, { startWeek: 1, seasonWeeks: 17 })
    expect(ok).toEqual({ ok: true, value: { chopAuction: { enabled: true, minutesPerPlayer: 1, startDelayMinutes: 60 } } })
    const bad = normalizeGuillotineRulesPatch({ chopAuction: { enabled: true, minutesPerPlayer: 4 } }, { startWeek: 1, seasonWeeks: 17 })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.field).toBe('chopAuction')
  })
  it('describes itself', () => {
    expect(describeChopAuction(DEFAULT_CHOP_AUCTION)).toMatch(/^Off\./)
    expect(describeChopAuction({ enabled: true, minutesPerPlayer: 1, startDelayMinutes: 30 })).toMatch(/30 minutes after each chop.*1 minute each/)
  })
})

describe('lot order', () => {
  it('follows the board, then position and name for players the board does not list, without duplicates', () => {
    const rank = new Map([['p3', 0], ['p1', 4]])
    const out = orderAuctionPlayers([...players, players[0]!, { playerId: 'p0', playerName: 'Zed', position: 'K', team: null }], rank)
    expect(out.map((p) => p.playerId)).toEqual(['p3', 'p1', 'p0', 'p2'])
  })
})

describe('the clock', () => {
  it('opens the first lot at once with no delay', () => {
    const s = live()
    expect(s.status).toBe('live')
    expect(s.current).toBe(0)
    expect(s.lots[0]!.status).toBe('open')
    expect(s.lots[0]!.endsAt).toBe(at(120).toISOString())
    expect(s.lots[1]!.status).toBe('upcoming')
  })
  it('waits for a start delay, then opens', () => {
    const s = buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule: { ...rule, startDelayMinutes: 30 }, players, now: T0 })
    expect(s.status).toBe('scheduled')
    expect(auctionNeedsAdvance(s, at(60))).toBe(false)
    expect(startIfDue(s, at(60))).toBe(s)
    expect(auctionNeedsAdvance(s, at(1800))).toBe(true)
    const opened = startIfDue(s, at(1800))
    expect(opened.status).toBe('live')
    expect(opened.lots[0]!.endsAt).toBe(at(1800 + 120).toISOString())
  })
  it('has nothing to sell when no player is left', () => {
    const s = buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule, players: [], now: T0 })
    expect(s.status).toBe('done')
  })
  it('says a lot is due only once its clock runs out', () => {
    const s = live()
    expect(lotDueToClose(s, at(119))).toBeNull()
    expect(lotDueToClose(s, at(120))).toBe(0)
  })
  it('closes a lot and opens the next one from now; the last lot finishes the auction', () => {
    let s = closeLot(live(), 0, { winner: { rosterId: 'r1', amount: 9, dropPlayerId: null }, note: null }, at(130))
    expect(s.lots[0]!.status).toBe('sold')
    expect(s.current).toBe(1)
    expect(s.lots[1]!.endsAt).toBe(at(130 + 120).toISOString())
    s = closeLot(s, 1, { winner: null, note: 'No bids' }, at(300))
    s = closeLot(s, 2, { winner: null, note: 'No bids' }, at(500))
    expect(s.status).toBe('done')
    expect(s.finishedAt).toBe(at(500).toISOString())
    expect(s.lots.map((l) => l.status)).toEqual(['sold', 'unsold', 'unsold'])
  })
})

describe('bidding', () => {
  it('takes a valid bid', () => {
    const r = placeBid(live(), bid('r1', 5), at(10))
    expect(r.ok).toBe(true)
    if (r.ok) expect(highBid(r.state.lots[0]!)).toMatchObject({ rosterId: 'r1', amount: 5 })
  })
  it('refuses a bid that does not beat the high bid, a repeat by the high bidder, over-FAAB, a bad amount, the wrong lot and a closed clock', () => {
    const first = placeBid(live(), bid('r1', 5), at(10))
    if (!first.ok) throw new Error('setup')
    expect(placeBid(first.state, bid('r2', 5), at(11))).toEqual({ ok: false, reason: 'too_low' })
    expect(placeBid(first.state, bid('r1', 9), at(11))).toEqual({ ok: false, reason: 'already_high' })
    expect(placeBid(first.state, bid('r2', 60, { faabRemaining: 40 }), at(11))).toEqual({ ok: false, reason: 'over_faab' })
    expect(placeBid(first.state, bid('r2', 6.5), at(11))).toEqual({ ok: false, reason: 'bad_amount' })
    expect(placeBid(first.state, bid('r2', 6, { playerId: 'p2' }), at(11))).toEqual({ ok: false, reason: 'wrong_lot' })
    expect(placeBid(first.state, bid('r2', 6), at(120))).toEqual({ ok: false, reason: 'closed' })
    expect(placeBid(live(), bid('r2', 0), at(1))).toEqual({ ok: false, reason: 'too_low' })
    expect(placeBid(live(), bid('r2', 0, { openingMin: 0 }), at(1)).ok).toBe(true)
  })
  it('a bid equal to your whole FAAB is allowed', () => {
    expect(placeBid(live(), bid('r1', 40, { faabRemaining: 40 }), at(1)).ok).toBe(true)
  })
  it('refuses while scheduled or done', () => {
    const scheduled = buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule: { ...rule, startDelayMinutes: 30 }, players, now: T0 })
    expect(placeBid(scheduled, bid('r1', 5), at(10))).toEqual({ ok: false, reason: 'not_live' })
    expect(placeBid(cancelAuction(live(), 'x', at(1)), bid('r1', 5), at(10))).toEqual({ ok: false, reason: 'not_live' })
  })
  it('a late bid puts the clock back to 15 seconds (anti-snipe); an early one leaves it', () => {
    const early = placeBid(live(), bid('r1', 5), at(30))
    if (!early.ok) throw new Error('setup')
    expect(early.state.lots[0]!.endsAt).toBe(at(120).toISOString())
    const late = placeBid(early.state, bid('r2', 6), at(115))
    if (!late.ok) throw new Error('setup')
    expect(late.state.lots[0]!.endsAt).toBe(at(115 + ANTI_SNIPE_SECONDS).toISOString())
    expect(lotDueToClose(late.state, at(121))).toBeNull()
    expect(lotDueToClose(late.state, at(130))).toBe(0)
  })
  it('the next minimum bid is one more than the high bid, else the opening minimum', () => {
    const s = live()
    expect(minimumNextBid(s.lots[0]!, 3)).toBe(3)
    const r = placeBid(s, bid('r1', 7), at(1))
    if (!r.ok) throw new Error('setup')
    expect(minimumNextBid(r.state.lots[0]!, 3)).toBe(8)
  })
})

describe('who wins', () => {
  it('ranks each team once, by its best bid, highest first, earlier bid first on a tie', () => {
    const ranked = rankBids({
      bids: [
        { rosterId: 'r1', amount: 5, at: at(1).toISOString(), dropPlayerId: null },
        { rosterId: 'r2', amount: 9, at: at(3).toISOString(), dropPlayerId: null },
        { rosterId: 'r1', amount: 9, at: at(2).toISOString(), dropPlayerId: 'd1' },
        { rosterId: 'r3', amount: 4, at: at(4).toISOString(), dropPlayerId: null },
      ],
    })
    expect(ranked.map((b) => `${b.rosterId}:${b.amount}`)).toEqual(['r1:9', 'r2:9', 'r3:4'])
    expect(ranked[0]!.dropPlayerId).toBe('d1')
  })
})

describe('the waiver hold', () => {
  it('holds every lot not yet sold or passed while the auction runs, and nothing once it is done', () => {
    const s = closeLot(live(), 0, { winner: { rosterId: 'r1', amount: 2, dropPlayerId: null }, note: null }, at(130))
    expect([...auctionHeldPlayerIds(s)].sort()).toEqual(['p2', 'p3'])
    expect(auctionHeldPlayerIds(cancelAuction(s, 'chop_undone', at(140))).size).toBe(0)
    expect(auctionHeldPlayerIds(null).size).toBe(0)
  })
  it('a scheduled auction holds all its players', () => {
    const s = buildChopAuction({ week: 5, guillotineSeasonId: 'G1', rule: { ...rule, startDelayMinutes: 60 }, players, now: T0 })
    expect(auctionHeldPlayerIds(s).size).toBe(3)
  })
})

describe('storage and chat', () => {
  it('round-trips through JSON and rejects anything else', () => {
    const s = live()
    expect(readAuctionState(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(readAuctionState({ v: 2 })).toBeNull()
    expect(readAuctionState(null)).toBeNull()
  })
  it('summarises the result for league chat', () => {
    let s = closeLot(live(), 0, { winner: { rosterId: 'r1', amount: 12, dropPlayerId: null }, note: null }, at(130))
    s = closeLot(s, 1, { winner: null, note: 'No bids' }, at(300))
    s = closeLot(s, 2, { winner: { rosterId: 'r2', amount: 30, dropPlayerId: null }, note: null }, at(500))
    expect(auctionSummaryLine(s, (id) => (id === 'r1' ? 'Axes' : 'Blades'))).toBe(
      '🔨 The week 5 chop-night auction is over: 2 sold, 1 to waivers. Charlie → Blades ($30) · Alpha → Axes ($12)',
    )
    expect(auctionSummaryLine(cancelAuction(live(), 'chop_undone', at(5)), () => '')).toMatch(/called off/)
  })
})
