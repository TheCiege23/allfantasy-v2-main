import 'server-only'

import type { Prisma, PrismaClient } from '@prisma/client'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { NON_SCORING_LINEUP_SLOTS } from '@/lib/redraft/nonScoringLineupSlots'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { dailyTeamCode, readDailyTeamNames } from '@/lib/redraft/dailyTeamIdentity'
import { seasonContractHash } from './seasonCalendarVerification'
import { lockAndCheckSeasonRecovery } from './seasonRecoveryState'

const captureLeadMs = 5 * 60_000
type GameLineupSport = 'MLB' | 'NHL'
const receiptAction = (sport: GameLineupSport) => 'season_' + sport.toLowerCase() + '_pregame_lineup_locked'

export function tournamentGameLineupSport(sport: string, tournamentId: string): GameLineupSport | null {
  if (!tournamentId) return null
  if (sport === 'MLB') return 'MLB'
  if (sport === 'NHL' && process.env.TOURNAMENT_NHL_LOCK_EVIDENCE_TOURNAMENT_ID === tournamentId) return 'NHL'
  return null
}

export type TournamentLineupPeriod = {
  sport: GameLineupSport
  tournamentId: string
  leagueId: string
  seasonId: string
  season: number
  period: number
  manifestHash: string
  startsAt: Date
  endsAt: Date
}

type LineupPlayer = { id: string; rosterId: string; playerId: string; slotType: string }
type GameLineup = { scheduledAt: string; players: LineupPlayer[] }
export type TournamentGameLineups = Map<string, GameLineup>

async function readSchedule(db: Prisma.TransactionClient, scope: TournamentLineupPeriod, startsAt: Date, endsAt: Date) {
  const rows = await db.sportsGame.findMany({
    where: { sport: scope.sport, source: 'rolling_insights', season: scope.season, startTime: { gte: startsAt, lt: endsAt } },
  })
  return rows.filter(game => game.startTime &&
    (!game.seasonType || game.seasonType === 'regular') &&
    !['postponed', 'cancelled'].includes(normalizeGameStatus(game.status)) && !/replac/i.test(game.status ?? ''))
}

/** The worker and roster save hold the same tournament and season row locks. */
async function writePregameLineups(tx: Prisma.TransactionClient, scope: TournamentLineupPeriod, now: Date, refresh: boolean) {
  const season = await tx.redraftSeason.findUnique({
    where: { id: scope.seasonId }, include: { rosters: { include: { players: true } } },
  })
  if (season?.status !== 'active' || season.currentWeek !== scope.period) return

  const observedAt = Math.max(now.getTime(), Date.now())
  const end = new Date(Math.min(scope.endsAt.getTime(), observedAt + captureLeadMs))
  if (end.getTime() <= Math.max(observedAt, scope.startsAt.getTime())) return
  const schedule = await readSchedule(tx, scope, new Date(Math.max(scope.startsAt.getTime(), observedAt)), end)
  const upcoming = schedule.filter(game => normalizeGameStatus(game.status) === 'scheduled')
  if (!upcoming.length) return
  const names = await readDailyTeamNames(tx, scope.sport)
  const action = receiptAction(scope.sport)
  const teamCode = (team: string | null) => dailyTeamCode(scope.sport, team, names)

  for (const game of upcoming) {
    // A slow capture must leave the game pending if the deadline passed inside the transaction.
    const capturedAt = new Date(Math.max(observedAt, Date.now()))
    if (game.startTime! <= capturedAt) continue
    const scheduledAt = game.startTime!.toISOString()
    const teams = new Set([teamCode(game.homeTeam), teamCode(game.awayTeam)])
    if (teams.has('') || teams.size !== 2) continue
    const players = season.rosters.flatMap(roster => roster.players.filter(player =>
      !player.droppedAt && !NON_SCORING_LINEUP_SLOTS.has(player.slotType.toUpperCase()) &&
      teams.has(teamCode(player.team)),
    ).map(({ id, rosterId, playerId, slotType }) => ({ id, rosterId, playerId, slotType })))
    const payload = { version: 1, gameId: game.id, scheduledAt, capturedAt: capturedAt.toISOString(),
      manifestHash: scope.manifestHash, period: scope.period, players }
    const data = { ...payload, digest: seasonContractHash(payload) }
    const id = seasonResourceId(scope.leagueId, action + ':' + game.id + ':' + scheduledAt)
    await tx.tournamentAuditLog.upsert({
      where: { id }, update: refresh ? { data } : {},
      create: { id, tournamentId: scope.tournamentId, action, targetType: 'league_period',
        actorType: 'system', targetId: scope.leagueId + ':' + scope.period, data },
    })
  }
}

