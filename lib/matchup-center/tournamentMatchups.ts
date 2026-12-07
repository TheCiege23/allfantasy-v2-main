import { prisma } from '@/lib/prisma'

export function usesSeasonTournamentMatchups(league: { leagueVariant: string | null; settings: unknown }) {
  return league.leagueVariant === 'season_tournament' ||
    Boolean((league.settings as { seasonTournament?: unknown } | null)?.seasonTournament)
}

type MatchupScoreRow = { rosterId: string; opponentRosterId: string | null; totalPoints: number; status: string; winLoss: string | null }

/** The same scheduled and corrected result feeds both the manager matchup and the room scoreboard. */
export async function loadTournamentMatchupScores(leagueId: string, season: number, week: number): Promise<MatchupScoreRow[]> {
  const [matches, rosters] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { leagueId, week, season: { season }, isMedianMatchup: false },
      select: { homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, status: true },
    }),
    prisma.roster.findMany({ where: { leagueId, redraftRosterId: { not: null } }, select: { id: true, redraftRosterId: true } }),
  ])
  const rosterIds = new Map(rosters.map(roster => [roster.redraftRosterId, roster.id]))
  return matches.flatMap(match => {
    const home = rosterIds.get(match.homeRosterId)
    const away = match.awayRosterId ? rosterIds.get(match.awayRosterId) : null
    if (!home || (match.awayRosterId && !away)) return []
    const status = match.status === 'active' ? 'live' : match.status
    const result = (points: number, against: number) => status !== 'final' ? null : points === against ? 'T' : points > against ? 'W' : 'L'
    const left = { rosterId: home, opponentRosterId: away ?? null, totalPoints: match.homeScore, status,
      winLoss: away ? result(match.homeScore, match.awayScore) : null }
    return away ? [left, { rosterId: away, opponentRosterId: home, totalPoints: match.awayScore, status,
      winLoss: result(match.awayScore, match.homeScore) }] : [left]
  }).sort((a, b) => a.rosterId.localeCompare(b.rosterId))
}
