/**
 * Which side of a Devy or Campus to Canton league a player is on, as the draft room knows him: a pro, or a college
 * player. The rules about how many of each a team may win are the engine's (lib/live-draft-engine/auction/auctionSeatSides.ts)
 * and arrive worked out in the snapshot's `auction.seatSides`. Client-safe.
 */
import type { AuctionSide } from '@/lib/live-draft-engine/auction/auctionSeatSides'

/** A player in the pool, by the marks the pool's own College filter reads. */
export function poolPlayerSide(player: { poolType?: 'college' | 'pro' | null; isDevy?: boolean | null }): AuctionSide {
  return player.poolType === 'college' || (player.isDevy === true && player.poolType !== 'pro') ? 'college' : 'pro'
}

/**
 * Whether a drafted player is a college one. A snake draft's round says so. An auction has no rounds, so its pick
 * carries the side he was won on.
 */
export function pickIsCollege(
  pick: { round: number; assetType?: string | null },
  collegeRounds: readonly number[],
  draftType: string | null | undefined,
): boolean {
  if (collegeRounds.length === 0) return false
  if (draftType === 'auction' && pick.assetType) return pick.assetType === 'devy_pick' || pick.assetType === 'c2c_college'
  return collegeRounds.includes(pick.round)
}
