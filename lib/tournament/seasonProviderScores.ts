import 'server-only'
import type { PrismaClient } from '@prisma/client'
import { loadSeasonCfbdPeriod } from './seasonCfbdScores'
import { loadSeasonSoccerPeriod, type SeasonSoccerCalendar } from './seasonSoccerScores'
import { getDailySportNormalizer } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { normalizeNflTeam } from '@/lib/redraft/lineupLock'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { pickFreshestSourceRows } from '@/lib/scores/liveSourceSelection'
import { dailyTeamCode, readDailyTeamNames } from '@/lib/redraft/dailyTeamIdentity'
import { boxCertifiesNoContribution } from '@/lib/sports-data/gameBoxCoverage'
import { coverageGameKey, readStatCoverage, statCoverageCorrectionsReady } from '@/lib/sports-data/statCoverage'
import { mlbTournamentStatGroup } from './seasonMlbStats'
import type { TournamentGameLineups } from './seasonGameLineupEvidence'
import { MLB_OFFICIAL_SCORER_CORRECTION_HOURS } from '@/lib/scoring-runtime/mlbStatNormalization'

export type HistoricalPlayerState = {
  id: string; rosterId: string; playerId: string; sport: string; position: string
  team: string | null; slotType: string; droppedAt: string | null; playerName?: string
}
type HistoricalContribution = { player: HistoricalPlayerState; stats: Record<string, number>; gameId: string; gameStartsAt?: number }
export type HistoricalPeriod = {
  contributions: HistoricalContribution[]; eligible: HistoricalPlayerState[]; missingPlayerIds: string[]
  slateFinal: boolean; correctionsReady: boolean; end: Date
}

