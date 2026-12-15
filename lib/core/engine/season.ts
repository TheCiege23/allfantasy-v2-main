import { requireValid, validDistribution, type Distribution } from './scoring'

export type Week = {
  week: number
  games: [string, string][]
  median?: boolean
  allPlay?: boolean
}
export type Team = {
  id: string
  wins: number
  losses: number
  ties: number
  pointsFor: number
  allPlayWins?: number
  // One distribution per remaining regular week, then per playoff week.
  weekly: Distribution[]
}
export type Season = {
  teams: Team[]
  weeks: Week[]
  playoffTeams: number
  reseed?: boolean
  roundLengths?: number[]
  tiebreakers?: ('pointsFor' | 'wins')[]
}

const result = (a: number, b: number) => a > b ? 1 : a === b ? 0.5 : 0

export function allPlayShare(score: number, scores: number[]) {
  requireValid(scores.length >= 2 && scores.every(Number.isFinite) && scores.includes(score), 'Invalid all-play scores')
  return (scores.reduce((v, other) => v + result(score, other), 0) - 0.5) / (scores.length - 1)
}

// Equal-probability normal quantiles. Midpoints exclude infinities. Build
// once by integrating the positive half of the density (symmetry gives
// zero mean), so the hot path needs no logs or rejection sampling.
const quantiles = new Float64Array(65536)
let cumulative = 0
let bin = quantiles.length / 2
for (let j = 0; j < 50000 && bin < quantiles.length; j++) {
  const x = (j + 0.5) / 10000
  cumulative += Math.exp(-0.5 * x * x) / (10000 * Math.sqrt(2 * Math.PI))
  while ((bin + 0.5) / quantiles.length - 0.5 <= cumulative) {
    quantiles[bin] = x
    quantiles[quantiles.length - 1 - bin++] = -x
  }
}

