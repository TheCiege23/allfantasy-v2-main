import 'server-only'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { prisma } from '@/lib/prisma'
import { scoringReviewDifferences } from './scoringReview'

// Read the same explicit weights as the commissioner queue. A link or rail
// badge does not confer scoring access. Keep raw league settings on the server.
export async function readScoringPreview(leagueId: string, userId: string, language?: string) {
  if (!leagueId || !userId || !await canCommissionerAct(leagueId, userId, 'scoring')) return null
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { sport: true, platform: true, season: true, leagueType: true, leagueVariant: true,
      guillotineMode: true, bestBallMode: true, isDynasty: true, settings: true },
  })
  if (!league) return null
  const rows = scoringReviewDifferences(league, language)
  if (!rows.length) return null
  const season = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season: league.season } },
    select: { currentWeek: true, totalWeeks: true, status: true, sport: true },
  })
  const window = season?.sport === 'NFL' && season.status === 'active' &&
    season.currentWeek >= 1 && season.currentWeek < season.totalWeeks && season.totalWeeks <= 18
    ? { from: season.currentWeek + 1, through: season.totalWeeks } : null
  return { rows, window, season: league.season }
}
