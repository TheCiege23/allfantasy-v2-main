import { prisma } from '@/lib/prisma'
import { seasonIsComplete } from './seasonPlacement'
import type { NormalizedImportResult } from './types'

/**
 * `LeagueSeason.championTeamId` for the season an import just read: the winner's own team in this league.
 *
 * WHY. The name was written and this was not, so a season that finished after the import had a winner with no team
 * behind it. Only the platform's own result links a team (`season_placement`), never a standings rank. Empty when the
 * season is not over, the platform named nobody, or the team is not on file: nothing already linked is cleared.
 */
export async function championTeamLink(
  leagueId: string,
  normalized: Pick<NormalizedImportResult, 'league' | 'season_placement'>,
): Promise<{ championTeamId?: string }> {
  const source = normalized.season_placement?.champion_source_team_id
  if (!source || !seasonIsComplete(normalized.league.status)) return {}
  const team = await prisma.leagueTeam.findFirst({ where: { leagueId, externalId: source }, select: { id: true } })
  return team ? { championTeamId: team.id } : {}
}
