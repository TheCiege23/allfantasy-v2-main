import { createRng, seedFromString } from '@/lib/core-app/outlookSim'
import { computeCampusStandings } from '@/lib/c2c/campusSeason/campusSeasonRules'
type CampusGame = Parameters<typeof computeCampusStandings>[0]['games'][number]

export type DivisionSample = { rosterId: string; week: number; points: number }
export type DivisionShift = { week: number; deltas: ReadonlyMap<string, number> }

export function simulateC2CDivision(args: {
  leagueId: string
  rosterIds: string[]
  history: DivisionSample[]
  playedWeeks: number[]
  remainingWeeks: number[]
  shift: DivisionShift | null
  competition?: { games: readonly CampusGame[]; medianGame: boolean; playoffTeams: number }
  iterations?: number
}) {
  const ids = [...new Set(args.rosterIds)].sort()
  const { history, playedWeeks, remainingWeeks, shift, competition } = args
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
  if (competition && (!Number.isInteger(competition.playoffTeams) || competition.playoffTeams < 0 || competition.playoffTeams === 1 || competition.playoffTeams > ids.length ||
      competition.games.some((g) => !pools.has(g.homeRosterId) || (g.awayRosterId != null && !pools.has(g.awayRosterId)) ||
        (g.status === 'final' ? !playedWeeks.includes(g.week) : g.status !== 'scheduled' || !remainingWeeks.includes(g.week))))) return null
  const totals = new Map(ids.map((id) => [id, { beforePoints: 0, afterPoints: 0, beforeRank: 0, afterRank: 0, qualified: 0, offerQualified: 0 }]))
  const steps = args.iterations ?? 1200
  const rng = createRng(seedFromString(args.leagueId))
  for (let draw = 0; draw < steps; draw++) {
    const weekly = new Map(ids.map((id) => {
      const pool = pools.get(id)!
      return [id, new Map(remainingWeeks.map((week) => [week, pool[Math.floor(rng() * pool.length)]!]))]
    }))
    const base = new Map(ids.map((id) => [id, [...weekly.get(id)!.values()].reduce((sum, points) => sum + points, current.get(id)!)]))
    const after = shift ? new Map(ids.map((id) => [id, base.get(id)! + (shift.deltas.get(id) ?? 0)])) : null
    const standings = (withOffer: boolean) => {
      if (!competition) return null
      const points = (id: string, week: number) => Math.round(((weekly.get(id)?.get(week) ?? 0) +
        (withOffer && shift?.week === week ? shift.deltas.get(id) ?? 0 : 0)) * 100) / 100
      const games = competition.games.map((g) => g.status === 'final' ? g : {
        ...g, status: 'final', homeScore: points(g.homeRosterId, g.week),
        awayScore: g.awayRosterId ? points(g.awayRosterId, g.week) : 0,
      })
      return new Map(computeCampusStandings({ rosterIds: ids, games, medianGame: competition.medianGame }).map(({ rosterId, rank }) => [rosterId, rank]))
    }
    const beforeRanks = standings(false)
    const afterRanks = shift ? standings(true) : null
    for (const id of ids) {
      const result = totals.get(id)!
      const points = base.get(id)!
      result.beforePoints += points
      const beforeRank = beforeRanks?.get(id) ?? (1 + [...base.values()].filter((other) => other > points).length)
      result.beforeRank += beforeRank
      if (competition && beforeRank <= competition.playoffTeams) result.qualified++
      if (after) {
        const withTrade = after.get(id)!
        result.afterPoints += withTrade
        const afterRank = afterRanks?.get(id) ?? (1 + [...after.values()].filter((other) => other > withTrade).length)
        result.afterRank += afterRank
        if (competition && afterRank <= competition.playoffTeams) result.offerQualified++
      }
    }
  }
  const round = (value: number) => Math.round(value / steps * 10) / 10
  return new Map([...totals].map(([id, result]) => [id, {
    pointsSoFar: Math.round(current.get(id)! * 100) / 100,
    beforePoints: round(result.beforePoints), afterPoints: shift ? round(result.afterPoints) : null,
    beforeRank: round(result.beforeRank), afterRank: shift ? round(result.afterRank) : null,
    ...(competition && competition.playoffTeams > 0 ? {
      currentPlayoffPct: round(result.qualified * 100), offerPlayoffPct: shift ? round(result.offerQualified * 100) : null,
    } : {}),
  }]))
}