export function simulateSeason(input: Season, seed: number, iterations = 10_000) {
  const teams = [...input.teams].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const n = teams.length
  const k = input.playoffTeams
  const rounds = Math.ceil(Math.log2(k))
  requireValid(Number.isInteger(k) && k >= 2 && k <= n, 'Invalid playoff size')
  const roundLengths = input.roundLengths ?? Array<number>(rounds).fill(1)
  const ids = new Map(teams.map((t, i) => [t.id, i]))
  requireValid(Number.isInteger(seed) && Number.isInteger(iterations) && iterations > 0 && iterations <= 100_000, 'Invalid simulation settings')
  requireValid(n >= 2 && n <= 64 && ids.size === n && Number.isInteger(k) && k >= 2 && k <= n, 'Invalid field')
  requireValid(roundLengths.length === rounds && roundLengths.every(x => Number.isInteger(x) && x > 0 && x <= 7), 'Invalid rounds')
  const periods = input.weeks.length + roundLengths.reduce((a, b) => a + b, 0)
  requireValid(periods <= 60 && teams.every(t => t.id.trim() && [t.wins, t.losses, t.ties].every(v => Number.isFinite(v) && v >= 0) &&
    Number.isFinite(t.pointsFor) && (t.allPlayWins == null || Number.isFinite(t.allPlayWins)) &&
    t.weekly.length === periods && t.weekly.every(validDistribution)), 'Invalid team evidence')
  const schedule = input.weeks.map(({ week, games, median, allPlay }, w) => {
    const seen = new Set<string>()
    requireValid(Number.isInteger(week) && week > 0 && (!w || week === input.weeks[w - 1].week + 1), 'Invalid week')
    const pairs = games.map(pair => {
      requireValid(pair.length === 2, 'Invalid matchup')
      return pair.map(id => {
        const i = ids.get(id)
        requireValid(i != null && !seen.has(id), 'Unknown or duplicate opponent')
        seen.add(id)
        return i
      })
    })
    requireValid(allPlay || seen.size === n, 'Incomplete schedule')
    return { pairs, median, allPlay }
  })
  const total = teams.map(t => t.wins + t.losses + t.ties + schedule.filter(s => s.pairs.some(p => p.includes(ids.get(t.id)!))).length +
    schedule.reduce((sum, w) => sum + Number(!!w.median) + Number(!!w.allPlay), 0))
  let state = (seed | 0) || 0x6d2b79f5
  function drawBits() {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return state >>> 16
  }
  const means = new Float64Array(periods * n)
  const spreads = new Float64Array(periods * n)
  teams.forEach((team, i) => team.weekly.forEach((d, w) => {
    means[w * n + i] = d.mean
    spreads[w * n + i] = d.sd
  }))
  const vector = () => new Float64Array(n)
  const score = vector(), wins = vector(), points = vector(), lottery = vector()
  const nextWin = vector(), playoff = vector(), bye = vector(), title = vector(), sumSeed = vector(), sumWins = vector()
  const order = teams.map((_, i) => i)
  const rank = vector()
  const tie = input.tiebreakers ?? ['pointsFor']
  const compare = (a: number, b: number) => {
    const diff = wins[b] / (total[b] || 1) - wins[a] / (total[a] || 1)
    if (Math.abs(diff) > 1e-12) return diff
    for (const key of tie) {
      const delta = key === 'pointsFor' ? points[b] - points[a] : wins[b] - wins[a]
      if (delta) return delta
    }
    return lottery[a] - lottery[b]
  }
  let seeds = [0, 1]
  while (seeds.length < k) seeds = seeds.flatMap(x => [x, seeds.length * 2 - 1 - x])
  const bracket = Array<number>(seeds.length)
  const sorted = Array<number>(n)
  const draw = (period: number) => {
    // Draw for every team, even an eliminated team, in stable ID order.
    for (let i = 0; i < n; i++) {
      const index = period * n + i
      score[i] += means[index] + spreads[index] * quantiles[drawBits()]
    }
  }
  for (let run = 0; run < iterations; run++) {
    for (let i = 0; i < n; i++) {
      wins[i] = teams[i].wins + teams[i].ties / 2
      points[i] = teams[i].pointsFor
      lottery[i] = drawBits()
    }
    let period = 0
    for (const week of schedule) {
      score.fill(0)
      draw(period++)
      for (let i = 0; i < n; i++) points[i] += score[i]
      for (let pair = 0; pair < week.pairs.length; pair++) {
        const a = week.pairs[pair][0], b = week.pairs[pair][1]
        const win = result(score[a], score[b])
        wins[a] += win
        wins[b] += 1 - win
        if (period === 1) {
          nextWin[a] += win
          nextWin[b] += 1 - win
        }
      }
      if (week.median) {
        for (let i = 0; i < n; i++) sorted[i] = score[i]
        sorted.sort((a, b) => a - b)
        const mid = (sorted[n >> 1] + sorted[(n - 1) >> 1]) / 2
        for (let i = 0; i < n; i++) wins[i] += result(score[i], mid)
      }
      if (week.allPlay) {
        for (let i = 0; i < n; i++) {
          let credits = 0
          for (let j = 0; j < n; j++) if (i !== j) credits += result(score[i], score[j])
          wins[i] += credits / (n - 1)
        }
      }
    }
    order.sort(compare)
    for (let i = 0; i < n; i++) {
      const team = order[i]
      rank[team] = i
      sumWins[team] += wins[team]
      sumSeed[team] += i + 1
      if (i < k) playoff[team]++
      if (i < seeds.length - k) bye[team]++
    }
    let size = seeds.length
    for (let i = 0; i < size; i++) bracket[i] = seeds[i] < k ? order[seeds[i]] : -1
    for (const length of roundLengths) {
      score.fill(0)
      for (let w = 0; w < length; w++) draw(period++)
      if (input.reseed && size < seeds.length) {
        const alive = bracket.slice(0, size).sort((a, b) => rank[a] - rank[b])
        for (let i = 0; i < size / 2; i++) {
          bracket[2 * i] = alive[i]
          bracket[2 * i + 1] = alive[size - 1 - i]
        }
      }
      for (let i = 0; i < size; i += 2) {
        const a = bracket[i], b = bracket[i + 1]
        bracket[i / 2] = b < 0 || (a >= 0 && (score[a] > score[b] ||
          (score[a] === score[b] && rank[a] < rank[b]))) ? a : b
      }
      size /= 2
    }
    title[bracket[0]]++
  }

  return teams.map((t, i) => {
    const playoffOdds = playoff[i] / iterations
    return {
      id: t.id, playoffOdds, byeOdds: bye[i] / iterations, titleOdds: title[i] / iterations,
      winOdds: schedule[0]?.pairs.some(pair => pair.includes(i)) ? nextWin[i] / iterations : null,
      expectedSeed: sumSeed[i] / iterations, expectedWins: sumWins[i] / iterations,
      luck: t.allPlayWins == null ? null : t.wins + t.ties / 2 - t.allPlayWins,
      state: playoffOdds >= 0.7 ? 'contending' : playoffOdds >= 0.3 ? 'bubble' : 'rebuilding',
    }
  })
}
