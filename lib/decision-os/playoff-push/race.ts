import { simulateSeason, type SimInput, type SimGame, type ForcedResult, type SimAdjustment } from '../../core-app/outlookSim'

const involves = (g: SimGame, id: string) => g.a === id || g.b === id
const record = (t: SimInput['teams'][number]) => t.wins + (t.ties ?? 0) / 2

// Bounds for a complete win/loss schedule. Treat *every* tie against us for
// guarantees and in our favor for possibility. Never use a sampled zero as proof.
export function winBounds(sim: SimInput, id: string, certified: boolean) {
  const me = sim.teams.find(t => t.rosterId === id)
  if (!certified || !me || sim.medianGame || !sim.remaining.length ||
      sim.playoffTeams < 1 || sim.playoffTeams >= sim.teams.length) return null
  const index = new Map(sim.teams.map((t, i) => [t.rosterId, i]))
  const games = sim.remaining.map(g => [index.get(g.a)!, index.get(g.b)!])
  if (index.size !== sim.teams.length || games.some(([a,b]) => a == null || b == null || a === b)) return null
  const mine = index.get(id)!
  const scores = sim.teams.map(record)
  const left = scores.map(() => 0)
  for (const [a,b] of games) { left[a]++; left[b]++ }
  const n = left[mine]
  if (!n) return null
  let minimum: number | null = null
  let sufficient: number | null = null
  let required: ForcedResult[] = []
  if (games.length <= 16) {
    let worstMiss = -1
    let common = (1 << games.length) - 1
    let any = 0
    for (let mask = 0; mask < 1 << games.length; mask++) {
      const totals = scores.slice()
      for (let i = 0; i < games.length; i++) totals[games[i][(mask >> i) & 1]]++
      let above = 0, level = 0
      for (let i = 0; i < totals.length; i++) if (i !== mine) {
        if (totals[i] > totals[mine]) above++
        if (totals[i] === totals[mine]) level++
      }
      const wins = totals[mine] - scores[mine]
      if (above < sim.playoffTeams) {
        minimum = Math.min(minimum ?? n, wins)
        common &= mask
        any |= mask
      }
      if (above + level >= sim.playoffTeams) worstMiss = Math.max(worstMiss, wins)
    }
    if (worstMiss < n) sufficient = worstMiss + 1
    if (minimum != null) required = sim.remaining.flatMap(({week,a,b},i) =>
      ((common ^ any) >> i) & 1 ? [] : [{week,a,b,winner: (common >> i) & 1 ? b : a}])
  } else {
    // Conservative even when the remaining schedule is too large to enumerate.
    const ceiling = scores.map((s,i) => s + left[i]).filter((_,i) => i !== mine).sort((a,b) => b-a)
    const target = Math.max(0, Math.floor(ceiling[sim.playoffTeams-1] - record(me)) + 1)
    if (target <= n) sufficient = target
  }
  return { minimum, sufficient, required, exhaustive: games.length <= 16 }
}

// Observe all games in one seeded run. A user pick changes every other
// conditional estimate. This never writes a score or changes league standings.
export function race(sim: SimInput, id: string, seed: number, forced: ForcedResult[] = [],
  adjustments: SimAdjustment[] = [], iterations = 3000) {
  if (!sim.teams.find(t => t.rosterId === id)?.profile || !sim.remaining.length) return null
  const games = sim.remaining.map(g => ({ g, a: 0, b: 0, inA: 0, inB: 0 }))
  const seeds = Array<number>(sim.playoffTeams + 1).fill(0)
  const tally = simulateSeason(sim, { iterations, seed, forced, adjustments, onRun(run) {
    const inside = run.field.has(id)
    // outlookSim inserts the field in playoff seed order.
    if (inside) seeds[Array.from(run.field).indexOf(id) + 1]++
    else seeds[0]++
    for (const row of games) {
      const winner = run.winnerOf(row.g.week,row.g.a,row.g.b)
      if (winner === row.g.a) { row.a++; if (inside) row.inA++ }
      if (winner === row.g.b) { row.b++; if (inside) row.inB++ }
    }
  } })
  const chances = games.map(({g,a,b,inA,inB}) => ({
    ...g, aWin: a+b ? 100*a/(a+b) : null,
    ifA: a >= 200 ? 100*inA/a : null, ifB: b >= 200 ? 100*inB/b : null,
  }))
  const weeks = Array.from(new Set(sim.remaining.map(g => g.week))).sort((a,b) => a-b)
  return {
    playoff: 100*tally.counts[id].playoff/iterations,
    title: 100*tally.counts[id].title/iterations,
    seeds: seeds.map(n => 100*n/iterations),
    weeks: weeks.map(week => {
      const rows = chances.filter(g => g.week === week)
      const others = rows.flatMap(g => {
        if (involves(g,id) || g.ifA == null || g.ifB == null || Math.abs(g.ifA-g.ifB) < 3) return []
        return [{ ...g, root: g.ifA > g.ifB ? g.a : g.b, gap: Math.abs(g.ifA-g.ifB) }]
      }).sort((a,b) => b.gap-a.gap)
      return { week, mine: rows.filter(g => involves(g,id)), others, rows }
    }),
  }
}

export function difficulty(team: SimInput['teams'][number], leagueMean: number, spread: number, loss: number | null) {
  if (!team.profile || !Number.isFinite(leagueMean) || !(spread > 0)) return null
  const played = team.wins + team.losses + (team.ties ?? 0)
  const rate = (record(team) + 1) / (played + 2)
  const z = (team.profile.mu - (loss ?? 0) - leagueMean) / spread
  return Math.round(100 * (0.4 * rate + 0.6 / (1 + Math.exp(-z))))
}
