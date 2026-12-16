import { prisma } from '@/lib/prisma'
import { getDraftPicks, getLeagueDrafts, type SleeperLeague, type SleeperRoster } from '@/lib/sleeper-client'
import { withSleeperHistoricalRequestLimit as limit } from './SleeperFetchConcurrency'
import { blankSeason, confirmOpening, preDraftOnly, type Schedule, type SeasonEvidence } from './SleeperSeasonEvidence'

export async function readSeasonEvidence(leagueId: string, source: SleeperLeague, teams: SleeperRoster[],
  weeks: Schedule, loadMoves: () => Promise<unknown[] | null>): Promise<SeasonEvidence> {
  const season = Number(source.season)
  if (blankSeason(source, teams, weeks)) {
    const moves = await loadMoves()
    if (!moves || moves.length) return {}
    const drafts = await limit(() => getLeagueDrafts(source.league_id, { strict: true }))
    if (!drafts.length || drafts.some(d => d.status !== 'pre_draft')) return {}
    const picks = await Promise.all(drafts.map(d => limit(() =>
      getDraftPicks(d.draft_id, { strict: true, requireResponse: true }))))
    if (!preDraftOnly(source, drafts, picks)) return {}
    const where = { leagueId, season }
    if (await prisma.matchupFact.findFirst({ where }) || await prisma.draftFact.findFirst({ where })) return {}
    return { inactive: true }
  }
  const opening = weeks.find(w => w.week === 1)?.matchups
  if (!opening?.length || !teams.some(t => !t.owner_id) || !source.draft_id) return {}
  const links = await prisma.$queryRaw<Array<{ accountId: string; rosterId: number; archivedAt: Date }>>`
    SELECT r."ownerId" AS "accountId", r."rosterId" AS "rosterId", r."updatedAt" AS "archivedAt"
    FROM leagues l JOIN user_profiles p ON p."userId"=l."userId"
    JOIN "LegacyUser" u ON u."sleeperUserId"=p."sleeperUserId"
    JOIN "LegacyLeague" a ON a."userId"=u.id AND a."sleeperLeagueId"=l."platformLeagueId"
    JOIN "LegacyRoster" r ON r."leagueId"=a.id AND r."ownerId"=p."sleeperUserId"
    WHERE l.id=${leagueId} AND l.platform='sleeper' AND l."platformLeagueId"=${source.league_id}
      AND p."sleeperLinkedAt" IS NOT NULL AND r."isOwner" AND a.season=${season}::int
      AND a."draftId"=${source.draft_id} AND a.status='pre_draft'
    LIMIT 2
  `
  if (links.length !== 1 || !teams.some(t => t.roster_id === links[0].rosterId && !t.owner_id)) return {}
  const picks = await limit(() => getDraftPicks(source.draft_id, { strict: true }))
  const openingLink = confirmOpening({ ...links[0], archivedAt: links[0].archivedAt.toISOString(),
    draftId: source.draft_id }, teams, opening, picks)
  return openingLink ? { openingLink } : {}
}
