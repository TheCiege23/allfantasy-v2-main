import 'server-only'
import { nativeSeatMap, NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { positionReport } from './positionReport'
import { prisma } from '@/lib/prisma'
import { rosterIdOf, storedBracketGames } from '@/lib/league-import/sleeper/bracketPlacements'
import { importedPath, scoringDetails, titlePath, type PushEvidence } from './postseason'

// Only called for the authenticated viewer's selected Outlook league.
// Never return owner IDs, waiver details, last-login times or private activity.
export async function readPushEvidence(leagueId: string, season: number, platform: string,
  native: boolean, id: string, period: number | undefined, ids: string[], postseasonUserId?: string): Promise<PushEvidence> {
  const data: PushEvidence = { seed: null, rounds: [], recent: [] }
  if (period && period > 0) {
    const window = { gte: Math.max(1, period - 2), lte: period }
    if (native) {
      const moves = await prisma.redraftRosterMoveHistory.findMany({
        where: { leagueId, season, source: 'user', week: window, rosterId: { in: ids } },
        select: { rosterId: true, actorUserId: true, roster: { select: { ownerId: true } } },
        distinct: ['rosterId', 'actorUserId'],
      }).catch(() => [])
      data.recent = moves.filter(m => m.actorUserId && m.actorUserId === m.roster.ownerId).map(m => m.rosterId)
    } else {
      const facts = await prisma.transactionFact.findMany({
        where: { leagueId, season, weekOrPeriod: window, rosterId: { in: ids }, type: { in: ['trade','waiver','free_agent'] } },
        distinct: ['rosterId'], select: { rosterId: true },
      }).catch(() => [])
      data.recent = facts.flatMap(f => f.rosterId ? [f.rosterId] : [])
    }
  }
  if (!native && postseasonUserId) {
    const board = await import('../../core-app/playoffBoard').then(m=>m.getPlayoffBoard(leagueId,postseasonUserId)).catch(()=>null)
    const path = importedPath(board,season,id)
    if (path) return { ...data, ...path }
  }
  if (native) {
    const row = await prisma.redraftSeason.findFirst({
      where: { leagueId, season, status: { in: ['playoffs','complete','completed'] }, rosters: { some: { id } } },
      select: {
        rosters: { select: { id:true } },
        playoffSeeds: { where: { rosterId: id }, select: { seed: true } },
        playoffMatchups: {
          where: { metadata: { path: ['bracketType'], equals: 'championship' }, round: { roundNumber: { lt: 100 } } },
          select: { homeRosterId: true, awayRosterId: true, winnerRosterId: true, status: true,
            metadata: true, homeScore: true, awayScore: true, round: { select: { roundNumber: true } } },
        },
      },
    }).catch(() => null)
    if (row) {
      data.seed = row.playoffSeeds[0]?.seed ?? null
      data.rounds = titlePath(row.playoffMatchups.map(m => ({
        ...scoringDetails(m.metadata), round: m.round.roundNumber, a: m.homeRosterId, b: m.awayRosterId,
        winner: m.status === 'final' ? m.winnerRosterId : null,
        scoreA: m.homeScore == null ? null : Number(m.homeScore),
        scoreB: m.awayScore == null ? null : Number(m.awayScore),
      })), id)
      if (data.rounds.some(r=>r.result && r.weeks?.length)) {
        await addPositionReports(data,leagueId,season,id,row.rosters.map(r=>r.id)).catch(()=>undefined)
      }
    }
  } else if (platform === 'sleeper' && rosterIdOf(id) != null) {
    const rows = await prisma.$queryRaw<Array<{ bracket: unknown }>>`
      SELECT s.metadata->'playoffStructure' AS bracket FROM league_dynasty_seasons s
      JOIN leagues l ON s."leagueId" = l.id AND s."platformLeagueId" = l."platformLeagueId"
      WHERE l.id = ${leagueId} AND s.season = ${season} AND lower(s.provider) = 'sleeper'
      LIMIT 2`.catch(() => [])
    const key = (v: unknown) => rosterIdOf(v)?.toString() ?? null
    if (rows.length === 1) data.rounds = titlePath(storedBracketGames(rows[0].bracket)
      .filter(g => g.r && (!g.p || g.p === 1) && !g.t1_from?.l && !g.t2_from?.l)
      .map(g => ({ round: g.r!, a: key(g.t1), b: key(g.t2), winner: key(g.w) })), key(id)!)
  }
  return data
}

async function addPositionReports(data:PushEvidence,leagueId:string,seasonYear:number,id:string,allIds:string[]) {
  const ids = new Set([id,...data.rounds.map(r=>r.opponent)])
  const seats = nativeSeatMap(allIds)
  const weeks = [...new Set(data.rounds.flatMap(r=>r.weeks??[]))]
  const [scores,players] = await Promise.all([
    prisma.leaguePlayerWeeklyScore.findMany({
      where:{leagueId,seasonYear,week:{in:weeks},isStarter:true,source:NATIVE_PLAYER_SCORE_SOURCE,
        rosterId:{in:[...seats].filter(([,r])=>ids.has(r)).map(([seat])=>seat)}},
      select:{week:true,playerId:true,rosterId:true,points:true,isFinalized:true},
    }),
    prisma.redraftRosterPlayer.findMany({
      where:{rosterId:{in:[...ids]}},select:{rosterId:true,playerId:true,position:true},
    }),
  ])
  const lines = (roster:string)=>scores.filter(s=>s.rosterId!=null && seats.get(s.rosterId)===roster).map(s=>{
    const positions=new Set(players.filter(p=>p.rosterId===roster && p.playerId===s.playerId).map(p=>p.position))
    return {...s,position:positions.size===1?[...positions][0]??null:null}
  })
  const own = lines(id)
  for (const round of data.rounds) {
    const groups = positionReport(round,own,lines(round.opponent))
    if (groups.length) round.positions=groups
  }
}
