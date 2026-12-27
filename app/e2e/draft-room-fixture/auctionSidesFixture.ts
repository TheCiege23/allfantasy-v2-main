/**
 * SAMPLE data: a football startup auction that fills pro spots AND college seats, for /e2e/draft-room-fixture. Every name
 * is invented. The counts are not typed in: they come from the engine's own rules (auctionSeatSidesView), worked out from
 * the sample's wins, exactly as the live snapshot's are.
 *
 * Open `?draft=auction&sides=devy` or `&sides=c2c`. `&full=pro|college` fills that side for the viewer, and `&turn=1`
 * makes it the viewer's turn to nominate; otherwise a player is on the block, from the full side when there is one.
 */
import { auctionBoardOf, auctionSeatSidesView, type AuctionSeatSides, type AuctionSide } from '@/lib/live-draft-engine/auction/auctionSeatSides'
import type { DraftPickSnapshot, DraftSessionSnapshot, SlotOrderEntry } from '@/lib/live-draft-engine/types'
import { FIXTURE_SLOT_ORDER, type fixtureApiResponses } from './fixtures'

export type AuctionSidesSample = { league: 'devy' | 'c2c'; full: AuctionSide | null; turn: boolean }

export function auctionSidesSampleFrom(params: Record<string, string | string[] | undefined>): AuctionSidesSample | null {
  if (params.draft !== 'auction' || (params.sides !== 'devy' && params.sides !== 'c2c')) return null
  return { league: params.sides, full: params.full === 'pro' || params.full === 'college' ? params.full : null, turn: params.turn === '1' }
}

const PRO_SPOTS = 15
const VIEWER = 'fx-roster-7'
const FIRST = ['Atlas', 'Blaze', 'Core', 'Dune', 'Ember', 'Flint', 'Granite', 'Harbor', 'Iron', 'Jet', 'Kestrel', 'Lumen', 'Mason', 'Nova', 'Orbit', 'Pike', 'Quill', 'Ridge', 'Slate', 'Thorn']
const PRO_LAST = ['Runner', 'Catcher', 'Signal', 'Route', 'Hands', 'Seam', 'Burst', 'Fade', 'Wheel', 'Screen', 'Boot']
const COLLEGE_LAST = ['Redshirt', 'Spread', 'Pylon', 'Rivalry', 'Walkon', 'Bowl', 'Huddle']
const PRO_TEAMS = ['NYJ', 'DAL', 'KC', 'ATL', 'MIN', 'CIN', 'DET', 'MIA', 'LAR', 'BUF']
const SCHOOLS = ['UGA', 'OSU', 'TEX', 'ORE', 'BAMA', 'PSU', 'LSU', 'MICH', 'ND', 'MIA']
const POSITIONS = ['RB', 'WR', 'QB', 'WR', 'RB', 'TE', 'WR', 'RB', 'QB', 'WR']
/** What a team paid for its 1st, 2nd, 3rd… win: every sample team keeps enough for the spots it has left. */
const PRICES = [38, 24, 17, 12, 8, 6, 4, 3, 2]

/** The nth invented player of a side. His last name moves on every 20, so no two share a name. */
function player(side: AuctionSide, n: number) {
  const college = side === 'college'
  const last = college ? COLLEGE_LAST : PRO_LAST
  return {
    playerId: `fx-${side}-${n + 1}`,
    playerName: `${FIRST[n % FIRST.length]} ${last[Math.floor(n / FIRST.length) % last.length]}`,
    position: POSITIONS[n % POSITIONS.length],
    team: (college ? SCHOOLS : PRO_TEAMS)[(n * 3) % 10],
  }
}

/** How many of each side a seat has won. The viewer's are the ones the page is asked to show. */
function winsOf(entry: SlotOrderEntry, sample: AuctionSidesSample, seats: number): Record<AuctionSide, number> {
  if (entry.rosterId === VIEWER) {
    if (sample.full === 'college') return { pro: 5, college: seats }
    return sample.full === 'pro' ? { pro: PRO_SPOTS, college: 1 } : { pro: 6, college: 1 }
  }
  const pros = sample.full === 'pro' ? 11 : 4
  return { pro: pros + (entry.slot % 3), college: 1 + (entry.slot % 2) }
}

