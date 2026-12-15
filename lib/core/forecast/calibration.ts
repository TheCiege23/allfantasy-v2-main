import { buildHistory, type History } from './history'
import { simulateSeason, type Season } from '../engine/season'

type Model = NonNullable<ReturnType<typeof buildHistory>>

// Fixed before evaluation on new leagues. Only for historical comparisons.
// A week counts once even when a league also awards a median game.
export function pooledHistory(model: Model): Season {
  const { season, played } = model
  const scores = season.teams.map(t => t.weekly[0])
  const center = scores.reduce((s, d) => s + d.mean, 0) / scores.length
  const variance = scores.reduce((s, d) => s + d.sd ** 2, 0) / scores.length
  const weight = played / (played + 12)
  return {
    ...season,
    teams: season.teams.map(team => ({
      ...team,
      weekly: team.weekly.map(d => ({
        mean: center + weight * (d.mean - center),
        sd: Math.sqrt(weight * d.sd ** 2 + (1 - weight) * variance),
      })),
    })),
  }
}

// Test a week strictly out of time. Retain opponents but mask every score
// from the target week onward before building either set of distributions.
export function compareHistory(input: History, rules: Parameters<typeof buildHistory>[1], seed: number) {
  const target = input.schedule.filter(g => g.week === input.currentWeek)
  if (!target.length || target.some(g => g.status !== 'final' ||
    !Number.isFinite(g.homeScore) || !Number.isFinite(g.awayScore)) ||
    target.every(g => g.homeScore === 0 && g.awayScore === 0)) return null
  const schedule = input.schedule.map(g => g.week < input.currentWeek ? g :
    { ...g, status: 'scheduled', homeScore: 0, awayScore: 0 })
  const model = buildHistory({ ...input, schedule }, rules)
  if (!model) return null
  const evaluate = (season: Season) => {
    const odds = simulateSeason(season, seed)
    return target.map(g => {
      const home = season.teams.find(t => t.id === g.homeRosterId)!
      const away = season.teams.find(t => t.id === g.awayRosterId)!
      const p = odds.find(t => t.id === home.id)!.winOdds!
      const y = Number(g.homeScore > g.awayScore)
      const tied = g.homeScore === g.awayScore
      return {
        probability: p,
        brier: tied ? null : (y - p) ** 2,
        favorite: tied || p === 0.5 ? null : Math.max(p, 1 - p),
        hit: tied || p === 0.5 ? null : Number((p > 0.5) === (y === 1)),
        error: (Math.abs(g.homeScore - home.weekly[0].mean) + Math.abs(g.awayScore - away.weekly[0].mean)) / 2,
      }
    })
  }
  return { current: evaluate(model.season), pooled: evaluate(pooledHistory(model)) }
}
