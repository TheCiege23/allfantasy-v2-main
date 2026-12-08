import 'server-only'

import { prisma } from '@/lib/prisma'
import { accumulateTeamTotals, rankRotisserieTeams, type TeamStatTotals } from '@/lib/category-scoring'
import { readScoringType, resolveLeagueCategories } from '@/lib/category-scoring/leagueScoringType'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { commissionerScoringForSeason } from '@/lib/redraft/commissionerScoringHistory'
import { object } from './parityWorkflow'

/** The same sealed team totals and ranking rules that the native roto standings use. */
export async function readCommissionerRotoGrid(leagueId: string) {
  const scored = await prisma.teamWeekResult.findFirst({ where: { leagueId, status: 'final' },
    orderBy: [{ season: 'desc' }, { week: 'desc' }], select: { season: true } })
  if (!scored) return null
  const season = await prisma.redraftSeason.findFirst({
    where: { leagueId, season: scored.season },
    select: { id: true, season: true, league: { select: { platform: true, settings: true } } },
  })
  if (!season?.league || !isNativePlatform(season.league.platform)) return null
  const settings = commissionerScoringForSeason(season.league.settings, season.season)
  const scoring = readScoringType(settings)
  const categories = scoring.mode === 'roto' ? resolveLeagueCategories(settings, scoring.presetId) : null
  if (!categories?.length) return null
  const [rosters, seats, results] = await Promise.all([
    prisma.redraftRoster.findMany({ where: { seasonId: season.id }, select: { id: true, teamName: true, ownerId: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, redraftRosterId: true, managerUserId: true, platformUserId: true } }),
    prisma.teamWeekResult.findMany({ where: { leagueId, season: season.season, status: 'final' },
      select: { week: true, rosterId: true, categoryBreakdown: true }, take: 10001 }),
  ])
  if (rosters.length < 2 || results.length > 10000) return null
  const teams = new Set(rosters.map(({ id }) => id))
  const byOwner = new Map<string, string | null>()
  for (const roster of rosters) {
    if (!roster.ownerId) continue
    byOwner.set(roster.ownerId, byOwner.has(roster.ownerId) ? null : roster.id)
  }
  const byRoster = new Map(seats.map((seat) => [seat.id,
    seat.redraftRosterId && teams.has(seat.redraftRosterId)
      ? seat.redraftRosterId
      : byOwner.get(seat.managerUserId ?? seat.platformUserId)]))
  const standings = new Map<number, Map<string, TeamStatTotals>>()
  for (const result of results) {
    const id = byRoster.get(result.rosterId)
    if (!id || !teams.has(id)) continue
    const stats = Object.fromEntries(Object.entries(object(object(result.categoryBreakdown).teamStats))
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))
    if (!Object.keys(stats).length) continue
    const period = standings.get(result.week) ?? new Map<string, TeamStatTotals>()
    period.set(id, stats)
    standings.set(result.week, period)
  }
  const complete = [...standings].filter(([, teams]) => teams.size === rosters.length).sort(([a], [b]) => a - b)
  if (!complete.length) return null
  const ranked = rankRotisserieTeams(rosters.map(({ id }) => ({
    id, stats: accumulateTeamTotals(complete.flatMap(([, period]) => period.get(id) ? [period.get(id)!] : [])),
  })), categories)
  return { season: season.season, through: complete.at(-1)![0], periods: complete.length,
    categories: categories.map(({ id, label }) => ({ id, label })),
    rows: rosters.map(({ id, teamName }) => ({
      id, name: teamName || 'Team', total: ranked.get(id)!.total,
      scores: categories.map(({ id: category }) => ranked.get(id)!.categories[category]!.points),
    })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) }
}
