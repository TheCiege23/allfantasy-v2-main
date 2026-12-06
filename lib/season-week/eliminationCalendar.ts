export type EliminationCount = 0 | 1 | 2
export type EliminationOverrides = Record<number, EliminationCount>

export function readEliminationOverrides(raw: unknown, first: number, last: number): EliminationOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Choose a valid elimination calendar.')
  const overrides: EliminationOverrides = {}
  for (const [key, count] of Object.entries(raw)) {
    const period = Number(key)
    if (String(period) !== key || !Number.isInteger(period) || period < first || period > last) {
      throw new Error(`Period ${key} is outside the elimination calendar (${first}–${last}).`)
    }
    if (count !== 0 && count !== 1 && count !== 2) throw new Error(`Period ${period} must have zero, one or two eliminations.`)
    overrides[period] = count
  }
  return overrides
}

export function countEliminations(periods: readonly number[]): Record<number, number> {
  const counts: Record<number, number> = {}
  for (const period of periods) counts[period] = (counts[period] ?? 0) + 1
  return counts
}

interface CalendarInput {
  first: number
  last: number
  startingManagers: number
  finalists: number
  returnPeriod?: number
  overrides?: EliminationOverrides
  preferred: readonly number[]
}

interface Candidate {
  doubles: number
  drift: number
  periods: number[]
}

/** Keep the requested periods exact and fit the rest with the fewest doubles. */
export function planEliminationCalendar(input: CalendarInput): number[] | null {
  const { first, last, startingManagers, finalists, returnPeriod, overrides = {}, preferred } = input
  const total = startingManagers - finalists + Number(returnPeriod !== undefined)
  if (first > last || total < 0 || total > (last - first + 1) * 2) return null
  if (returnPeriod !== undefined && (returnPeriod <= first || returnPeriod >= last)) return null

  const preferredCounts = countEliminations(preferred)
  let preferredTotal = 0
  let candidates = new Map<number, Candidate>([[0, { doubles: 0, drift: 0, periods: [] }]])
  for (let period = first; period <= last; period++) {
    preferredTotal += preferredCounts[period] ?? 0
    const beforeReturn = returnPeriod !== undefined && period < returnPeriod
    const afterReturn = returnPeriod === undefined || period > returnPeriod
    const chosen = overrides[period]
    const choices = chosen === undefined ? [0, 1, 2] : [chosen]
    const next = new Map<number, Candidate>()
    for (const [removed, candidate] of candidates) {
      for (const count of choices) {
        const done = removed + count
        if (done > total || (beforeReturn && done > startingManagers - finalists)) continue
        if (period === returnPeriod && removed === 0) continue
        if (!afterReturn && done === total) continue
        const doubles = candidate.doubles + Number(count === 2)
        const drift = candidate.drift + Math.abs(done - preferredTotal)
        const best = next.get(done)
        if (best && (best.doubles < doubles || (best.doubles === doubles && best.drift <= drift))) continue
        next.set(done, { doubles, drift, periods: [...candidate.periods, ...Array<number>(count).fill(period)] })
      }
    }
    candidates = next
  }
  return candidates.get(total)?.periods ?? null
}
