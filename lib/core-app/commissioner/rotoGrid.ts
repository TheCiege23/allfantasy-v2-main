import 'server-only'

import { prisma } from '@/lib/prisma'
import { accumulateTeamTotals, rankRotisserieTeams, type TeamStatTotals } from '@/lib/category-scoring'
import { readScoringType, resolveLeagueCategories } from '@/lib/category-scoring/leagueScoringType'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { commissionerScoringForSeason } from '@/lib/redraft/commissionerScoringHistory'
import { object } from './parityWorkflow'
import { weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { fetchFleaflickerStandings } from '@/lib/league-import/fleaflicker/FleaflickerLeagueFetchService'
import { fleaflickerRotoCategoryRows } from '@/lib/import-os/collector/fleaflickerRotoCategories'

/** The same sealed team totals and ranking rules that the native roto standings use. */
export async function readCommissionerRotoGrid(leagueId: string) {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: {
    id: true, platform: true, sport: true, season: true, platformLeagueId: true, leagueType: true, leagueVariant: true, scoring: true, settings: true,
  } })
  if (!league) return null
  if (!isNativePlatform(league.platform)) return weeklyFormat(league) === 'roto' ? readProviderRoto(league) : null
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
  const rankPeriods = (periods: typeof complete) =>
    rankRotisserieTeams(rosters.map(({ id }) => ({
      id, stats: accumulateTeamTotals(periods.map(([, period]) => period.get(id)!)),
    })), categories)
  const ranked = rankPeriods(complete)
  const previous = complete.length > 1 ? rankPeriods(complete.slice(0, -1)) : null
  const rankOf = (id: string, standings: typeof ranked) => {
    const total = standings.get(id)!.total
    return 1 + [...standings.values()].filter((other) => other.total > total).length
  }
  return { source: 'allfantasy' as const, season: season.season, through: complete.at(-1)![0], periods: complete.length,
    priorPeriod: complete.at(-2)?.[0] ?? null,
    categories: categories.map(({ id, label }) => ({ id, label })),
    rows: rosters.map(({ id, teamName }) => {
      const current = ranked.get(id)!
      const gaps = categories.flatMap((category) => {
        if (category.computation.kind !== 'sum') return []
        const value = current.categories[category.id]?.value
        if (value == null) return []
        const ahead = [...ranked.values()].flatMap((other) => {
          const target = other.categories[category.id]?.value
          if (target == null) return []
          const gap = category.direction === 'higher' ? target - value : value - target
          return gap > 0 ? [gap] : []
        })
        return ahead.length ? [{ label: category.label, toTie: Math.min(...ahead) }] : []
      })
      return { id, name: teamName || 'Team', total: current.total, rank: rankOf(id, ranked),
        priorRank: previous ? rankOf(id, previous) : null, gaps,
        scores: categories.map(({ id: category }) => current.categories[category]!.points) }
    }).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) }
}

async function readProviderRoto(league: { id: string; platform: string | null; sport: string | null; season: number | null; platformLeagueId: string | null }) {
  if (!league.season) return null
  const sport = league.sport?.toUpperCase()
  const provider = String(league.platform).toLowerCase()
  const [teams, standings, factRows] = await Promise.all([
    prisma.leagueTeam.findMany({ where: { leagueId: league.id }, select: { externalId: true, teamName: true, currentRank: true } }),
    prisma.seasonStandingFact.findMany({ where: { leagueId: league.id, season: league.season, rank: { not: null } },
      select: { teamId: true, rank: true } }),
    provider === 'fleaflicker' && (sport === 'NBA' || sport === 'NHL' || sport === 'MLB') && /^\d+$/.test(league.platformLeagueId ?? '')
      ? fetchFleaflickerStandings(sport, Number(league.platformLeagueId), league.season)
        .then(fleaflickerRotoCategoryRows).catch(() => [])
      : [],
  ])
  const ids = new Set(teams.map((team) => team.externalId))
  const byId = new Map(factRows.filter((team) => ids.has(team.teamId)).map((team) => [team.teamId, team]))
  const storedRanks = new Map(standings.map((row) => [row.teamId, row.rank]))
  const categories = [...new Map([...byId.values()].flatMap((team) =>
    team.categories.map(({ id, label }) => [id, { id, label }] as const))).values()]
    .filter(({ id }) => teams.every((team) => byId.get(team.externalId)?.categories.some((category) => category.id === id)))
  const rows = teams.flatMap((team) => {
    const live = byId.get(team.externalId)
    const rank = live?.rank ?? storedRanks.get(team.externalId) ?? team.currentRank
    if (rank == null || rank < 1) return []
    return [{ id: team.externalId, name: team.teamName || live?.teamName || 'Team', rank,
      scores: categories.map(({ id }) => live?.categories.find((category) => category.id === id)?.value ?? null) }]
  }).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
  if (rows.length < 2) return null
  return { source: 'provider' as const, provider, season: league.season, categories, rows }
}
