import type { Prisma } from '@prisma/client'
import { NATIVE_PLATFORM_VALUES } from '@/lib/dashboard/platform-label'
import { applyRedraftRosterMoves, type RedraftRosterMove } from '@/lib/league-runtime/redraftRosterMoveSync'
import { nativeRosterSeat, nativeSeatMap, NATIVE_PLAYER_SCORE_SOURCE } from '@/lib/redraft/nativePlayerWeeklyScores'
import { RUNNING_SEASON_STATUSES } from '@/lib/redraft/seasonStatus'
import { addPlayerToRosterData, getRosterPlayerIds, removePlayerFromRosterData } from '@/lib/waiver-wire/roster-utils'
import { replayCrown } from './handlers/crownCheckpoint'
import { crownDrops, requireEvidence, royalStandings, type SeasonAction } from './seasonActions'

type Tx = Prisma.TransactionClient
type Settlement = Extract<SeasonAction, { rule: string }>

export async function settleSeasonAction(tx: Tx, leagueId: string, actor: string, action: Settlement) {
  if (action.kind === 'royal_standings') {
    const ids = action.legs.map(l => l.leagueId)
    requireEvidence(ids.includes(leagueId), 'Include the home league')
    const seasons = await tx.redraftSeason.findMany({
      where: { leagueId: { in: ids }, season: action.season, status: 'complete',
        league: { userId: actor, platform: { in: [...NATIVE_PLATFORM_VALUES] } } },
      select: { leagueId: true, sport: true, _count: { select: { rosters: true } } },
    })
    requireEvidence(seasons.length === ids.length, 'Each sport needs a completed native season under this owner')
    const results = await tx.franchiseSeason.findMany({
      where: { leagueId: { in: ids }, season: action.season },
      select: { leagueId: true, userId: true, finalRank: true },
    })
    requireEvidence(seasons.every(s => results.filter(r => r.leagueId === s.leagueId).length === s._count.rosters),
      'Archive does not cover every roster')
    const ranking = royalStandings(seasons.map(s => ({
      sport: s.sport, weight: action.legs.find(l => l.leagueId === s.leagueId)!.weight,
      finishes: results.filter(r => r.leagueId === s.leagueId),
    })))
    return { ranking }
  }

  const { season, week } = action
  const row = await tx.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId, season } },
    select: {
      id: true, sport: true, status: true, currentWeek: true, playoffStartWeek: true,
      league: { select: { waiverHours: true } },
      rosters: { select: { id: true, isEliminated: true } },
      schedule: { where: { week: { lte: week }, type: 'regular', isMedianMatchup: false },
        select: { week: true, status: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true } },
    },
  })
  requireEvidence(row && row.sport === 'NFL' && RUNNING_SEASON_STATUSES.includes(row.status) &&
    week < row.playoffStartWeek && [week, week + 1].includes(row.currentWeek), 'Outside regular-season settlement window')
  const ids = row.rosters.map(r => r.id)
  const seats = nativeSeatMap(ids)
  const moves: RedraftRosterMove[] = []
  const playerDataByRoster = new Map<string, unknown>()
  async function team(id: string) {
    requireEvidence(row && row.rosters.some(r => r.id === id && !r.isEliminated), 'Inactive roster')
    const roster = await tx.roster.findFirst({ where: { leagueId, redraftRosterId: id }, select: { id: true, playerData: true } })
    requireEvidence(roster, 'Missing roster link')
    const active = await tx.redraftRosterPlayer.findMany({
      where: { rosterId: id, droppedAt: null }, select: { playerId: true, position: true, isLocked: true, slotType: true },
    })
    const data = roster.playerData
    const players = Array.isArray(data) ? data : (data as { players?: unknown } | null)?.players
    requireEvidence(Array.isArray(players) && players.every(p => typeof p === 'string') &&
      players.length === active.length && new Set(players).size === active.length &&
      active.every(p => players.includes(p.playerId)), 'Roster representations disagree')
    return { ...roster, active }
  }

  if (action.kind === 'crown_release') {
    const crown = replayCrown(ids, row.schedule, week)
    requireEvidence(crown, 'Incomplete games or unresolved crown')
    const loser = crown.changes.find(change => change.week === week)?.from
    if (!loser) return { outcome: 'no_dethronement' }
    const seat = nativeRosterSeat(loser)
    requireEvidence(seats.get(seat) === loser && (row.league.waiverHours ?? 0) > 0, 'Ambiguous seat or no waiver hold')
    const roster = await team(loser)
    const lines = await tx.leaguePlayerWeeklyScore.findMany({
      where: { leagueId, seasonYear: season, week, source: NATIVE_PLAYER_SCORE_SOURCE, rosterId: seat },
      select: { playerId: true, points: true, isFinalized: true, isStarter: true },
    })
    const game = row.schedule.find(g => g.week === week && [g.homeRosterId, g.awayRosterId].includes(loser))!
    const score = game.homeRosterId === loser ? game.homeScore : game.awayScore
    const starters = lines.filter(l => l.isStarter)
    requireEvidence(starters.length && Math.abs(starters.reduce((n, l) => n + l.points, 0) - score) < 0.1,
      'Player points do not reconcile to the losing score')
    const drops = crownDrops(lines, roster.active.map(p => p.playerId))
    let data: unknown = roster.playerData
    for (const playerId of drops) {
      requireEvidence(!roster.active.find(p => p.playerId === playerId)?.isLocked, 'Locked player')
      data = removePlayerFromRosterData(data, playerId)
      moves.push({ fromRosterId: roster.id, toRosterId: null, playerId })
      // The native immediate-add gate reads dropPlayerId and processedAt for the waiver hold.
      await tx.waiverTransaction.create({ data: { leagueId, rosterId: roster.id, dropPlayerId: playerId,
        addPlayerId: '', sportType: 'NFL', faabSpent: 0 } })
    }
    playerDataByRoster.set(roster.id, data)
  } else {
    const { vampireRosterId: vampire, opponentRosterId: opponent, givePlayerId: give, takePlayerId: take } = action
    const games = row.schedule.filter(g => g.week === week && [g.homeRosterId, g.awayRosterId].includes(vampire))
    const game = games[0]
    requireEvidence(games.length === 1 && game && game.status === 'final' && vampire !== opponent &&
      [game.homeRosterId, game.awayRosterId].includes(opponent), 'Unverified Vampire matchup')
    const won = game.homeRosterId === vampire ? game.homeScore > game.awayScore : game.awayScore > game.homeScore
    if (!won) return { outcome: 'no_vampire_win' }
    const a = await team(vampire)
    const b = await team(opponent)
    const offered = a.active.find(p => p.playerId === give)
    const taken = b.active.find(p => p.playerId === take)
    requireEvidence(offered && taken && give !== take && !offered.isLocked && !taken.isLocked &&
      offered.position === taken.position && ![offered, taken].some(p => /^(IR|TAXI|DEVY|RESERVE)/i.test(p.slotType)),
      'Ownership, position or lock conflict')
    for (const [from, to, playerId, incoming] of [[a, b, give, take], [b, a, take, give]] as const) {
      requireEvidence(!getRosterPlayerIds(from.playerData).includes(incoming), 'Duplicate ownership')
      playerDataByRoster.set(from.id, addPlayerToRosterData(removePlayerFromRosterData(from.playerData, playerId), incoming))
      moves.push({ playerId, fromRosterId: from.id, toRosterId: to.id })
    }
  }

  const transferred = moves.map(m => m.playerId)
  const owners = await tx.redraftRosterPlayer.count({
    where: { roster: { seasonId: row.id }, playerId: { in: transferred }, droppedAt: null },
  })
  requireEvidence(owners === moves.length, 'Duplicate or missing player')
  for (const [id, data] of playerDataByRoster) {
    await tx.roster.update({ where: { id, leagueId }, data: { playerData: data as Prisma.InputJsonValue } })
  }
  const result = await applyRedraftRosterMoves(tx, { leagueId, moves, playerDataByRoster, acquisitionType: action.kind })
  requireEvidence(result.written === (action.kind === 'crown_release' ? 3 : 4), 'Incomplete scoring roster move')
  for (const move of moves) {
    const current = await tx.redraftRosterPlayer.findMany({
      where: { roster: { seasonId: row.id }, playerId: move.playerId, droppedAt: null },
      select: { roster: { select: { legacyRoster: { select: { id: true } } } } },
    })
    requireEvidence(move.toRosterId ? current.length === 1 && current[0]?.roster.legacyRoster?.id === move.toRosterId :
      current.length === 0, 'Season roster changed during settlement')
  }
  return { moves }
}
