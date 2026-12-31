import { importedLineupTemplateSlots, parseProviderRosterPositions } from '@/lib/league/importedLineupTemplate'
import { allowedPositionsForSlot, normalizeToken } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { normalizePosition } from './positionNormalization'
import { canStartIn, type SeatPlayer } from './seatEligibility'
import { startingSeats } from './slotEligibility'
import { positionsForSport } from './sportSlotEligibility'

/** Is there a way to give every player a spot of his own? `takes[p]` lists the spots player `p` may fill. */
function everyoneSeated(takes: readonly (readonly number[])[], spots: number): boolean {
  const owner = Array<number>(spots).fill(-1)
  const place = (player: number, seen: Set<number>): boolean => {
    for (const spot of takes[player]!) {
      if (seen.has(spot)) continue
      seen.add(spot)
      if (owner[spot]! < 0 || place(owner[spot]!, seen)) {
        owner[spot] = player
        return true
      }
    }
    return false
  }
  return takes.every((_, player) => place(player, new Set()))
}

/**
 * Counted provider slots have no positional relationship to `starters` order.
 * Prove a replacement fits the entire lineup instead of guessing its exact seat.
 */
export function countedLineupReplacementIsLegal(args: {
  sport: string
  settings: unknown
  starterPositions: readonly (string | null)[]
  replacedIndex: number
  candidatePosition: string | null
}): boolean {
  const settings = args.settings && typeof args.settings === 'object' && !Array.isArray(args.settings)
    ? args.settings as Record<string, unknown> : {}
  if (!parseProviderRosterPositions(settings.roster_positions)?.pairs) return false
  const template = importedLineupTemplateSlots({ sport: args.sport, settings })
  if (!template) return false
  const seats = template.flatMap((slot) => Array.from({ length: slot.starterCount }, () =>
    slot.allowedPositions.map(normalizePosition).filter((position): position is string => Boolean(position))))
  if (seats.length !== args.starterPositions.length || args.replacedIndex < 0 || args.replacedIndex >= seats.length) return false
  const original = args.starterPositions.map(normalizePosition)
  const replacement = normalizePosition(args.candidatePosition)
  if (original.some((position) => !position) || !replacement) return false

  const canSeat = (positions: readonly (string | null)[]) =>
    everyoneSeated(positions.map((position) => seats.flatMap((seat, i) => (seat.includes(position!) ? [i] : []))), seats.length)
  if (!canSeat(original)) return false
  const next = [...original]
  next[args.replacedIndex] = replacement
  return canSeat(next)
}

/** For each player, the spots he may fill. The swap is legal, is not, or (null) cannot be told. */
function swapVerdict(now: readonly (readonly number[])[], replacedIndex: number, candidate: readonly number[], spots: number): boolean | null {
  const replaced = now[replacedIndex]
  if (!replaced) return null
  // A man who can fill every spot the other one can is always safe, whatever the rest of the lineup looks like.
  if (replaced.length > 0 && replaced.every((spot) => candidate.includes(spot))) return true
  if (!everyoneSeated(now, spots)) return null
  return everyoneSeated(now.map((own, i) => (i === replacedIndex ? candidate : own)), spots)
}

/**
 * May he take the other man's place in an AllFantasy lineup? These leagues store how many of each spot they start, and
 * the starters in no order, so nobody's exact spot is known. Whether the whole lineup is still legal is.
 *
 * The spots and who fills them are the lineup screen's own (`resolveRedraftRosterConfig`, `allowedPositionsForSlot`), a
 * commissioner's own spots included, so this never offers a change that screen would refuse for position.
 *
 * ⚠ NULL IS NOT NO. One starter listed at a position his spot does not take makes the lineup unreadable, and "nobody
 * on your bench can come in" must not be said for that.
 */
export function nativeLineupSwapIsLegal(args: {
  sport: string
  settings: unknown
  starterPositions: readonly (string | null)[]
  replacedIndex: number
  candidatePosition: string | null
}): boolean | null {
  const { sport, settings } = args
  if (!args.candidatePosition) return null
  const spots = [...resolveRedraftRosterConfig(sport, settings).starterCapacities].flatMap(([spot, count]) =>
    Array<string[]>(count).fill(allowedPositionsForSlot(sport, spot)))
  const takes = (position: string | null) => {
    // As written, and by the sport's usual names.
    const his = [...(position ?? '').split(/[\s/,|-]+/), ...positionsForSport(sport, position)].map(normalizeToken).filter(Boolean)
    return spots.flatMap((allowed, i) => (his.some((p) => allowed.includes(p)) ? [i] : []))
  }
  return swapVerdict(args.starterPositions.map(takes), args.replacedIndex, takes(args.candidatePosition), spots.length)
}

/**
 * The same question in a connected league that stores counts ("UTIL:5"), as Fantrax basketball does. Who fits is the
 * platform's own list for the player when the import kept one, else his position (`canStartIn`). Null when it cannot be told.
 */
export function importedLineupSwapIsLegal(args: {
  sport: string
  settings: unknown
  starters: readonly SeatPlayer[]
  replacedIndex: number
  candidate: SeatPlayer
}): boolean | null {
  const seats = startingSeats(args.settings, args.sport)
  if (!seats || !(args.candidate.position || args.candidate.eligibleSlots?.length)) return null
  const takes = (player: SeatPlayer) => seats.flatMap((seat, i) => (canStartIn(seat, player, args.sport) ? [i] : []))
  return swapVerdict(args.starters.map(takes), args.replacedIndex, takes(args.candidate), seats.length)
}
