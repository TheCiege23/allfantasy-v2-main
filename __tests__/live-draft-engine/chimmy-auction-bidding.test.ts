/**
 * How a Chimmy team bids and nominates in an auction draft: a pure decision from the player's price in
 * the room, the team's budget and open spots, the league's roster, and the team's manager identity.
 */
import { describe, expect, it } from 'vitest'

import {
  auctionRosterSlots,
  auctionTemperament,
  bidCeiling,
  chooseChimmyNomination,
  decideChimmyBid,
  marketTier,
  maxLegalBid,
  planChimmyBidRound,
  positionTokens,
  rosterRoomFor,
  type AuctionLot,
  type AuctionRosterSlot,
  type ChimmyAuctionTeam,
} from '@/lib/live-draft-engine/auction/chimmyAuctionBidding'
import { MANAGER_PERSONALITY_OPTIONS, resolveManagerProfile } from '@/lib/inactive-manager/managerProfile'
import type { AutopilotStyle } from '@/lib/inactive-manager/inactiveManagerMode'
import type { NpcDraftPersonalityId } from '@/lib/live-draft-engine/npcDraftPersonalityTypes'
import { getRosterDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'
import { SUPPORTED_SPORTS } from '@/lib/sport-scope'
import type { SportType } from '@/lib/multi-sport/sport-types'

/** The sport's default roster as the seats a draft fills. */
function slotsFor(sport: SportType): AuctionRosterSlot[] {
  const defaults = getRosterDefaults(sport)
  const flex = new Map(defaults.flex_definitions.map((d) => [d.slotName, d.allowedPositions]))
  const starters = Object.entries(defaults.starter_slots).map(([slotName, count]) => ({
    allowedPositions: [...(flex.get(slotName) ?? [slotName])],
    starterCount: count,
  }))
  const everyone = [...new Set(starters.flatMap((s) => s.allowedPositions))]
  return auctionRosterSlots([...starters, { allowedPositions: everyone, benchCount: defaults.bench_slots }])
}

const NFL = slotsFor('NFL')

function team(personality: NpcDraftPersonalityId, over: Partial<ChimmyAuctionTeam> = {}, style: AutopilotStyle = 'dynasty_owner'): ChimmyAuctionTeam {
  return {
    rosterId: `r-${personality}`,
    budget: 200,
    openSpots: 15,
    ownPositions: [],
    profile: resolveManagerProfile({ rosterId: 'r', style, savedPersonality: personality }),
    enabled: true,
    ...over,
  }
}

const star: AuctionLot = { playerName: 'Star Back', position: 'RB', value: 50, tier: 'star' }
const core: AuctionLot = { playerName: 'Solid Receiver', position: 'WR', value: 20, tier: 'core' }

const decide = (t: ChimmyAuctionTeam, lot: AuctionLot, currentBid: number, holder: string | null = 'human', slots = NFL) =>
  decideChimmyBid({ team: t, lot, slots, currentBid, currentBidderRosterId: holder, minNextBid: currentBid > 0 ? currentBid + 1 : 1, minBid: 1 })

describe('the ceiling', () => {
  it('a team raises up to its ceiling and never past it', () => {
    const t = team('BALANCED')
    const ceiling = bidCeiling({ team: t, lot: star, slots: NFL, minBid: 1 })
    expect(ceiling).toBeGreaterThan(1)
    expect(decide(t, star, ceiling - 1)).toEqual({ action: 'bid', amount: ceiling, ceiling })
    expect(decide(t, star, ceiling)).toEqual({ action: 'pass', reason: 'over_ceiling', ceiling })
    expect(decide(t, star, 500)).toMatchObject({ action: 'pass' })
  })

  it('every personality has a finite ceiling of at most 1.5 times the price', () => {
    for (const { id } of MANAGER_PERSONALITY_OPTIONS) {
      for (const style of ['win_now', 'dynasty_owner', 'rebuild'] as const) {
        const ceiling = bidCeiling({ team: team(id, {}, style), lot: star, slots: NFL, minBid: 1 })
        expect(ceiling, `${id}/${style}`).toBeLessThanOrEqual(75)
      }
    }
  })

  it('two personalities give different ceilings for the same player', () => {
    const bold = bidCeiling({ team: team('UPSIDE_SWINGER', {}, 'win_now'), lot: star, slots: NFL, minBid: 1 })
    const balanced = bidCeiling({ team: team('BALANCED'), lot: star, slots: NFL, minBid: 1 })
    const hunter = bidCeiling({ team: team('ADP_VALUE_HUNTER'), lot: star, slots: NFL, minBid: 1 })
    expect(bold).toBeGreaterThan(star.value) // pays above the room's price for a star
    expect(hunter).toBeLessThan(star.value) // stops below it
    expect(bold).toBeGreaterThan(balanced)
    expect(balanced).toBeGreaterThan(hunter)
  })

  it('a position the personality favours is worth more to it, and one it avoids less', () => {
    const qb: AuctionLot = { playerName: 'Top Passer', position: 'QB', value: 30, tier: 'core' }
    const elite = bidCeiling({ team: team('ELITE_QB'), lot: qb, slots: NFL, minBid: 1 })
    const late = bidCeiling({ team: team('LATE_QB'), lot: qb, slots: NFL, minBid: 1 })
    expect(elite).toBeGreaterThan(late)
  })

  it('a risk-averse identity spreads its budget: no single player takes most of it', () => {
    const huge: AuctionLot = { playerName: 'Best Player', position: 'RB', value: 120, tier: 'star' }
    const safe = bidCeiling({ team: team('INJURY_AVOIDANT'), lot: huge, slots: NFL, minBid: 1 })
    const swinger = bidCeiling({ team: team('UPSIDE_SWINGER'), lot: huge, slots: NFL, minBid: 1 })
    expect(safe).toBeLessThanOrEqual(Math.floor(186 * 0.2))
    expect(swinger).toBeGreaterThan(safe * 2)
  })

  it('a contrarian identity pays more than the room for depth players and less for stars', () => {
    const sleeper: AuctionLot = { playerName: 'Late Flyer', position: 'WR', value: 10, tier: 'depth' }
    const wild = team('CONTRARIAN_CHAOS')
    const balanced = team('BALANCED')
    expect(bidCeiling({ team: wild, lot: sleeper, slots: NFL, minBid: 1 })).toBeGreaterThan(bidCeiling({ team: balanced, lot: sleeper, slots: NFL, minBid: 1 }))
    expect(auctionTemperament(wild.profile).starFactor).toBeLessThan(auctionTemperament(balanced.profile).starFactor)
  })
})

describe('the budget reserve', () => {
  it('keeps the minimum bid for every other empty roster spot', () => {
    expect(maxLegalBid(20, 10, 1)).toBe(11)
    expect(maxLegalBid(10, 10, 1)).toBe(1)
    expect(maxLegalBid(9, 10, 1)).toBe(0)
    const t = team('UPSIDE_SWINGER', { budget: 20, openSpots: 10 }, 'win_now')
    expect(bidCeiling({ team: t, lot: star, slots: NFL, minBid: 1 })).toBeLessThanOrEqual(11)
    expect(decide(t, star, 11)).toMatchObject({ action: 'pass', reason: 'no_budget' })
    const bid = decide(t, star, 5)
    expect(bid.action === 'bid' && bid.amount <= 11).toBe(true)
  })

  it('a league minimum above $1 is reserved too', () => {
    expect(maxLegalBid(30, 5, 3)).toBe(18)
    const t = team('BALANCED', { budget: 30, openSpots: 5 })
    expect(bidCeiling({ team: t, lot: star, slots: NFL, minBid: 3 })).toBeLessThanOrEqual(18)
  })

  it('a full roster, or a team with no money, does not bid', () => {
    expect(decide(team('BALANCED', { openSpots: 0 }), star, 1)).toMatchObject({ action: 'pass', reason: 'roster_full' })
    expect(decide(team('BALANCED', { budget: 0 }), star, 1)).toMatchObject({ action: 'pass', reason: 'no_budget' })
  })
})

describe('roster need', () => {
  it('pays more for an open starting spot than for bench depth', () => {
    const empty = team('BALANCED')
    const stocked = team('BALANCED', { ownPositions: ['WR', 'WR', 'WR'] }) // WR, WR and the flex are taken
    expect(rosterRoomFor('WR', NFL, empty.ownPositions)).toBe('starter')
    expect(rosterRoomFor('WR', NFL, stocked.ownPositions)).toBe('bench')
    expect(bidCeiling({ team: empty, lot: core, slots: NFL, minBid: 1 })).toBeGreaterThan(bidCeiling({ team: stocked, lot: core, slots: NFL, minBid: 1 }))
  })

  it('never bids on a position the roster cannot hold', () => {
    const slots: AuctionRosterSlot[] = [
      { allowedPositions: ['QB'], count: 1, starter: true },
      { allowedPositions: ['RB'], count: 2, starter: true },
    ]
    const t = team('RB_HEAVY', { ownPositions: ['RB', 'RB'], openSpots: 1 })
    expect(rosterRoomFor('RB', slots, t.ownPositions)).toBe('none')
    expect(decide(t, star, 1, 'human', slots)).toMatchObject({ action: 'pass', reason: 'position_full' })
    expect(bidCeiling({ team: t, lot: star, slots, minBid: 1 })).toBe(0)
    // A position the league does not roster at all.
    expect(rosterRoomFor('K', slots, [])).toBe('none')
    // The quarterback seat is still open.
    expect(rosterRoomFor('QB', slots, t.ownPositions)).toBe('starter')
  })

  it('with no roster to read, it does not bid', () => {
    expect(decide(team('BALANCED'), star, 1, 'human', [])).toMatchObject({ action: 'pass', reason: 'position_full' })
  })

  it('reads two-position players and team-defense spellings', () => {
    expect(positionTokens('SP/RP')).toEqual(['SP', 'RP'])
    expect(positionTokens('D/ST')).toEqual(['DST'])
    expect(positionTokens(' pg ')).toEqual(['PG'])
  })
})

describe('each sport’s positions', () => {
  const samples: Record<string, string[]> = {
    NFL: ['QB', 'RB', 'WR', 'TE', 'K', 'D/ST'],
    NCAAF: ['QB', 'RB', 'WR', 'TE', 'K'],
    NBA: ['PG', 'SG', 'SF', 'PF', 'C'],
    NCAAB: ['G', 'F', 'C'],
    MLB: ['C', '1B', '2B', '3B', 'SS', 'OF', 'SP', 'RP', 'SP/RP'],
    NHL: ['C', 'LW', 'RW', 'D', 'G'],
    SOCCER: ['GKP', 'DEF', 'MID', 'FWD'],
  }

  it('covers all seven sports', () => {
    expect([...SUPPORTED_SPORTS].sort()).toEqual(Object.keys(samples).sort())
  })

  for (const sport of Object.keys(samples) as SportType[]) {
    it(`${sport}: bids for an open starting spot at every position, and stops when the roster is full`, () => {
      const slots = slotsFor(sport)
      const capacity = slots.reduce((n, s) => n + s.count, 0)
      for (const position of samples[sport]!) {
        const lot: AuctionLot = { playerName: `${sport} ${position}`, position, value: 20, tier: 'core' }
        expect(rosterRoomFor(position, slots, []), `${sport} ${position}`).toBe('starter')
        expect(decide(team('BALANCED'), lot, 1, 'human', slots), `${sport} ${position}`).toMatchObject({ action: 'bid', amount: 2 })
        // Other sports' positions are not bid on.
        expect(decide(team('BALANCED'), { ...lot, position: 'XYZ' }, 1, 'human', slots)).toMatchObject({ action: 'pass', reason: 'position_full' })

        // Fill the roster with this one position until it can hold no more of it.
        const held: string[] = []
        while (rosterRoomFor(position, slots, held) !== 'none' && held.length < capacity) held.push(position)
        if (held.length < capacity) {
          expect(decide(team('BALANCED', { ownPositions: held }), lot, 1, 'human', slots), `${sport} ${position} full`).toMatchObject({ action: 'pass', reason: 'position_full' })
        }
      }
    })
  }

  it('a soccer team with its goalkeeper seat and bench full takes no second goalkeeper', () => {
    const slots = slotsFor('SOCCER')
    const bench = slots.find((s) => !s.starter)!.count
    const held = ['GKP', ...Array.from({ length: bench }, () => 'GKP')]
    expect(rosterRoomFor('GKP', slots, held)).toBe('none')
    expect(rosterRoomFor('FWD', slots, held)).toBe('starter')
  })
})

describe('guards', () => {
  it('the team holding the high bid does not raise itself', () => {
    const t = team('UPSIDE_SWINGER', {}, 'win_now')
    expect(decide(t, star, 5, t.rosterId)).toMatchObject({ action: 'pass', reason: 'holds_high_bid' })
  })

  it('a switched-off team does nothing', () => {
    const t = team('UPSIDE_SWINGER', { enabled: false }, 'win_now')
    expect(decide(t, star, 1)).toMatchObject({ action: 'pass', reason: 'off', ceiling: 0 })
    expect(bidCeiling({ team: t, lot: star, slots: NFL, minBid: 1 })).toBe(0)
    expect(planChimmyBidRound({ teams: [t], lot: star, slots: NFL, currentBid: 1, currentBidderRosterId: 'human', minBid: 1, minIncrement: 1 })).toEqual([])
  })

  it('a player already drafted, kept or rostered is never bid on', () => {
    const taken = { ...star, unavailable: true }
    expect(decide(team('BALANCED'), taken, 1)).toMatchObject({ action: 'pass', reason: 'unavailable' })
    expect(planChimmyBidRound({ teams: [team('BALANCED'), team('RB_HEAVY')], lot: taken, slots: NFL, currentBid: 1, currentBidderRosterId: null, minBid: 1, minIncrement: 1 })).toEqual([])
  })

  it('one bid per team per round, and the round ends with the highest ceiling holding the bid', () => {
    const teams = [team('UPSIDE_SWINGER', {}, 'win_now'), team('ADP_VALUE_HUNTER'), team('BALANCED')]
    const bids = planChimmyBidRound({ teams, lot: star, slots: NFL, currentBid: 1, currentBidderRosterId: 'human', minBid: 1, minIncrement: 1 })
    expect(new Set(bids.map((b) => b.rosterId)).size).toBe(bids.length)
    expect(bids.length).toBeLessThanOrEqual(teams.length)
    for (let i = 1; i < bids.length; i++) expect(bids[i]!.amount).toBeGreaterThan(bids[i - 1]!.amount)
    for (const bid of bids) expect(bid.amount).toBeLessThanOrEqual(bid.ceiling)
    expect(bids.at(-1)!.rosterId).toBe('r-UPSIDE_SWINGER')
  })

  it('two Chimmy teams stop at the lower ceiling instead of bidding each other up forever', () => {
    const a = team('BALANCED', { rosterId: 'a' })
    const b = team('RB_HEAVY', { rosterId: 'b' })
    const ceilings = { a: bidCeiling({ team: a, lot: star, slots: NFL, minBid: 1 }), b: bidCeiling({ team: b, lot: star, slots: NFL, minBid: 1 }) }
    let currentBid = 1
    let holder: string | null = 'human'
    let rounds = 0
    for (; rounds < 500; rounds++) {
      const bids = planChimmyBidRound({ teams: [a, b], lot: star, slots: NFL, currentBid, currentBidderRosterId: holder, minBid: 1, minIncrement: 1 })
      if (bids.length === 0) break
      currentBid = bids.at(-1)!.amount
      holder = bids.at(-1)!.rosterId
    }
    expect(rounds).toBeLessThan(500)
    expect(holder).toBe(ceilings.b > ceilings.a ? 'b' : 'a')
    expect(currentBid).toBeLessThanOrEqual(Math.min(ceilings.a, ceilings.b) + 1)
    expect(currentBid).toBeLessThanOrEqual(Math.max(ceilings.a, ceilings.b))
  })

  it('the same room always gives the same answer', () => {
    const args = { teams: [team('CONTRARIAN_CHAOS'), team('FLOOR_SAFE')], lot: core, slots: NFL, currentBid: 3, currentBidderRosterId: 'human', minBid: 1, minIncrement: 1 }
    expect(planChimmyBidRound(args)).toEqual(planChimmyBidRound(args))
  })
})

describe('how a personality bids', () => {
  it('a bold or win-now identity opens big; a patient one raises by the minimum', () => {
    const bold = decide(team('UPSIDE_SWINGER'), star, 1)
    const winNow = decide(team('BALANCED', {}, 'win_now'), star, 1)
    const patient = decide(team('ADP_VALUE_HUNTER', {}, 'win_now'), star, 1)
    const steady = decide(team('BALANCED'), star, 1)
    expect(bold.action === 'bid' && bold.amount).toBeGreaterThan(20)
    expect(winNow.action === 'bid' && winNow.amount).toBeGreaterThan(20)
    expect(patient).toMatchObject({ action: 'bid', amount: 2 })
    expect(steady).toMatchObject({ action: 'bid', amount: 2 })
  })

  it('win-now pays more for a star than a rebuild does, with the same personality', () => {
    const now = bidCeiling({ team: team('BALANCED', {}, 'win_now'), lot: star, slots: NFL, minBid: 1 })
    const later = bidCeiling({ team: team('BALANCED', {}, 'rebuild'), lot: star, slots: NFL, minBid: 1 })
    expect(now).toBeGreaterThan(later)
  })

  it('tiers the market by team count', () => {
    expect(marketTier(0, 12)).toBe('star')
    expect(marketTier(11, 12)).toBe('star')
    expect(marketTier(12, 12)).toBe('core')
    expect(marketTier(48, 12)).toBe('depth')
    expect(marketTier(null, 12)).toBe('depth')
  })
})

describe('nomination', () => {
  const candidates = [
    { player: 'Star Back', position: 'RB', value: 50, tier: 'star' as const },
    { player: 'Star Receiver', position: 'WR', value: 45, tier: 'star' as const },
    { player: 'Top Passer', position: 'QB', value: 30, tier: 'core' as const },
    { player: 'Late Flyer', position: 'WR', value: 6, tier: 'depth' as const },
  ]
  const nominate = (t: ChimmyAuctionTeam, list = candidates) => chooseChimmyNomination({ team: t, candidates: list, slots: NFL, minBid: 1 })

  it('a bold identity names the player it wants most', () => {
    expect(nominate(team('WR_HEAVY', {}, 'win_now'))).toEqual({ player: 'Star Receiver', style: 'target' })
    expect(nominate(team('RB_HEAVY', {}, 'win_now'))).toEqual({ player: 'Star Back', style: 'target' })
  })

  it('a patient identity names an expensive player it has no starting spot for', () => {
    const t = team('ADP_VALUE_HUNTER', { ownPositions: ['RB', 'RB', 'RB'] }) // both RB seats and the flex
    expect(nominate(t)).toEqual({ player: 'Star Back', style: 'drain' })
    // With every position still open it nominates for need.
    expect(nominate(team('ADP_VALUE_HUNTER'))).toEqual({ player: 'Star Back', style: 'need' })
  })

  it('the wildcard looks past the stars', () => {
    expect(nominate(team('CONTRARIAN_CHAOS'))).toEqual({ player: 'Late Flyer', style: 'sleeper' })
  })

  it('everyone else fills an open starting spot, not just the first by ADP', () => {
    const t = team('BALANCED', { ownPositions: ['RB', 'RB', 'WR', 'WR', 'WR', 'TE'] }) // RB, WR, TE and the flex are full
    expect(nominate(t)).toEqual({ player: 'Top Passer', style: 'need' })
  })

  it('never names a player the roster cannot hold while another is available', () => {
    const slots: AuctionRosterSlot[] = [
      { allowedPositions: ['QB'], count: 1, starter: true },
      { allowedPositions: ['RB'], count: 1, starter: true },
    ]
    for (const { id } of MANAGER_PERSONALITY_OPTIONS) {
      const chosen = chooseChimmyNomination({ team: team(id, { ownPositions: ['RB'], openSpots: 1 }), candidates, slots, minBid: 1 })
      expect(chosen?.player, id).toBe('Top Passer')
    }
  })

  it('a team that cannot win a player names the one the room pays most for', () => {
    expect(nominate(team('BALANCED', { openSpots: 0 }))).toEqual({ player: 'Star Back', style: 'drain' })
    expect(nominate(team('BALANCED'), [])).toBeNull()
  })
})
