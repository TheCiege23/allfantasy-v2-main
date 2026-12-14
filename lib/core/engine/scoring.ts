import { computeOptimalLineup, type LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'

export type StatEstimate = { mean: number; sd: number | null; observations?: number }
export type Distribution = { mean: number; sd: number }
export type Projection = {
  id: string; positions: string[]; team?: string; components: Record<string, StatEstimate>
  // Set games only for per-game inputs. Weekly projections already include volume.
  games?: number; unavailable?: boolean
}
export type Scoring = {
  weights: Record<string, number>
  positionBonus?: Record<string, Record<string, number>>
  requiredByPosition?: Record<string, string[]>
}
export type RatedPlayer = Omit<Projection, 'components' | 'games'> & Distribution
export type Slots = readonly LineupSlotSpec[]

export function requireValid(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}

export function validDistribution(d: Distribution) {
  return Number.isFinite(d?.mean) && Number.isFinite(d?.sd) && d.sd >= 0
}

function checkRoster(players: RatedPlayer[]) {
  const ids = new Set<string>()
  for (const p of players) {
    requireValid(p.id.trim() && !ids.has(p.id) && p.positions.length && p.positions.every(x => x.trim()) &&
      validDistribution(p), 'Invalid or duplicate player')
    ids.add(p.id)
  }
}

// Keys must be in the same stat namespace. Missing required components and
// unknown uncertainty keep a player out of a forecast rather than pricing it at zero.
export function rescore(ctx: Scoring, projections: Projection[]): RatedPlayer[] {
  const output = projections.map(({ components, games = 1, ...player }) => {
    requireValid(Number.isInteger(games) && games >= 0, 'Invalid game count')
    if (player.unavailable || !games) return { ...player, unavailable: true, mean: 0, sd: 0 }
    const position = player.positions[0]
    const bonus = ctx.positionBonus?.[position] ?? {}
    const keys = ctx.requiredByPosition?.[position] ?? [...new Set([...Object.keys(ctx.weights), ...Object.keys(bonus)])]
    requireValid(keys.length && new Set(keys).size === keys.length, 'No unique scoring components')
    let mean = 0, variance = 0, applied = false
    for (const key of keys) {
      const weight = (ctx.weights[key] ?? 0) + (bonus[key] ?? 0)
      requireValid(Number.isFinite(weight), 'Invalid scoring weight')
      if (weight === 0) continue
      const v = components[key]
      requireValid(v && Number.isFinite(v.mean) && v.sd != null && Number.isFinite(v.sd) && v.sd >= 0 &&
        (v.observations == null || Number.isInteger(v.observations) && v.observations >= 2), 'Missing projection evidence for ' + key)
      mean += v.mean * weight
      variance += (v.sd * weight) ** 2
      applied = true
    }
    requireValid(applied, 'No scoring weights')
    return { ...player, mean: mean * games, sd: Math.sqrt(variance * games) }
  })
  checkRoster(output)
  return output
}

// Category G-scores discount uncertain estimates relative to the reference pool.
// Ratio categories require the caller to supply volume-adjusted contributions.
export function categoryScores(components: Record<string, StatEstimate>,
  pool: Record<string, Distribution & { lowerWins?: boolean }>) {
  requireValid(Object.keys(pool).length, 'Empty category pool')
  return Object.fromEntries(Object.entries(pool).map(([key, reference]) => {
    const v = components[key]
    requireValid(validDistribution(reference) && v && Number.isFinite(v.mean) && v.sd != null &&
      Number.isFinite(v.sd) && v.sd >= 0, 'Missing category evidence')
    const scale = Math.hypot(reference.sd, v.sd)
    requireValid(scale > 0, 'Undefined category spread')
    return [key, (reference.lowerWins ? -1 : 1) * (v.mean - reference.mean) / scale]
  }))
}

export function optimizeLineup(roster: RatedPlayer[], slots: Slots) {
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
  const demand = optimizeLineup([...rostered, ...freeAgents], ctx.slots.map(s => ({ ...s, count: s.count * ctx.teamCount })))
  requireValid(!demand.unfilledSlots.length, 'Incomplete player pool')
  const unused = new Set(demand.unusedPlayerIds)
  const best = (pool: RatedPlayer[], slot: LineupSlotSpec) =>
    optimizeLineup(pool, [{ ...slot, count: 1 }]).assignments[0]?.points ?? null
  return ctx.slots.map(s => ({ slot: s.slot, demand: s.count * ctx.teamCount,
    bestAvailable: best(freeAgents, s), replacement: best(freeAgents.filter(p => unused.has(p.id)), s) }))
}

export function teamScoreDistribution(roster: RatedPlayer[], slots: Slots, stackCorrelation = 0) {
  requireValid(Number.isFinite(stackCorrelation) && stackCorrelation >= 0 && stackCorrelation <= 1, 'Invalid correlation')
  const lineup = optimizeLineup(roster, slots)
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