export async function captureTournamentGameLineups(db: PrismaClient, scope: TournamentLineupPeriod, now: Date) {
  const end = Math.min(scope.endsAt.getTime(), now.getTime() + captureLeadMs)
  if (end <= Math.max(now.getTime(), scope.startsAt.getTime())) return
  await db.$transaction(async tx => {
    if (await lockAndCheckSeasonRecovery(tx, scope.tournamentId)) return
    await tx.$queryRaw`SELECT id FROM redraft_seasons WHERE id = ${scope.seasonId} FOR UPDATE`
    await writePregameLineups(tx, scope, now, false)
  })
}

/** NHL lineup saves can replace an early receipt until the scheduled start. */
export async function refreshNhlTournamentLineups(tx: Prisma.TransactionClient, scope: TournamentLineupPeriod) {
  if (scope.sport === 'NHL') await writePregameLineups(tx, scope, new Date(Date.now()), true)
}

/** A reschedule invalidates the old lock for scoring without rewriting the audit history. */
export async function readTournamentGameLineups(db: PrismaClient, scope: TournamentLineupPeriod): Promise<TournamentGameLineups> {
  const rows = await db.tournamentAuditLog.findMany({
    where: { tournamentId: scope.tournamentId, action: receiptAction(scope.sport), targetType: 'league_period', targetId: scope.leagueId + ':' + scope.period },
  })
  const schedule = new Map((await readSchedule(db, scope, scope.startsAt, scope.endsAt)).map(game => [game.id, game.startTime!.toISOString()]))
  const locks: TournamentGameLineups = new Map()
  for (const row of rows) {
    const { digest, ...payload } = row.data as { version: number; digest: string; gameId: string;
      capturedAt: string; manifestHash: string; period: number; scheduledAt: string; players: LineupPlayer[] }
    if (payload.version !== 1 || payload.manifestHash !== scope.manifestHash || payload.period !== scope.period ||
      !Array.isArray(payload.players) || !Number.isFinite(Date.parse(payload.capturedAt)) ||
      !Number.isFinite(Date.parse(payload.scheduledAt)) || Date.parse(payload.capturedAt) >= Date.parse(payload.scheduledAt) ||
      digest !== seasonContractHash(payload)) throw new Error('A tournament pregame lineup receipt needs review.')
    if (schedule.get(payload.gameId) === payload.scheduledAt) locks.set(payload.gameId, payload)
  }
  return locks
}


export function editableTournamentGameSport(league: { sport: string | null; lifecycleState: string; settings: unknown }) {
  const settings = league.settings as { seasonTournament?: { tournamentId?: string }; lineupSettings?: { lock?: string } } | null
  if (league.sport === 'MLB' && settings?.lineupSettings?.lock !== 'individual_game') return null
  return league.lifecycleState === 'in_season'
    ? tournamentGameLineupSport(league.sport ?? '', settings?.seasonTournament?.tournamentId ?? '')
    : null
}

/** Hold the same room lock as pregame capture, and validate the clock in the write transaction. */
export async function readTournamentGameLineupLocks(tx: Prisma.TransactionClient, scope: TournamentLineupPeriod, rosterId: string, now: Date) {
  const day = easternCalendarDay(now)
  if (!day || now < scope.startsAt || now >= scope.endsAt) return null
  // Eastern dates may span 23 or 25 hours. Filter the padded query by Eastern date.
  const startsAt = new Date(Math.max(day.getTime(), scope.startsAt.getTime()))
  const endsAt = new Date(Math.min(day.getTime() + 30 * 3_600_000, scope.endsAt.getTime()))
  const schedule = (await readSchedule(tx, scope, startsAt, endsAt))
    .filter(game => easternCalendarDay(game.startTime!)?.getTime() === day.getTime())
  if (!schedule.length) return null
  const names = await readDailyTeamNames(tx, scope.sport)
  const cutoff = Math.max(Date.now(), now.getTime()) + (scope.sport === 'MLB' ? captureLeadMs : 0)
  const lockedTeams = new Set(schedule.filter(game => game.startTime!.getTime() <= cutoff ||
    normalizeGameStatus(game.status) !== 'scheduled')
    .flatMap(game => [dailyTeamCode(scope.sport, game.homeTeam, names), dailyTeamCode(scope.sport, game.awayTeam, names)]))
  const players = await tx.redraftRosterPlayer.findMany({
    where: { rosterId, droppedAt: null }, select: { playerId: true, team: true },
  })
  return players.filter(player => {
    const team = dailyTeamCode(scope.sport, player.team, names)
    return !team || lockedTeams.has(team)
  }).map(player => player.playerId)
}
