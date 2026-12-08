import { z } from 'zod'
import { MLB_FIVE_BY_FIVE, MLB_SIX_BY_SIX, rankRotisserieTeams } from '@/lib/category-scoring/MlbCategoryRegistry'
import type { HistoricalPeriod, HistoricalPlayerState } from './seasonProviderScores'
import { mlbTournamentStatGroup } from './seasonMlbStats'

export const mlbTournamentRotoSchema = z.enum(['mlb_5x5_roto', 'mlb_6x6_roto'])
export type MlbTournamentRoto = z.infer<typeof mlbTournamentRotoSchema>

const batterStats = ['r', 'hr', 'rbi', 'sb', 'h', 'ab'] as const
const pitcherStats = ['w', 'sv', 'so', 'er', 'outs', 'p_h', 'p_bb'] as const
const totalsSchema = z.partialRecord(z.enum([...batterStats, ...pitcherStats, 'tb', 'hld']), z.number().int().nonnegative())
export const tournamentRotoPeriodSchema = z.object({
  preset: mlbTournamentRotoSchema,
  teams: z.array(z.object({ rosterId: z.string().min(1), stats: totalsSchema }).strict()).min(1),
}).strict()
export type TournamentRotoPeriod = z.infer<typeof tournamentRotoPeriodSchema>

export const tournamentRotoLineupSchema = z.array(z.object({
  id: z.string(), rosterId: z.string(), playerId: z.string(), sport: z.string(), position: z.string(),
  team: z.string().nullable(), slotType: z.string(), droppedAt: z.string().nullable(),
}).strict())

export function snapshotSeasonRotoLineup(players: HistoricalPlayerState[]) {
  return players.map(({ id, rosterId, playerId, sport, position, team, slotType, droppedAt }) =>
    ({ id, rosterId, playerId, sport, position, team, slotType, droppedAt }))
}

export function buildTournamentRotoPeriod(preset: MlbTournamentRoto, rosterIds: readonly string[], period: HistoricalPeriod): TournamentRotoPeriod {
  const teams = new Map(rosterIds.map(rosterId => [rosterId, {} as Record<string, number>]))
  const seen = new Set<string>()
  for (const { player, stats, gameId, gameStartsAt } of period.contributions) {
    const target = teams.get(player.rosterId)
    const key = JSON.stringify([player.rosterId, player.playerId, gameId])
    if (!target || seen.has(key) || !Number.isFinite(gameStartsAt)) throw new Error('Roto contains a duplicate or unresolved game contribution.')
    seen.add(key)
    const isPitcher = mlbTournamentStatGroup(player.slotType) === 'pitching'
    const categories = isPitcher ? [...pitcherStats, ...(preset === 'mlb_6x6_roto' ? ['hld'] : [])] : [...batterStats, ...(preset === 'mlb_6x6_roto' ? ['tb'] : [])]
    for (const category of categories) {
      const value = stats[category]
      if (value === undefined || !Number.isSafeInteger(value) || value < 0) throw new Error('Verified MLB box is missing a roto stat: ' + category)
      target[category] = (target[category] ?? 0) + value
    }
  }
  return tournamentRotoPeriodSchema.parse({ preset, teams: [...teams].sort(([a], [b]) => a.localeCompare(b)).map(([rosterId, stats]) => ({ rosterId, stats })) })
}

/** Totals are reassigned at every redraft. Rate categories use the round's summed numerators and denominators. */
export function rankTournamentRoto(preset: MlbTournamentRoto, rosterIds: readonly string[], periods: readonly TournamentRotoPeriod[]) {
  const totals = new Map(rosterIds.map(id => [id, {} as Record<string, number>]))
  if (totals.size !== rosterIds.length) throw new Error('Roto roster IDs must be unique.')
  for (const period of periods) {
    if (period.preset !== preset || period.teams.length !== totals.size || new Set(period.teams.map(team => team.rosterId)).size !== totals.size) {
      throw new Error('Roto period does not match this round and roster set.')
    }
    for (const { rosterId, stats } of period.teams) {
      const target = totals.get(rosterId)
      if (!target) throw new Error('Roto period includes a roster outside this round.')
      for (const [key, value] of Object.entries(stats)) {
        if (value !== undefined) target[key] = (target[key] ?? 0) + value
      }
    }
  }
  const categories = preset === 'mlb_6x6_roto' ? MLB_SIX_BY_SIX : MLB_FIVE_BY_FIVE
  return rankRotisserieTeams([...totals].map(([id, stats]) => ({ id, stats })), categories)
}
