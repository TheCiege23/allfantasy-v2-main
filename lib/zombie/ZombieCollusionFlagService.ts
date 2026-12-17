/**
 * Transaction flags already on the commissioner's review list, for the Zombie review summary.
 *
 * Zombie trades and claims go through the same app-wide checks as every league (lib/integrity): one-sided
 * trades as they process, and repeated hand-offs in the scheduled scan. This reads the OPEN results of those
 * checks; it never runs a second detector or decides an outcome. It used to return an empty list always, so
 * the summary told a commissioner "None" while flags were waiting on their hub.
 */
import { prisma } from '@/lib/prisma'

export interface CollusionFlag {
  leagueId: string
  /** Ids as the check stored them (a team's own or its provider's). Show `teamNameA`/`teamNameB` to a person. */
  rosterIdA: string
  rosterIdB: string
  teamNameA: string
  teamNameB: string
  flagType: string
  severity: string
  summary: string
}

export async function evaluateCollusionFlags(leagueId: string): Promise<CollusionFlag[]> {
  const rows = await prisma.integrityFlag.findMany({
    where: { leagueId, flagType: 'collusion', status: 'open' },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { affectedRosterIds: true, affectedTeamNames: true, flagType: true, severity: true, summary: true },
  })
  return rows.map((row) => ({
    leagueId,
    rosterIdA: row.affectedRosterIds[0] ?? '',
    rosterIdB: row.affectedRosterIds[1] ?? '',
    teamNameA: row.affectedTeamNames[0] ?? 'A team',
    teamNameB: row.affectedTeamNames[1] ?? 'another team',
    flagType: row.flagType,
    severity: row.severity,
    summary: row.summary,
  }))
}
