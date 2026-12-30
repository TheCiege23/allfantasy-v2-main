import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { weeklyScopeKey } from './weeklyCapabilities'

export type HomeTitleOdds = { id: string; week: number; pct: number; sport?: string | null }

/** Read existing Season Outlook runs only. Never start a simulation on Home. */
export async function homeTitleOdds(userId: string, ids: string[], now: Date): Promise<HomeTitleOdds[]> {
  if (!userId || !ids.length) return []
  const claims = await prisma.leagueTeam.findMany({
    where: { claimedByUserId: userId, leagueId: { in: ids } },
    select: { externalId: true, league: { select: { id: true, platform: true, platformLeagueId: true, season: true, sport: true } } },
  })
  // As in snapshotStandings, skip leagues with ambiguous ownership.
  const seen = new Set<string>()
  const duplicate = new Set<string>()
  for (const { league } of claims) {
    if (seen.has(league.id)) duplicate.add(league.id)
    seen.add(league.id)
  }
  const keys = claims
    .filter(({ league, externalId }) => externalId && !duplicate.has(league.id))
    .map(({ league, externalId }) =>
      Prisma.sql`(${league.id}::text, ${weeklyScopeKey(league)}::text, ${league.season}::int, ${externalId}::text)`)
  if (!keys.length) return []
  const cutoff = new Date(now.getTime() - 7 * 86400000)
  // "Week 7" alone reads as old news in December; it is this week in college basketball. The sport goes with it.
  const sports = new Map(claims.map(({ league }) => [league.id, league.sport]))
  const rows = await prisma.$queryRaw<HomeTitleOdds[]>`
    SELECT DISTINCT ON (c.id) c.id, s.week, s.title_pct::float8 AS pct
    FROM (VALUES ${Prisma.join(keys)}) AS c(id, scope, season, team)
    JOIN league_odds_snapshots s ON s.league_id = c.scope
      AND s.season = c.season AND s.team_external_id = c.team
    WHERE s.computed_at BETWEEN ${cutoff} AND ${now} AND s.week > 0
    ORDER BY c.id, s.week DESC, s.computed_at DESC`
  return rows.map(row => ({ ...row, sport: sports.get(row.id) ?? null }))
}
