/**
 * The two sides of a Devy or Campus to Canton startup AUCTION: pro spots and college seats.
 *
 * A snake draft keeps them apart by round (`draftRoundSide`, lib/draft-defaults/startupCollegeDraft.ts): each round takes
 * only pros or only college players. An auction has no rounds to go by, and it only counted a team's total spots, so in a
 * merged auction a football Devy team with 22 pro spots and 6 devy seats could win 28 pros, and every college player won
 * was filed as a pro.
 *
 * So the auction counts each side itself, against the seats of the roster the league saved. The engine
 * (./AuctionEngine.ts) refuses the nomination, the bid and the win that would put a team over either one, and everything
 * that nominates or bids for an absent manager reads the same counts, so it never offers a player the engine refuses.
 *
 * A pro auction of a two-draft startup is the same rule with no college seats, and a college one with no pro spots.
 *
 * Pure. The league and its players are read in ./auctionSeatSidesData.ts.
 */
import { startupDraftSeats, type RosterSlotCounts, type StartupDraftSeats } from '@/lib/draft/draftSettingsPolicy'
import { auctionKeeperSpotsByRoster } from '@/lib/keeper/auctionKeeperCost'
import { auctionRosterSlots, type AuctionRosterSlot } from './chimmyAuctionBidding'

export type AuctionSide = 'pro' | 'college'
export type AuctionCollegeAsset = 'devy_pick' | 'c2c_college'

export type AuctionSeatSides = {
  sport: string
  /** The most players a team may win on each side. Together never fewer than the auction's rounds, so it can always end. */
  limits: Record<AuctionSide, number>
  /** How a college player won here is filed: a devy right, or a C2C league's campus player. */
  collegeAsset: AuctionCollegeAsset
}

/**
 * Pure. `listed` is how many of the draft's rounds are college-only, `seats` the saved roster's two counts.
 *
 * The roster decides, not the round list: a commissioner who shortened the draft still cannot leave a team over its
 * active limit. Rounds past the roster's own (taxi spots counted as startup rounds) hold pros.
 */
export function auctionSideLimits(rounds: number, listed: number, seats: StartupDraftSeats | null): Record<AuctionSide, number> {
  if (listed === 0) return { pro: rounds, college: 0 }
  if (listed >= rounds) return { pro: 0, college: rounds }
  const college = Math.min(seats?.college ?? listed, rounds)
  return { pro: Math.max(Math.min(seats?.pro ?? 0, rounds), rounds - college), college }
}

export function auctionSideOf(player: { assetType?: string | null }): AuctionSide {
  return player.assetType === 'devy_pick' || player.assetType === 'c2c_college' ? 'college' : 'pro'
}

/** What the counts are taken from: the auction's length, its sales, and the spots its keepers (pros) already fill. */
export type AuctionBoard = {
  rounds: number
  picks: ReadonlyArray<{ rosterId: string; playerName: string; assetType?: string | null }>
  keeperSpots: Readonly<Record<string, number>>
}

export function auctionBoardOf(session: { rounds: number; picks: AuctionBoard['picks']; keeperConfig?: unknown; draftModeLabel?: string | null }): AuctionBoard {
  return { rounds: session.rounds, picks: session.picks, keeperSpots: auctionKeeperSpotsByRoster(session) }
}

/** How many more players a team may win on each side, and in all. */
export function auctionSideRoom(sides: AuctionSeatSides, board: AuctionBoard, rosterId: string): Record<AuctionSide | 'total', number> {
  const own = board.picks.filter((pick) => pick.rosterId === rosterId && pick.playerName.trim())
  const college = own.filter((pick) => auctionSideOf(pick) === 'college').length
  const pro = own.length - college + (board.keeperSpots[rosterId] ?? 0)
  const total = Math.max(0, board.rounds - pro - college)
  const left = (limit: number, have: number) => Math.min(total, Math.max(0, limit - have))
  return { pro: left(sides.limits.pro, pro), college: left(sides.limits.college, college), total }
}

/** Why a team may not win a player of this side, or null when it may. `team`: its name, when somebody else enters the sale. */
export function auctionSideRefusal(sides: AuctionSeatSides, side: AuctionSide, room: number, team?: string): string | null {
  if (sides.limits[side] === 0) return side === 'college' ? 'This auction is for pro players only.' : 'This auction is for college players only.'
  if (room > 0) return null
  return `${team ? `${team}'s` : 'Your'} ${side === 'college' ? 'college seats' : 'pro spots'} are full.`
}

/** Why a side may not be put up: the auction never takes it, the nominator is full there, or every team is. */
export type AuctionNominationBlock = 'closed' | 'own_full' | 'all_full'

/**
 * Whether the team on the clock may put up a player of this side now, and if not, why.
 *
 * A nomination opens with the nominator's own bid, so a team that can still buy names a player it could keep. A team with
 * nothing left to buy still takes its turn, for a side some other team has room on: a lot nobody may win stalls the room.
 */
export function auctionNominationBlock(
  sides: AuctionSeatSides,
  board: AuctionBoard,
  rosterIds: readonly string[],
  nominatorRosterId: string,
  side: AuctionSide,
): AuctionNominationBlock | null {
  if (sides.limits[side] === 0) return 'closed'
  const own = auctionSideRoom(sides, board, nominatorRosterId)
  if (own[side] > 0) return null
  if (own.total > 0) return 'own_full'
  return rosterIds.some((id) => auctionSideRoom(sides, board, id)[side] > 0) ? null : 'all_full'
}

