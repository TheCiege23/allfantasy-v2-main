import { computeOptimalLineup, type LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { checkRoster, requireValid, type RatedPlayer, type Slots } from '@/lib/core/engine/scoring'

// A projected roster has no incumbent starters or live locks. Use bestLineup.ts
// for a manager's in-progress lineup. Both use the same exact assignment solver.
export function optimizeProjectedLineup(roster: RatedPlayer[], slots: Slots) {
  checkRoster(roster)
  requireValid(slots.length && slots.every(s => Number.isInteger(s.count) && s.count >= 1 && s.eligible.length),
    'Invalid starter slots')
  return computeOptimalLineup({ slots, players: roster.filter(p => !p.unavailable)
    .map(p => ({ playerId: p.id, positions: p.positions, points: p.mean })) })
}

// Keep actual waiver availability distinct from the first free agent outside
// league-wide starting demand. Empty pools have no known replacement.
export function replacementLevel(ctx: { slots: Slots; teamCount: number }, rostered: RatedPlayer[], freeAgents: RatedPlayer[]) {
  requireValid(Number.isInteger(ctx.teamCount) && ctx.teamCount >= 2 && ctx.teamCount <= 64, 'Invalid league size')
  const demand = optimizeProjectedLineup([...rostered, ...freeAgents], ctx.slots.map(s => ({ ...s, count: s.count * ctx.teamCount })))
  requireValid(!demand.unfilledSlots.length, 'Incomplete player pool')
  const unused = new Set(demand.unusedPlayerIds)
  const best = (pool: RatedPlayer[], slot: LineupSlotSpec) =>
    optimizeProjectedLineup(pool, [{ ...slot, count: 1 }]).assignments[0]?.points ?? null
  return ctx.slots.map(s => ({ slot: s.slot, demand: s.count * ctx.teamCount,
    bestAvailable: best(freeAgents, s), replacement: best(freeAgents.filter(p => unused.has(p.id)), s) }))
}

export function teamScoreDistribution(roster: RatedPlayer[], slots: Slots, stackCorrelation = 0) {
  requireValid(Number.isFinite(stackCorrelation) && stackCorrelation >= 0 && stackCorrelation <= 1, 'Invalid correlation')
  const lineup = optimizeProjectedLineup(roster, slots)
  requireValid(!lineup.unfilledSlots.length, 'Incomplete starting lineup')
  const selected = new Set(lineup.assignments.map(a => a.playerId))
  const starters = roster.filter(p => selected.has(p.id))
  let variance = starters.reduce((sum, p) => sum + p.sd ** 2, 0)
  // One common team factor. QB loading 1 and receiver loading rho also
  // imply rho squared between two receivers. Different clubs are independent.
  const load = (p: RatedPlayer) => p.positions[0] === 'QB' ? 1 :
    ['WR', 'TE'].includes(p.positions[0]) ? stackCorrelation : 0
  if (stackCorrelation) for (let i = 0; i < starters.length; i++) {
    const a = starters[i]
    for (const b of starters.slice(i + 1)) {
      if (a.team && a.team === b.team) variance += 2 * a.sd * b.sd * load(a) * load(b)
    }
  }
  return { mean: lineup.total, sd: Math.sqrt(variance), lineup }
}
