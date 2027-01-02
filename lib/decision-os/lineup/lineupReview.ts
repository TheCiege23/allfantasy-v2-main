import { BENCH_SWAP_POINTS } from '@/lib/core-app/rosterSlots'
import type { MyTeamData, LineupSlot, LineupPlayer } from '@/lib/core-app/myTeam'
import { hasStarted } from '@/lib/core-app/lineupDecision'
import { lineupPoints, optimizeLineup, projectionBlocker, type LineupOptimization } from './bestLineup'

/** Use the same snapshot and clock on the screen and in both Chimmy tools.
 * The stored answer gates availability. A kickoff can invalidate it while the page or chat stays open.
 */
export function lineupReviewAt(data: MyTeamData, now: number) {
  const starters = data.starters?.available ? data.starters.data : []
  const bench = data.bench?.available ? data.bench.data : []
  const bestBall = Boolean(data.bestBall || data.league.bestBall || data.league.lineupMode === 'automatic')
  const players = [...starters.flatMap(s => s.player ? [s.player] : []), ...bench]
  const uncertain = players.some(p => !p.sleeperId) || new Set(players.map(p => p.sleeperId)).size !== players.length
  const open = starters.filter(s => !hasStarted(s.player, now))
  const unknownKickoff = players.some(p => !hasStarted(p, now) && !p.onBye && !p.ruledOut &&
    (p.kickoff == null || !Number.isFinite(new Date(p.kickoff).getTime())))
  const result = !data.lineupOptimizer || bestBall ? null : optimizeLineup({
    starters, bench, sport: data.league.sport, now: new Date(now),
  })
  // Whose projection is missing matters only when it is why there is no answer.
  const missing = result ? null : projectionBlocker(starters, bench, data.league.sport, now)
    ?? open.find(s => s.player && lineupPoints(s.player) == null)?.player
  const offered = new Set(result?.state === 'improve' ? result.changes.map(c => c.inId) : [])
  const unpriced = bench.filter(p => !hasStarted(p, now) && lineupPoints(p) == null && !offered.has(p.sleeperId)).length + (data.unidentified?.bench ?? 0)
  const reason = result ? null : bestBall ? 'auto' : !starters.length ? 'empty'
    : uncertain || starters.some(s => !s.empty && !s.player) ? 'identity'
    : !open.length ? 'locked' : missing ? 'projection' : 'unavailable'
  return { result, reason, missing: missing?.name, unpriced, unknownKickoff }
}

export type LineupReview = ReturnType<typeof lineupReviewAt>

/** A single-seat suggestion is actionable only if it agrees with the whole lineup.
 * A FLEX reshuffle must be shown together, never as two competing individual swaps.
 */
export function reviewedSlots(slots: LineupSlot[], result: LineupOptimization | null) {
  return slots.map((slot, index) => {
    const check = slot.benchCheck
    if (!check) return slot
    if (result?.state !== 'improve') return { ...slot, benchCheck: null }
    const change = result.changes.find(c => c.slotIndex === index)
    if (change && check.benchId && change.inId === check.benchId &&
        !slots.some(s => s.player?.sleeperId === change.inId) &&
        !result.changes.some(c => c.inId === change.outId)) return slot
    return { ...slot, benchCheck: null }
  })
}


/** Resolve each final seat independently. A FLEX shuffle may move a starter into a later seat. */
function bestSeats(starters: readonly LineupSlot[], opt: LineupOptimization): Set<string> {
  const changes = opt.state === 'improve' ? opt.changes : []
  const incoming = new Map(changes.map(c => [c.slotIndex, c.inId]))
  return new Set(starters.flatMap((s, i) => {
    const id = incoming.get(i) ?? s.player?.sleeperId
    return id ? [id] : []
  }))
}
/** Separate a direct choice from two players who belong in different slots. */
export function compareLineupPair(starters: LineupSlot[], opt: LineupOptimization | null, a: LineupPlayer, b: LineupPlayer, now: number) {
  const locked = [a, b].filter(p => hasStarted(p, now))
  if (locked.length) return { kind: 'locked', players: locked } as const
  const va = lineupPoints(a)
  const vb = lineupPoints(b)
  if (va == null || vb == null) return { kind: 'missing', players: [a, b].filter(p => lineupPoints(p) == null) } as const
  if (!opt || a.sleeperId === b.sleeperId) return { kind: 'unknown' } as const
  const best = bestSeats(starters, opt)
  const inA = best.has(a.sleeperId)
  const inB = best.has(b.sleeperId)
  if (inA && inB) return { kind: 'both' } as const
  if (!inA && !inB) return { kind: 'neither' } as const
  const pick = inA ? a : b
  const other = inA ? b : a
  const gap = Math.round((inA ? va - vb : vb - va) * 10) / 10
  if (gap <= 0) return { kind: 'fit', pick } as const
  return { kind: 'pick', pick, other, gap, close: gap < BENCH_SWAP_POINTS } as const
}
