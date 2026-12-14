import assert from 'node:assert/strict'
import { simulateSeason, type Season } from '../lib/core/engine'

const ids = Array.from({ length: 12 }, (_, i) => String(i))
const season: Season = {
  teams: ids.map((id, i) => ({
    id, wins: 0, ties: 0, losses: 0, pointsFor: 0,
    weekly: Array.from({ length: 17 }, () => ({ mean: 100 + i, sd: 17 })),
  })),
  weeks: Array.from({ length: 14 }, (_, w) => {
    const rotation = [...ids.slice(1 + w % 11), ...ids.slice(1, 1 + w % 11), ids[0]]
    return { week: w + 1, games: rotation.slice(0, 6).map((id, i) => [id, rotation[11 - i]] as [string, string]) }
  }),
  playoffTeams: 6,
}
function run() {
  const start = performance.now()
  const output = simulateSeason(season, 20261214)
  console.log('12 teams, 17 weeks, 10,000 runs in ms', Math.round(performance.now() - start))
  return output
}
const baseline = run()
assert.deepEqual(run(), baseline)
assert.ok(Math.abs(baseline.reduce((sum, t) => sum + t.titleOdds, 0) - 1) < 1e-10)
console.log('Repeatability and championship totals passed')