export function withAuctionSides(fx: ReturnType<typeof fixtureApiResponses>, sample: AuctionSidesSample, nowMs: number): void {
  const seats = sample.league === 'c2c' ? 8 : 4
  const rounds = PRO_SPOTS + seats
  const collegeRounds = Array.from({ length: seats }, (_, i) => PRO_SPOTS + i + 1)
  const collegeAsset = sample.league === 'c2c' ? 'c2c_college' : 'devy_pick'
  const sides: AuctionSeatSides = { sport: 'NFL', limits: { pro: PRO_SPOTS, college: seats }, collegeAsset }
  const order = FIXTURE_SLOT_ORDER
  const teams = order.length

  // One win a team at a time, as an auction runs, until every seat has what it is meant to have.
  const left = new Map(order.map((entry) => [entry.rosterId, winsOf(entry, sample, seats)]))
  const budgets: Record<string, number> = Object.fromEntries(order.map((entry) => [entry.rosterId, 200]))
  const used: Record<AuctionSide, number> = { pro: 0, college: 0 }
  const picks: DraftPickSnapshot[] = []
  for (let turn = 0; order.some((entry) => left.get(entry.rosterId)!.pro + left.get(entry.rosterId)!.college > 0); turn += 1) {
    for (const entry of order) {
      const has = left.get(entry.rosterId)!
      const side: AuctionSide | null = has.college > 0 && (turn % 3 === 2 || has.pro === 0) ? 'college' : has.pro > 0 ? 'pro' : null
      if (!side) continue
      has[side] -= 1
      const overall = picks.length + 1
      const amount = PRICES[turn] ?? 1
      budgets[entry.rosterId] -= amount
      const round = Math.ceil(overall / teams)
      const slot = ((overall - 1) % teams) + 1
      picks.push({
        id: `fx-side-pick-${overall}`,
        overall,
        round,
        slot,
        rosterId: entry.rosterId,
        displayName: entry.displayName,
        ...player(side, used[side]),
        byeWeek: null,
        tradedPickMeta: null,
        source: 'user',
        assetType: side === 'college' ? collegeAsset : 'player',
        pickLabel: `${round}.${String(slot).padStart(2, '0')}`,
        amount,
        createdAt: new Date(nowMs - 60_000 * (400 - overall)).toISOString(),
      })
      used[side] += 1
    }
  }

  const pool = [...Array.from({ length: 24 }, (_, i) => ({ side: 'pro' as const, n: used.pro + i })), ...Array.from({ length: 16 }, (_, i) => ({ side: 'college' as const, n: used.college + i }))]
    .map(({ side, n }, i) => {
      const { playerName, ...rest } = player(side, n)
      return { ...rest, name: playerName, adp: side === 'pro' ? n + 1.4 : null, side, ...(side === 'college' ? { isDevy: true, poolType: 'college' as const, school: rest.team } : { poolType: 'pro' as const }), order: i }
    })

  const nominationOrderIndex = order.findIndex((entry) => (sample.turn ? entry.rosterId === VIEWER : entry.slot === 3))
  const nominator = order[nominationOrderIndex]
  const onBlock = sample.turn ? null : pool.find((entry) => entry.side === (sample.full ?? 'pro'))!
  const nomination = onBlock
    ? { playerName: onBlock.name, position: onBlock.position, team: onBlock.team, playerId: onBlock.playerId, assetType: onBlock.side === 'college' ? collegeAsset : 'player' }
    : null
  const session: DraftSessionSnapshot = fx.snapshot
  const overall = picks.length + 1
  const seatSides = auctionSeatSidesView(sides, auctionBoardOf({ rounds, picks }), order.map((entry) => entry.rosterId), nominator.rosterId, nomination)
  Object.assign(session, {
    rounds,
    picks,
    ...(sample.league === 'c2c' ? { c2c: { enabled: true, collegeRounds } } : { devy: { enabled: true, devyRounds: collegeRounds } }),
    currentPick: { overall, round: Math.ceil(overall / teams), slot: nominator.slot, rosterId: nominator.rosterId, displayName: nominator.displayName, pickLabel: `${Math.ceil(overall / teams)}.${String(((overall - 1) % teams) + 1).padStart(2, '0')}` },
    auction: {
      ...session.auction!,
      budgets,
      ...(seatSides ? { seatSides } : {}),
      auctionState: {
        nominationOrderIndex,
        currentNomination: nomination,
        currentBid: nomination ? 18 : 0,
        currentBidderRosterId: nomination ? nominator.rosterId : null,
        bidTimerEndAt: nomination ? new Date(nowMs + 12_000).toISOString() : null,
        minNextBid: nomination ? 19 : 1,
      },
    },
  })

  const starters = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DST']
  Object.assign(fx.league, {
    'draft/pool': { entries: pool.map(({ side: _side, order: _order, ...entry }) => entry), sport: 'NFL', count: pool.length },
    // The queue holds both sides, so a full side's player is there to be passed over.
    'draft/queue': {
      leagueId: session.leagueId,
      queue: [pool[1], pool[25], pool[2]].map((entry) => ({ playerName: entry.name, position: entry.position, team: entry.team, playerId: entry.playerId })),
    },
    'roster-config': {
      starterSlots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DST: 1 },
      benchSlots: 6,
      taxiSlots: 0,
      devySlots: seats,
      orderedSlotLabels: [...starters, ...Array.from({ length: PRO_SPOTS - starters.length }, () => 'BN')],
    },
  })
}
