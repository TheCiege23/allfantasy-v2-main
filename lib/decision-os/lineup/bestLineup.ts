import { hasStarted } from '@/lib/core-app/lineupDecision'
import { computeOptimalLineup, type LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { BENCH_SWAP_POINTS } from '@/lib/core-app/rosterSlots'
import { canStartIn } from '@/lib/core-app/seatEligibility'
import { isFootball } from '@/lib/core-app/slotEligibility'
import type { LineupPlayer, LineupSlot } from '@/lib/core-app/myTeam'

/**
 * The whole-lineup answer to "what is my best lineup this week?" — recommendation only.
 *
 * ⚠ WHY THIS EXISTS BESIDE THE BENCH CHECK. The bench check compares one bench player against one
 * starter at a time. Adding those gains up overstates the week: the same bench player can be the
 * best answer at two slots, and a FLEX shuffle can open a better swap than any single pair shows.
 * This runs the exact optimizer (`computeOptimalLineup`, the one Max PF uses) over every open seat at
 * once, so each player is counted once and the total is the real best total.
 *
 * Same guards as the bench check, on purpose:
 *   · `afProjectedPoints` only — the league's own scoring, never the generic PPR line;
 *   · a player on bye, ruled OUT, or on no NFL club (`noTeam`) is a guaranteed 0, the one honest zero;
 *   · an UNPRICED open starter ends it (null is not zero, and the total would be a guess), unless nobody else's seat
 *     depends on his: see `keepsHisSeat`;
 *   · a player whose game has kicked off is LOCKED: his seat and he are left out of the question;
 *   · eligibility comes from the league's own seats (`canStartIn`).
 *
 * Pure: slots, bench and a clock in, an answer out. AllFantasy never sets the lineup.
 */

export type LineupOptimizerChange = {
  /** Optional on previously saved recommendations. */
  inId?: string
  outId?: string | null
  slotIndex: number
  slotLabel: string
  /** Who sits there now; null for an empty seat. */
  outName: string | null
  outProjected: number | null
  inName: string
  /** Null when he has no projection: a kicker or defense offered for a spot that is certain to score nothing. */
  inProjected: number | null
}

/** What this reads about a player and a seat. My Team's rows have all of it; so does the home's. */
export type OptimizerPlayer = Pick<LineupPlayer,
  'sleeperId' | 'name' | 'position' | 'eligibleSlots' | 'afProjectedPoints' | 'onBye' | 'ruledOut' | 'noTeam' | 'injuryStatus' | 'kickoff' | 'gameDay' | 'noGamePeriod'>
export type OptimizerSeat = Pick<LineupSlot, 'slotLabel' | 'empty'> & { player: OptimizerPlayer | null }

/** `noProjection` names the players in this lineup the totals leave out. Absent when they cover everyone. */
export type LineupOptimization = { noProjection?: string[] } & (
  | { state: 'optimal'; currentTotal: number; lockedSeats: number }
  | {
      state: 'improve'
      currentTotal: number
      bestTotal: number
      gain: number
      /** `swap` when the gain clears BENCH_SWAP_POINTS; `close` when it sits inside projection noise. */
      verdict: 'swap' | 'close'
      changes: LineupOptimizerChange[]
      lockedSeats: number
    }
)

/** A gain below this is rounding, not a lineup change. */
const NO_CHANGE_EPSILON = 0.05

const certainZero = (p: OptimizerPlayer) => Boolean(p.onBye || p.ruledOut || p.noTeam)

export function lineupPoints(p: OptimizerPlayer): number | null {
  if (certainZero(p)) return 0
  return Number.isFinite(p.afProjectedPoints) ? p.afProjectedPoints : null
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Positions with a spot of their own, which no flex spot takes. Most have no projection anywhere, so none is no warning. */
function isSpecialist(p: OptimizerPlayer, sport: string | null | undefined): boolean {
  const position = (p.position ?? '').trim().toUpperCase()
  const league = (sport ?? 'NFL').toUpperCase()
  if (isFootball(sport)) return ['K', 'PK', 'DEF', 'DST', 'D/ST'].includes(position)
  return league === 'NHL' ? position === 'G' : league === 'SOCCER' ? ['GK', 'G'].includes(position) : false
}

/** Free to start: healthy enough, and his game is still to come. He may or may not have a projection. */
export function canStillPlay(p: OptimizerPlayer, now: number): boolean {
  return lineupPoints(p) !== 0 && !p.noGamePeriod && !hasStarted(p, now) && !/doubt/i.test(p.injuryStatus ?? '')
}

/**
 * May a starter with no projection simply keep his seat while the rest of the lineup is solved?
 *
 * Seen live on 2027-01-01: a team defense with no projection switched off the whole answer, so two running backs who
 * were out stayed in and nobody on the bench was named. Who plays defense changes nothing for any other seat.
 *
 * So yes when his seat stands alone: neither he nor anyone else who could take it can start in another kind of seat.
 * Then the other seats have the same best answer whatever he scores. A receiver in a league with a flex never passes.
 * For a position that normally is projected, also only when nobody with a projection is waiting for his seat: that
 * would be a choice we cannot make, and it is still refused.
 */
function keepsHisSeat(seat: number, starters: readonly OptimizerSeat[], bench: readonly OptimizerPlayer[], sport: string | null | undefined, now: number): boolean {
  const him = starters[seat]!.player!
  const label = (i: number) => starters[i]!.slotLabel.trim().toUpperCase()
  const free = starters.flatMap((s, i) => (s.player && hasStarted(s.player, now) ? [] : [i]))
  const fits = (p: OptimizerPlayer) => canStartIn(starters[seat]!.slotLabel, p, sport)
  const waiting = bench.filter((p) => !hasStarted(p, now) && fits(p))
  const others = free.flatMap((i) => (i !== seat && starters[i]!.player && fits(starters[i]!.player!) ? [starters[i]!.player!] : []))
  const elsewhere = (p: OptimizerPlayer) => free.some((i) => label(i) !== label(seat) && canStartIn(starters[i]!.slotLabel, p, sport))
  return ![him, ...waiting, ...others].some(elsewhere) && (isSpecialist(him, sport) || !waiting.some((p) => (lineupPoints(p) ?? 0) > 0))
}

/** The starter whose missing projection leaves the whole lineup without an answer. Null when none does. */
export function projectionBlocker(starters: readonly OptimizerSeat[], bench: readonly OptimizerPlayer[], sport: string | null | undefined, now: number): OptimizerPlayer | null {
  const unpriced = starters.flatMap((s, i) => (s.player && !hasStarted(s.player, now) && lineupPoints(s.player) == null ? [i] : []))
  const blocking = unpriced.find((i) => !keepsHisSeat(i, starters, bench, sport, now))
  return blocking == null ? null : starters[blocking]!.player
}

export function optimizeLineup(args: {
  starters: readonly OptimizerSeat[]
  bench: readonly OptimizerPlayer[]
  sport?: string | null
  bestBall?: boolean
  now?: Date
  canStart?: (player: OptimizerPlayer) => boolean
}): LineupOptimization | null {
  const { starters, bench, sport } = args
  if (args.bestBall || starters.length === 0) return null
  const at = (args.now ?? new Date()).getTime()
  const locked = (p: OptimizerPlayer) => hasStarted(p, at)

  // A duplicate ID could otherwise appear in a locked seat and an open seat together.
  const roster = [...starters.flatMap(s => s.player ? [s.player] : []), ...bench]
  if (new Set(roster.map(p => p.sleeperId)).size !== roster.length || roster.some(p => !p.sleeperId)) return null
  const open: number[] = []
  const kept: string[] = []
  let lockedSeats = 0
  for (let i = 0; i < starters.length; i += 1) {
    const slot = starters[i]
    // A filled seat we could not resolve is our identity gap, not a hole — no honest total exists.
    if (!slot.empty && !slot.player) return null
    if (slot.player && locked(slot.player)) {
      lockedSeats += 1
      continue
    }
    if (slot.player && lineupPoints(slot.player) == null) {
      if (!keepsHisSeat(i, starters, bench, sport, at)) return null
      kept.push(slot.player.name)
      continue
    }
    open.push(i)
  }
  if (open.length === 0) return null

  type Candidate = { id: string; player: OptimizerPlayer; value: number }
  const pool = new Map<string, Candidate>()
  const add = (p: OptimizerPlayer) => {
    const value = lineupPoints(p)
    // A bench player on no NFL club is never offered as a start, even into an empty seat (2026-12-19, Aaron Rodgers).
    if (value == null || !p.position?.trim() || locked(p) || pool.has(p.sleeperId) || args.canStart?.(p) === false) return
    if (p.noTeam && !open.some((i) => starters[i].player?.sleeperId === p.sleeperId)) return
    pool.set(p.sleeperId, { id: p.sleeperId, player: p, value })
  }
  for (const i of open) if (starters[i].player) add(starters[i].player!)
  for (const p of bench) add(p)

  /*
   * Eligibility is the player's, not his position's: two point guards can hold different seats on Yahoo. So the solver
   * is given the open seats each man may fill, by seat number.
   */
  const slots: LineupSlotSpec[] = open.map((i, order) => ({ slot: String(i), eligible: [String(i)], count: 1, slotOrder: order }))
  const result = computeOptimalLineup({
    slots,
    players: [...pool.values()].map((c) => ({
      playerId: c.id,
      positions: open.filter((i) => canStartIn(starters[i].slotLabel, c.player, sport)).map(String),
      points: c.value,
    })),
  })

  const currentTotal = round1(open.reduce((sum, i) => sum + (starters[i].player ? lineupPoints(starters[i].player!) ?? 0 : 0), 0))
  const bestTotal = round1(result.total)
  const gain = round1(bestTotal - currentTotal)

  // Seat players so that everyone who stays keeps his own seat where that is possible.
  const target = gain < NO_CHANGE_EPSILON
    ? new Map(open.flatMap((i): Array<[number, string]> => (starters[i].player ? [[i, starters[i].player!.sleeperId]] : [])))
    : arrange(open, starters, new Set(result.assignments.map((a) => a.playerId)), pool, sport)
      ?? new Map(result.assignments.map((a) => [Number(a.slot), a.playerId]))

  /*
   * A kicker or defense on the bench with no projection still beats a spot that is certain to score nothing: one left
   * empty, or held by somebody who is not playing. He is named as having none, and no total counts him.
   */
  const filled = new Map<string, OptimizerPlayer>()
  for (const i of open) {
    const holder = target.get(i)
    if (holder && !certainZero(pool.get(holder)?.player ?? starters[i].player!)) continue
    const fits = bench.filter((p) => isSpecialist(p, sport) && lineupPoints(p) == null && canStillPlay(p, at) && !filled.has(p.sleeperId)
      && args.canStart?.(p) !== false && canStartIn(starters[i].slotLabel, p, sport))
    const pick = fits.find((p) => !p.injuryStatus) ?? fits[0]
    if (!pick) continue
    filled.set(pick.sleeperId, pick)
    target.set(i, pick.sleeperId)
  }
  const unpriced = [...kept, ...[...filled.values()].map((p) => p.name)]
  const noProjection = unpriced.length ? { noProjection: unpriced } : {}
  if (gain < NO_CHANGE_EPSILON && filled.size === 0) return { state: 'optimal', currentTotal, lockedSeats, ...noProjection }

  const changes: LineupOptimizerChange[] = []
  for (const i of open) {
    const inId = target.get(i)
    const current = starters[i].player
    if (!inId || inId === current?.sleeperId) continue
    const incoming = pool.get(inId)
    changes.push({
      inId, outId: current?.sleeperId ?? null,
      slotIndex: i,
      slotLabel: starters[i].slotLabel,
      outName: current?.name ?? null,
      outProjected: current ? lineupPoints(current) : null,
      inName: (incoming?.player ?? filled.get(inId)!).name,
      inProjected: incoming?.value ?? null,
    })
  }
  if (changes.length === 0) return { state: 'optimal', currentTotal, lockedSeats, ...noProjection }
  return {
    state: 'improve',
    currentTotal,
    bestTotal,
    gain,
    // Filling a spot that scores nothing is never a close call, even when we cannot say by how much.
    verdict: gain >= BENCH_SWAP_POINTS || filled.size > 0 ? 'swap' : 'close',
    changes,
    lockedSeats,
    ...noProjection,
  }
}

/**
 * Place the optimal set into the open seats, keeping each staying starter in his own seat, then
 * matching the rest (Kuhn's augmenting paths). Null when that cannot seat everyone, and the caller
 * falls back to the solver's own seating, which is always legal.
 */
function arrange(
  open: readonly number[],
  starters: readonly OptimizerSeat[],
  chosen: ReadonlySet<string>,
  pool: ReadonlyMap<string, { player: OptimizerPlayer }>,
  sport: string | null | undefined,
): Map<number, string> | null {
  const target = new Map<number, string>()
  const seated = new Set<string>()
  for (const i of open) {
    const id = starters[i].player?.sleeperId
    if (id && chosen.has(id)) {
      target.set(i, id)
      seated.add(id)
    }
  }
  const freeSeats = open.filter((i) => !target.has(i))
  const movers = [...chosen].filter((id) => !seated.has(id))
  const owner = new Map<number, string>()
  const fits = (id: string, seat: number) => canStartIn(starters[seat].slotLabel, pool.get(id)!.player, sport)
  const tryPlace = (id: string, seen: Set<number>): boolean => {
    for (const seat of freeSeats) {
      if (seen.has(seat) || !fits(id, seat)) continue
      seen.add(seat)
      const holder = owner.get(seat)
      if (!holder || tryPlace(holder, seen)) {
        owner.set(seat, id)
        return true
      }
    }
    return false
  }
  for (const id of movers) if (!tryPlace(id, new Set())) return null
  for (const [seat, id] of owner) target.set(seat, id)
  return target
}
