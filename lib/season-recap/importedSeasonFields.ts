import { seasonIsComplete } from '@/lib/league-import/seasonPlacement'
import type { NormalizedImportResult } from '@/lib/league-import/types'

export function completedImportSeasonFields(
  imported: Pick<NormalizedImportResult, 'league' | 'rosters' | 'standings'>,
  placement: { championTeamId: string | null; runnerUpTeamId: string | null },
) {
  if (!seasonIsComplete(imported.league.status)) return {}
  const standings = new Map(imported.standings.map((row) => [row.source_team_id, row]))
  const teamRecords = imported.rosters.filter((row) => row.source_team_id).map((row) => {
    const standing = standings.get(row.source_team_id)
    return {
      rosterId: row.source_team_id,
      ownerId: row.is_orphan ? null : row.source_manager_id || null,
      managerName: row.is_orphan ? null : row.owner_name,
      teamName: row.team_name,
      wins: standing?.wins ?? row.wins,
      losses: standing?.losses ?? row.losses,
      ties: standing?.ties ?? row.ties,
      pointsFor: standing?.points_for ?? row.points_for,
      pointsAgainst: standing?.points_against ?? row.points_against ?? 0,
      playoffStartWeek: imported.league.playoff_start_week ?? null,
      isChampion: row.source_team_id === placement.championTeamId,
      isRunnerUp: row.source_team_id === placement.runnerUpTeamId,
    }
  })
  return { status: 'complete', ...(teamRecords.length ? { teamRecords } : {}) }
}
