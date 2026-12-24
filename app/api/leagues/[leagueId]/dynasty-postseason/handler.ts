import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveLeagueMembership } from '@/lib/league-access'
import { getPlayoffBoard } from '@/lib/core-app/playoffBoard'
import { importedBrackets, postseasonFromBoard, type Game, type Postseason } from '@/lib/core-app/postseason'
import { playoffSpots, playoffStartWeek, tradeDeadlineWeek } from '@/lib/core-app/seasonTimeline'
import { CONSOLATION_ROUND_OFFSET, isChampionshipRoundNumber } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { getRailPlayoffBrackets } from '@/lib/core-app/railPlayoffBrackets'

export async function GET(_request: Request, { params }: { params: Promise<{ leagueId: string }> }) {
  const session = await getServerSession(authOptions as never) as { user?: { id?: string } } | null
  const user = session?.user?.id
  if (!user) return new Response(null, { status: 401 })
  const { leagueId } = await params
  if (!(await resolveLeagueMembership(leagueId, user)).ok) return new Response(null, { status: 403 })
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { season: true, settings: true, platform: true, platformLeagueId: true },
  })
  if (!league?.season) return new Response(null, { status: 404 })
  const [hosted, teams, snapshot] = await Promise.all([
    prisma.redraftSeason.findFirst({
      where: { leagueId, season: league.season },
      select: {
        playoffStartWeek: true, currentWeek: true,
        rosters: { select: { id: true, teamName: true, ownerName: true, ownerId: true, managerUserId: true } },
        playoffMatchups: { orderBy: { matchupNumber: 'asc' }, select: {
          round: { select: { roundNumber: true } }, id: true, nextMatchupId: true, homeSeed: true, awaySeed: true, matchupNumber: true, homeRosterId: true, awayRosterId: true,
          homeScore: true, awayScore: true, winnerRosterId: true, status: true,
        } },
      },
    }),
    prisma.leagueTeam.findMany({ where: { leagueId }, select: {
      externalId: true, teamName: true, ownerName: true, claimedByUserId: true, currentRank: true,
    } }),
    league.platform?.toLowerCase() === 'sleeper' && league.platformLeagueId ? prisma.leagueDynastySeason.findFirst({
      where: { leagueId, season: league.season, platformLeagueId: league.platformLeagueId },
      select: { metadata: true },
    }) : null,
  ])
  const claims = teams.filter(t => t.claimedByUserId === user)
  const mine = claims.length === 1 ? claims[0] : null
  const names = new Map(teams.map(t => [String(t.externalId), t.teamName || t.ownerName || 'Unnamed team']))
  const structure = (snapshot?.metadata as { playoffStructure?: unknown } | null)?.playoffStructure
  const hostedGames = hosted?.playoffMatchups.some(g => g.status !== 'cancelled') ?? false
  /*
   * An imported league's bracket with its seeds, weeks and scores, or today's standings as a bracket before
   * the playoffs. Without one (a league with divisions and no published bracket, or a failed read) the
   * stored bracket is drawn plain, as it always was.
   */
  const board = hostedGames ? null : await getPlayoffBoard(leagueId, user).catch(() => null)
  const drawn = board ? postseasonFromBoard(board) : null
  const data: Postseason = {
    ...(drawn ?? importedBrackets(structure, names, mine?.externalId ?? null)),
    // The projected bracket's own seed, so the plan and the bracket never disagree.
    spots: playoffSpots(league.settings), seed: drawn?.projected?.seed ?? mine?.currentRank ?? null,
    deadline: tradeDeadlineWeek(league.settings), week: hosted?.currentWeek ?? board?.currentWeek ?? null,
    start: hosted?.playoffStartWeek ?? playoffStartWeek(league.settings),
  }
  if (hosted && hostedGames) {
    const rosters = new Map(hosted.rosters.map(t => [t.id, t]))
    data.championship = []
    data.consolation = []
    data.status = (await getRailPlayoffBrackets(user, [leagueId]))[leagueId] ?? null
    for (const g of hosted.playoffMatchups) {
      if (g.status === 'cancelled') continue
      const round = g.round.roundNumber
      const title = isChampionshipRoundNumber(round)
      const side = (id: string | null, score: number | null, seed: number | null) => {
        const team = id ? rosters.get(id) : null
        return {
          seed, name: team?.teamName || team?.ownerName || null,
          winner: Boolean(id && g.status === 'final' && id === g.winnerRosterId),
          mine: team?.ownerId === user || team?.managerUserId === user,
          score: ['final', 'live', 'in_progress'].includes(g.status) ? score : null,
        }
      }
      const sources = hosted.playoffMatchups.filter(prev => prev.status !== 'cancelled' && prev.nextMatchupId === g.id).map(prev => prev.id)
      const game: Game = { complete: g.status === 'final', bye: g.status === 'bye',
        id: g.id, sources, round: title ? round : round - CONSOLATION_ROUND_OFFSET,
        no: g.matchupNumber, live: ['live', 'in_progress'].includes(g.status), teams: [side(g.homeRosterId, g.homeScore, g.homeSeed), side(g.awayRosterId, g.awayScore, g.awaySeed)] }
      if (title) data.championship.push(game)
      else data.consolation.push(game)
    }
    if (!data.status && data.consolation.some(g => g.teams.some(t => t.mine))) data.status = 'eliminated'
  }
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
}