/** The same, as the sentence the engine refuses with, or null when the player may be put up. */
export function auctionNominationRefusal(
  sides: AuctionSeatSides,
  board: AuctionBoard,
  rosterIds: readonly string[],
  nominatorRosterId: string,
  side: AuctionSide,
): string | null {
  const block = auctionNominationBlock(sides, board, rosterIds, nominatorRosterId, side)
  if (!block) return null
  const refusal = auctionSideRefusal(sides, side, 0)
  if (block === 'closed') return refusal
  const instead = side === 'college' ? 'Nominate a pro player.' : 'Nominate a college player.'
  if (block === 'own_full') return `${refusal} ${instead}`
  return `${side === 'college' ? 'Every college seat is full.' : 'Every pro spot is full.'} ${instead}`
}

/**
 * The side a team fills next when nobody is there to choose: its pro spots first, the order a merged snake draft runs
 * its rounds in, then its college seats. Null when it has nothing left to fill.
 */
export function nextAuctionSide(room: Record<AuctionSide | 'total', number>): AuctionSide | null {
  if (room.total <= 0) return null
  if (room.pro > 0 && room.total > room.college) return 'pro'
  return room.college > 0 ? 'college' : room.pro > 0 ? 'pro' : null
}

/**
 * The sides a team may put up now, the one to put up first at the front: the side it fills next, or for a team that is
 * done, the side the team with the most left to buy fills next.
 */
export function auctionSidesToNominate(sides: AuctionSeatSides, board: AuctionBoard, rosterIds: readonly string[], nominatorRosterId: string): AuctionSide[] {
  const room = (id: string) => auctionSideRoom(sides, board, id)
  const buyer = room(nominatorRosterId).total > 0 ? nominatorRosterId : [...rosterIds].sort((a, b) => room(b).total - room(a).total)[0]
  const first = buyer ? nextAuctionSide(room(buyer)) : null
  return (['pro', 'college'] as const)
    .filter((side) => !auctionNominationRefusal(sides, board, rosterIds, nominatorRosterId, side))
    .sort((a, b) => Number(b === first) - Number(a === first))
}

/** What the draft room shows of these rules, worked out here so the room keeps no second copy of them. */
export type AuctionSeatSidesView = {
  /** How many more players each team may win on each side, and the side it fills next (null when it is done). */
  teams: Record<string, Record<AuctionSide, number> & { next: AuctionSide | null }>
  /** The side of the player on the block. Null when nobody is, or when he was put up before the engine saved his side. */
  lot: AuctionSide | null
  /** Why the team whose turn it is may not put up a player of this side, or null when it may. */
  nominate: Record<AuctionSide, AuctionNominationBlock | null>
}

/** Null unless the auction fills BOTH sides: one that takes only pros, or only college players, has nothing to tell apart. */
export function auctionSeatSidesView(
  sides: AuctionSeatSides | null,
  board: AuctionBoard,
  rosterIds: readonly string[],
  nominatorRosterId: string,
  lot: { assetType?: string | null } | null,
): AuctionSeatSidesView | null {
  if (!sides || sides.limits.pro === 0 || sides.limits.college === 0) return null
  const block = (side: AuctionSide) => auctionNominationBlock(sides, board, rosterIds, nominatorRosterId, side)
  return {
    teams: Object.fromEntries(rosterIds.map((id) => {
      const room = auctionSideRoom(sides, board, id)
      return [id, { pro: room.pro, college: room.college, next: nextAuctionSide(room) }]
    })),
    lot: lot?.assetType ? auctionSideOf(lot) : null,
    nominate: { pro: block('pro'), college: block('college') },
  }
}

/** The players of the first of these sides that has any left: a side with nobody to offer gives way to the other. */
export function auctionPlayersToOffer<T extends { assetType?: string | null }>(order: readonly AuctionSide[], pool: readonly T[]): T[] {
  return order.map((side) => pool.filter((player) => auctionSideOf(player) === side)).find((players) => players.length > 0) ?? []
}

/**
 * The room's market in the order it will be bought, for the price model: as many pros as the room still needs, then the
 * college players, then the pros nobody has a spot for. College players are not on the pro market's list.
 */
export function auctionMarketOrder<T extends { assetType?: string | null }>(sides: AuctionSeatSides, board: AuctionBoard, rosterIds: readonly string[], pool: readonly T[]): T[] {
  const pros = pool.filter((player) => auctionSideOf(player) === 'pro')
  const needed = [...new Set(rosterIds)].reduce((n, id) => n + auctionSideRoom(sides, board, id).pro, 0)
  return [...pros.slice(0, needed), ...pool.filter((player) => auctionSideOf(player) === 'college'), ...pros.slice(needed)]
}

/** The roster seats a won player can take, by side. A devy seat, or a campus row that lists no positions, takes anyone. */
export function auctionSlotsBySide(slots: ReadonlyArray<RosterSlotCounts & { allowedPositions?: readonly string[] | null }>): Record<AuctionSide, AuctionRosterSlot[]> {
  // By the count each team is held to, so the seats a side is priced for are the seats it has.
  const isCollege = (slot: RosterSlotCounts) => startupDraftSeats([slot]).college > 0
  const college = slots.filter(isCollege)
  return {
    pro: auctionRosterSlots(slots.filter((slot) => !isCollege(slot))),
    college: college.flatMap((slot) => {
      const lineup = slot.allowedPositions?.length ? auctionRosterSlots([slot]) : []
      if (lineup.length > 0) return lineup
      const count = Math.max(slot.devyCount ?? 0, slot.starterCount ?? 0, slot.benchCount ?? 0)
      return count > 0 ? [{ allowedPositions: ['*'], count, starter: false }] : []
    }),
  }
}
