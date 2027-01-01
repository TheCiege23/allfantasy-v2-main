import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import { subtractDayLine } from '@/lib/guillotine/byeDay'
import { MLB_PITCHING_STAT_KEYS } from '@/lib/scoring-runtime/mlbStatNormalization'
import { optimalGames, type Performance } from './optimalGames'

type Stats = Record<string, number>
type WeeklyPlayer = Omit<Performance, 'day' | 'week' | 'points'> & {
  stats: Stats
  days: { day: string; stats: Stats }[]
}

/** A weekly lineup cannot change midweek. Try each possible day on which
 * the selected pitchers reach the limit, plus a week below the limit.
 * All starts on that day count, and relief and hitting stats always survive. */
export function weeklyPitcherMax(players: WeeklyPlayer[], slots: readonly LineupSlotSpec[], limit: number,
  score: (stats: Stats, playerId: string) => number) {
  const starts = players.map(p => p.days.filter(d => d.stats.gs > 0))
  const dates = new Set(starts.flat().map(d => d.day))
  const other = players.flatMap((p,i) => starts[i].length ? [] : [{
    ...p, day: 'week', week: 1, points: score(p.stats, p.playerId),
  }])
  const available = new Map<string, number>()
  function fill(seats: number[]) {
    const key = seats.join(',')
    if (!available.has(key)) available.set(key, optimalGames(other, slots.map((s,i) => ({...s,count:seats[i]})), 1))
    return available.get(key)!
  }
  let best = 0
  for (const cutoff of [...dates, null]) {
    const initial = { seats: slots.map(s => s.count), before: 0, through: 0, value: 0 }
    let states = new Map<string, typeof initial>([['', initial]])
    players.forEach((p,i) => {
      if (!starts[i].length) return
      let before = 0, through = 0
      const remove: Stats = {}
      for (const d of starts[i]) {
        if (!cutoff || d.day < cutoff) before += d.stats.gs
        if (!cutoff || d.day <= cutoff) through += d.stats.gs
        else for (const [k,v] of Object.entries(d.stats)) {
          if (MLB_PITCHING_STAT_KEYS.has(k)) remove[k] = (remove[k] ?? 0) + v
        }
      }
      const pts = score(subtractDayLine(p.stats, remove), p.playerId)
      const next = new Map(states)
      for (const state of states.values()) {
        if (state.before + before >= limit) continue
        slots.forEach((s,j) => {
          if (!state.seats[j] || !s.eligible.some(pos => pos === '*' || p.positions.includes(pos.toUpperCase()))) return
          const seats = state.seats.slice()
          seats[j]--
          const a = state.before + before, b = Math.min(limit, state.through + through)
          const key = [a,b,...seats].join(',')
          const value = state.value + pts
          if ((next.get(key)?.value ?? -Infinity) < value) next.set(key, { seats, before:a, through:b, value })
        })
      }
      states = next
    })
    for (const state of states.values()) {
      if (!cutoff || state.through >= limit) best = Math.max(best, state.value + fill(state.seats))
    }
  }
  return Math.round(best * 100) / 100
}
