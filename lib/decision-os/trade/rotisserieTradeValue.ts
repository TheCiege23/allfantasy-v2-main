import { accumulateTeamTotals, rankRotisserieTeams, type CategoryDefinition, type TeamStatTotals } from '@/lib/category-scoring'

export type RotoTradeProjection = {
  id: string
  actual: TeamStatTotals
  before: TeamStatTotals
  after: TeamStatTotals
}

export type RotoSeasonMinimum = { stat: 'outs' | 'g_start'; count: number; categories: readonly string[] }

export function valueRotoTrade(teams: RotoTradeProjection[], categories: readonly CategoryDefinition[], minimum?: RotoSeasonMinimum) {
  if (teams.length < 2 || !categories.length || new Set(teams.map(({ id }) => id)).size !== teams.length) return null
  const total = (team: RotoTradeProjection, scenario: 'before' | 'after') =>
    accumulateTeamTotals([team.actual, team[scenario]])
  const simulated = teams.map((team) => ({ id: team.id, before: total(team, 'before'), after: total(team, 'after') }))
  const qualified = minimum ? (totals: TeamStatTotals, category: CategoryDefinition) =>
    !minimum.categories.includes(category.id) || (totals[minimum.stat] ?? 0) >= minimum.count : undefined
  const before = rankRotisserieTeams(simulated.map(({ id, before: stats }) => ({ id, stats })), categories, qualified)
  const after = rankRotisserieTeams(simulated.map(({ id, after: stats }) => ({ id, stats })), categories, qualified)
  const place = (results: typeof before, points: number) => 1 + [...results.values()].filter((entry) => entry.total > points).length
  return new Map(teams.map(({ id }) => {
    const old = before.get(id)!
    const next = after.get(id)!
    const changes = categories.map(({ id, label }) => ({
      label, before: old.categories[id]!.points, after: next.categories[id]!.points,
    })).filter((category) => category.before !== category.after)
    return [id, { beforePoints: old.total, afterPoints: next.total, delta: next.total - old.total,
      beforeRank: place(before, old.total), afterRank: place(after, next.total), categories: changes }]
  }))
}
