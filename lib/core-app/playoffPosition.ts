import { readPlayoffFormat } from './outlookFormat'
import type { RailRecord } from './railRecordRank'

export type PlayoffPosition = { rank: number; spots: number }

/** A snapshot of the standings, never a forecast or proof of a bracket berth. */
export function playoffPosition(
  league: { settings?: Record<string, unknown>; status?: string; lifecycleState?: string | null; teamCount: number },
  format: string,
  record?: RailRecord,
): PlayoffPosition | null {
  if (!record || record.knockedOutWeek != null || record.wins + record.losses + record.ties < 1) return null
  if (!['redraft', 'keeper', 'dynasty'].includes(format)) return null
  const stages = [league.status, league.lifecycleState].map(s => s?.toLowerCase())
  if (stages.some(s => s && /pre_draft|drafting|complete|archived|offseason|renewal|setup/.test(s))) return null
  const { rank, teams } = record
  if (rank == null || !Number.isInteger(rank) || rank < 1 || rank > teams) return null
  if (league.teamCount > 0 && league.teamCount !== teams) return null
  const settings = league.settings
  // Division winners can displace higher-ranked teams.
  if (Number(settings?.divisions) > 1 || Number(settings?.division_count) > 1) return null
  const field = readPlayoffFormat(settings, teams)
  if (field.playoffTeamsSource !== 'league' || field.playoffTeams >= teams) return null
  return { rank, spots: field.playoffTeams }
}
