import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'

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

export function checkRoster(players: RatedPlayer[]) {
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