export async function loadHistoricalPeriod(db: PrismaClient, args: {
  leagueId: string; seasonId: string; sport: string; season: number; week: number
  frozenTournament: { players: HistoricalPlayerState[]; startsAt: Date; endsAt: Date; now: Date; minimumGames: number; gameLineups?: TournamentGameLineups; soccer?: SeasonSoccerCalendar }
}): Promise<HistoricalPeriod> {
  const { sport, season, week, frozenTournament: { players, startsAt, endsAt, now, minimumGames } } = args
  if (sport === 'SOCCER') return loadSeasonSoccerPeriod(db, season, week, args.frozenTournament)
  if (sport === 'NCAAF') return loadSeasonCfbdPeriod(db, season, args.frozenTournament)
  const normalize = getDailySportNormalizer(sport)
  const correctionObservationWaitMs = sport === 'MLB' ? MLB_OFFICIAL_SCORER_CORRECTION_HOURS * 3600_000 : undefined
  if (sport !== 'NFL' && !normalize) throw new Error('Unsupported tournament scoring sport.')
  const start = easternCalendarDay(startsAt)!
  const end = new Date(easternCalendarDay(new Date(endsAt.getTime() - 1))!.getTime() + 86_400_000)
  const teamNames = normalize ? await readDailyTeamNames(db, sport) : undefined
  const teamCode = (team: string | null | undefined) => sport === 'NFL' ? normalizeNflTeam(team) : dailyTeamCode(sport, team, teamNames)
  const games = await db.sportsGame.findMany({ where: { sport, ...(normalize
    ? { ...(sport === 'MLB' || sport === 'NCAAB' ? { season } : {}), startTime: { gte: start, lt: new Date(end.getTime() + 6 * 3600_000) } } : { season, week }) } })
  const scheduled = args.frozenTournament.gameLineups
    ? games.filter(game => game.source === 'rolling_insights' && game.season === season)
    : pickFreshestSourceRows(games.map(game => ({ ...game, week, season })))
  const isDeferred = (status: string | null) => normalizeGameStatus(status) === 'cancelled' || /postpon/i.test(status ?? '')
  const deferredIds = new Set(scheduled.filter(game => isDeferred(game.status)).map(game => game.externalId))
  // A regular MLB game postponed after publication still accounts for its original calendar slot.
  const deferredFromPeriod = sport === 'MLB' ? new Set(scheduled.filter(game =>
    game.seasonType === 'regular' && game.startTime && game.startTime >= startsAt && game.startTime < endsAt && isDeferred(game.status),
  ).map(game => game.externalId)).size : 0
  const slate = scheduled.filter(game => {
    if (!game.startTime || game.startTime < startsAt || game.startTime >= endsAt
      || isDeferred(game.status)
      || (game.seasonType && /pre|post|playoff/i.test(game.seasonType))) return false
    return now >= endsAt || (game.startTime <= now && normalizeGameStatus(game.status) === 'final')
  })
  const playerById = new Map(players.map(player => [player.id, player]))
  const lineups = args.frozenTournament.gameLineups
  const lockedPlayers = new Map<string, HistoricalPlayerState[]>()
  if (lineups) for (const game of slate) {
    const lock = lineups.get(game.id)
    if (!lock || lock.scheduledAt !== game.startTime!.toISOString()) continue
    lockedPlayers.set(game.id, lock.players.map(entry => {
      const player = playerById.get(entry.id)
      if (!player || player.playerId !== entry.playerId || player.rosterId !== entry.rosterId) {
        throw new Error('A tournament game lineup refers to an unknown roster player.')
      }
      return { ...player, slotType: entry.slotType }
    }))
  }
  const playersFor = (gameId: string) => lineups ? lockedPlayers.get(gameId) ?? [] : players
  const allGamesLocked = !lineups || lockedPlayers.size === slate.length
  const expected = new Map<string, { player: HistoricalPlayerState; game: typeof slate[number] }>()
  const eligible = new Map<string, HistoricalPlayerState>()
  for (const game of slate) for (const player of playersFor(game.id)) {
    const team = teamCode(player.team)
    if (team === teamCode(game.homeTeam) || team === teamCode(game.awayTeam)) {
      expected.set([game.id, player.rosterId, player.playerId].join(':'), { player, game })
      eligible.set([player.rosterId, player.playerId].join(':'), player)
    }
  }
  const contributions: HistoricalContribution[] = []
  const missing = new Set((lineups ? [...lockedPlayers.values()].flat() : players).filter(player => !teamCode(player.team)).map(player => player.playerId))
  let correctionsReady = false
  if (!normalize) {
    const ids = [...new Set([...eligible.values()].map(player => player.playerId))]
    const rows = await db.playerWeeklyScore.findMany({ where: { sport, season, week, playerId: { in: ids } } })
    const statsByPlayer = new Map(rows.map(row => [row.playerId, row.stats]))
    for (const player of eligible.values()) {
      const stats = statsByPlayer.get(player.playerId)
      if (stats && typeof stats === 'object' && !Array.isArray(stats) && Object.keys(stats).length) {
        contributions.push({ player, stats: stats as Record<string, number>, gameId: 'week:' + week })
      } else {
        missing.add(player.playerId)
      }
    }
  } else {
    const proofs = await readStatCoverage(db, sport, season, week, start, end)
    const covered = new Set<string>()
    const bridge = await bridgeRosterIdsToGameLogIds(db, [sport], [...new Set(players.map(player => player.playerId))])
    if (bridge.ambiguous.length) throw new Error('Tournament game stats have an ambiguous player identity.')
    const rows = await db.playerGameStat.findMany({ where: { sportType: sport, ...(sport === 'MLB' || sport === 'NCAAB' ? { season } : {}), playerId: { in: bridge.gameLogIds }, gameDate: { gte: start, lt: end } } })
    if (sport === 'MLB') {
      // A rainout can retain its original game ID and leave a dated box row behind when the schedule moves.
      const idsStillInPeriod = new Set(games.filter(game => game.startTime && game.startTime >= startsAt
        && game.startTime < endsAt && !isDeferred(game.status)).map(game => game.externalId))
      const outsideIds = [...new Set(rows.map(row => row.providerGameId || row.gameId)
        .filter(id => !idsStillInPeriod.has(id) && !deferredIds.has(id)))]
      if (outsideIds.length) {
        const changedSchedule = await db.sportsGame.findMany({
          where: { sport, season, externalId: { in: outsideIds }, ...(lineups ? { source: 'rolling_insights' } : {}) },
          select: { externalId: true, startTime: true, status: true },
        })
        for (const game of changedSchedule) {
          if (isDeferred(game.status) || (game.startTime && (game.startTime < startsAt || game.startTime >= endsAt))) {
            deferredIds.add(game.externalId)
          }
        }
      }
    }
    for (const row of rows) {
      const raw = row.normalizedStatMap as Record<string, unknown> | null
      if (raw?.seasonType === 'pre' || raw?.seasonType === 'post') continue
      const gameId = row.providerGameId || row.gameId
      const exact = slate.filter(game => game.externalId === gameId || game.externalId === row.gameId)
      if (exact.length === 0 && (deferredIds.has(gameId) || deferredIds.has(row.gameId))) continue
      const candidates = exact.length ? exact : slate.filter(game =>
        row.gameDate && easternCalendarDay(game.startTime!)?.getTime() === row.gameDate.getTime()
          && [teamCode(game.homeTeam), teamCode(game.awayTeam)].includes(teamCode(row.team)))
      const measured = typeof raw?.gameStartTimeUtc === 'string' ? Date.parse(raw.gameStartTimeUtc) : NaN
      if (Number.isFinite(measured) && (measured < startsAt.getTime() || measured >= endsAt.getTime())) continue
      const matching = Number.isFinite(measured) ? candidates.filter(candidate => candidate.startTime!.getTime() === measured) : candidates
      const game = matching.length === 1 ? matching[0] : undefined
      const kickoff = game?.startTime?.getTime() ?? null
      if (!game && now < endsAt) continue
      if (!game || kickoff === null) throw new Error('A tournament game stat could not be matched to its kickoff.')
      const rosterPlayerId = bridge.rosterIdFor(row.playerId)
      for (const player of playersFor(game.id).filter(player => player.playerId === rosterPlayerId)) {
        if (sport === 'MLB' && raw?.group !== mlbTournamentStatGroup(player.slotType)) continue
        const key = [game.id, player.rosterId, player.playerId].join(':')
        expected.set(key, { player, game })
        const stats = normalize(raw ?? {}).stats
        if (!Object.keys(stats).length) { missing.add(player.playerId); continue }
        covered.add(key)
        eligible.set([player.rosterId, player.playerId].join(':'), player)
        contributions.push({ player, stats, gameId: game.id, gameStartsAt: kickoff })
      }
    }
    const boxes = proofs.filter(proof => proof.kind === 'game' && proof.identitySpace === 'canonical' && proof.source === 'rolling_insights_live')
    const canonicalByRoster = new Map<string, string>()
    if (sport !== 'MLB' && boxes.length) for (const row of await db.playerIdentityMap.findMany({ where: { sport, id: { in: bridge.gameLogIds } }, select: { id: true } })) {
      const rosterId = bridge.rosterIdFor(row.id)
      if (rosterId) canonicalByRoster.set(rosterId, row.id)
    }
    for (const [key, { player, game }] of expected) {
      if (covered.has(key)) continue
      // MLB and college basketball need explicit coverage for each expected player.
      if (sport === 'MLB' || sport === 'NCAAB') { missing.add(player.playerId); continue }
      const canonicalId = canonicalByRoster.get(player.playerId)
      if (!canonicalId || boxes.filter(proof => boxCertifiesNoContribution({ sport: proof.sport, providerGameId: proof.periodId,
        season: proof.season, startTime: proof.startTime, homeTeam: proof.teams[0]!, awayTeam: proof.teams[1]!, participantIds: proof.participantIds },
      game, canonicalId, teamCode)).length !== 1) missing.add(player.playerId)
    }
    const correctionGames = lineups ? slate : [...new Map([...expected.values()].map(({ game }) => [game.id, game])).values()]
    correctionsReady = correctionGames.every(game => boxes.some(proof => proof.startTime.getTime() === game.startTime!.getTime()
      && proof.gameKeys.some(key => {
        try { const [home, away, time] = JSON.parse(key); return JSON.stringify([teamCode(home), teamCode(away), time]) === coverageGameKey(game, teamCode) }
        catch { return false }
      }) && statCoverageCorrectionsReady(proof, now, correctionObservationWaitMs)))
  }
  return { contributions, eligible: [...eligible.values()], missingPlayerIds: [...missing], end, correctionsReady,
    slateFinal: allGamesLocked && correctionsReady && (sport !== 'MLB' || slate.length > 0) && slate.length + deferredFromPeriod >= minimumGames && slate.every(game => normalizeGameStatus(game.status) === 'final')
      && Math.max(...slate.map(game => game.startTime!.getTime())) + 12 * 3600_000 <= now.getTime() && endsAt <= now }
}
