import { createRng, seedFromString } from '@/lib/core-app/outlookSim'

export type DivisionSample = { rosterId: string; week: number; points: number }
export type DivisionShift = { week: number; deltas: ReadonlyMap<string, number> }

export function simulateC2CDivision(args: {
  leagueId: string
  rosterIds: string[]
  history: DivisionSample[]
  playedWeeks: number[]
  remainingWeeks: number[]
  shift: DivisionShift | null
  iterations?: number
}) {
  const ids = [...new Set(args.rosterIds)].sort()
  const { history, playedWeeks, remainingWeeks, shift } = args
  if (ids.length < 2 || ids.length !== args.rosterIds.length || !playedWeeks.length ||
    new Set(playedWeeks).size !== playedWeeks.length || new Set(remainingWeeks).size !== remainingWeeks.length ||
    playedWeeks.some((week) => remainingWeeks.includes(week))) return null
  const pools = new Map(ids.map((id) => {
    const scores = history.filter((row) => row.rosterId === id)
    if (scores.length !== playedWeeks.length || (remainingWeeks.length > 0 && scores.length < 3) ||
      new Set(scores.map((row) => row.week)).size !== scores.length ||
      scores.some((row) => !playedWeeks.includes(row.week) || !Number.isFinite(row.points))) return [id, null] as const
    return [id, scores.map(({ points }) => points)] as const
  }))
  if ([...pools.values()].some((row) => row == null)) return null
  if (shift && (!remainingWeeks.includes(shift.week) || [...shift.deltas].some(([id, delta]) => !pools.has(id) || !Number.isFinite(delta)))) return null
  const current = new Map(ids.map((id) => [id, pools.get(id)!.reduce((sum, points) => sum + points, 0)]))
  const totals = new Map(ids.map((id) => [id, { beforePoints: 0, afterPoints: 0, beforeRank: 0, afterRank: 0 }]))
  const steps = args.iterations ?? 1200
  const rng = createRng(seedFromString(args.leagueId))
  for (let draw = 0; draw < steps; draw++) {
    const base = new Map(ids.map((id) => {
      const pool = pools.get(id)!
      const projected = remainingWeeks.reduce((sum) => sum + pool[Math.floor(rng() * pool.length)]!, current.get(id)!)
      return [id, projected]
    }))
    const after = shift ? new Map(ids.map((id) => [id, base.get(id)! + (shift.deltas.get(id) ?? 0)])) : null
    for (const id of ids) {
      const result = totals.get(id)!
      const points = base.get(id)!
      result.beforePoints += points
      result.beforeRank += 1 + [...base.values()].filter((other) => other > points).length
      if (after) {
        const withTrade = after.get(id)!
        result.afterPoints += withTrade
        result.afterRank += 1 + [...after.values()].filter((other) => other > withTrade).length
      }
    }
  }
  const round = (value: number) => Math.round(value / steps * 10) / 10
  return new Map([...totals].map(([id, result]) => [id, {
    pointsSoFar: Math.round(current.get(id)! * 100) / 100,
    beforePoints: round(result.beforePoints), afterPoints: shift ? round(result.afterPoints) : null,
    beforeRank: round(result.beforeRank), afterRank: shift ? round(result.afterRank) : null,
  }]))
}
