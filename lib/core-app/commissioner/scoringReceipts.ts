import 'server-only'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { scoringLabel } from './scoringReview'
import { latestReview } from './scoringReviewVersion'

// Keep the all-league queue on its existing single-row selection. Only the
// scoring-authorized settings page needs the actors and recent history.
export const recentReviews = {
  ...latestReview,
  take: 10,
  select: {
    ...latestReview.select,
    createdAt: true,
    user: { select: { displayName: true, username: true } },
  },
} satisfies Prisma.LeagueAuditLogFindManyArgs

type Entry = Prisma.LeagueAuditLogGetPayload<{ select: typeof recentReviews.select }>
const week = z.number().int().min(1).max(18)
const metadata = z.object({
  choice: z.enum(['keep', 'defer', 'propose', 'cancel']),
  season: z.number().int(), week: week.nullable(), through: week.nullable(),
  kickoff: z.string().datetime().nullable(), teams: z.array(z.string()),
  proposalId: z.string().optional(),
  differences: z.array(z.object({
    field: z.enum(['ppr', 'interceptionThrown', 'passingYards', 'rushingYards', 'receivingYards',
      'passingTouchdown', 'rushingTouchdown', 'receivingTouchdown', 'fumbleLost']),
    effective: z.number().finite(), stored: z.number().finite(),
  })).min(1),
})

export function scoringReceipts(entries: Entry[], language?: string) {
  return entries.flatMap(entry => {
    const result = metadata.safeParse(entry.metadata)
    if (!result.success || !entry.createdAt) return []
    const { choice, season, week, through, kickoff, teams, differences, proposalId } = result.data
    const actor = [entry.user?.displayName, entry.user?.username].find(name => name?.trim() && !name.includes('@'))
    return [{
      id: entry.id, actor: actor?.trim() ?? null, at: entry.createdAt.toISOString(),
      choice, season, week, through, kickoff, teamCount: teams.length, proposalId: proposalId ?? null,
      rows: differences.map(d => ({ ...d, label: scoringLabel(d.field, language) })),
    }]
  })
}

// Check for actual use even if the matchup still says "scheduled". Zero
// points can be a scored result. A frozen lineup is enough to require review.
export async function scoringInUse(db: Prisma.TransactionClient, leagueId: string, season: number,
  first: number, through: number) {
  const week = { gte: first, lte: through }
  const select = { id: true }
  const used = await Promise.all([
    db.lineupLockSnapshot.findFirst({ where: { leagueId, season, week }, select }),
    db.leaguePlayerWeeklyScore.findFirst({ where: { leagueId, seasonYear: season, week, source: 'allfantasy' }, select }),
    db.teamWeekResult.findFirst({ where: { leagueId, season, week }, select }),
  ])
  return used.some(Boolean)
}
