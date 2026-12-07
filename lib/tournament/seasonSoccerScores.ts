import 'server-only'
import type { PrismaClient } from '@prisma/client'
import { bridgeRosterIdsToGameLogIds } from '@/lib/redraft/rosterGameLogIdBridge'
import { dailyTeamCode, readDailyTeamNames } from '@/lib/redraft/dailyTeamIdentity'
import { normalizeSoccerGameStats } from '@/lib/scoring-runtime/soccerStatNormalization'
import { easternCalendarDay } from '@/lib/sports-data/easternGameDay'
import { isReplacedSoccerFixture, soccerFixtureKey } from '@/lib/sports-data/reconcileSoccerSeasonFixtures'
import { readRiScheduleWindow, type ScheduleGame } from '@/lib/sports-data/riScheduleCache'
import { coverageGameKey, readStatCoverage, statCoverageCorrectionsReady } from '@/lib/sports-data/statCoverage'
import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import type { CalendarCoverage } from './seasonCalendarCoverage'
import type { HistoricalPeriod, HistoricalPlayerState } from './seasonProviderScores'
import type { SeasonRules } from './seasonRules'

const source = 'rolling_insights_live'

export type SeasonSoccerCalendar = {
  competition: NonNullable<SeasonRules['soccerCompetition']>
  regularSeasonStartsAt: string
  regularSeasonEndsAt: string
  assignments: CalendarCoverage['assignments']
}

function postponedOrCanceled(game: ScheduleGame) {
  const status = normalizeGameStatus(game.status)
  return status === 'postponed' || status === 'cancelled'
}

function resolvePublishedMatch(gameId: string, byId: ReadonlyMap<string, ScheduleGame>) {
  let game = byId.get(gameId)
  if (!game) return undefined
  const pair = soccerFixtureKey(game)
  const seen = new Set<string>()
  while (isReplacedSoccerFixture(game)) {
    if (!pair || seen.has(game.gameId) || !game.replacedBy) return undefined
    seen.add(game.gameId)
    const replacement = byId.get(game.replacedBy)
    if (!replacement || soccerFixtureKey(replacement) !== pair) return undefined
    game = replacement
  }
  return game
}

export async function loadSeasonSoccerPeriod(
  db: PrismaClient,
  season: number,
  week: number,
  period: { players: HistoricalPlayerState[]; startsAt: Date; endsAt: Date; now: Date; minimumGames: number; soccer?: SeasonSoccerCalendar },
): Promise<HistoricalPeriod> {
  const { players, startsAt, endsAt, now, minimumGames, soccer } = period
  const blocked = { contributions: [], eligible: [], missingPlayerIds: [], correctionsReady: false, slateFinal: false, end: endsAt }
  if (!soccer || !Array.isArray(soccer.assignments) || soccer.assignments.filter(row => row.period === week).length !== minimumGames) return blocked
  const seasonStart = easternCalendarDay(new Date(soccer.regularSeasonStartsAt))
  const seasonEnd = easternCalendarDay(new Date(soccer.regularSeasonEndsAt))
  if (!seasonStart || !seasonEnd || seasonStart >= seasonEnd) return blocked

  const schedule = await readRiScheduleWindow(db, { sport: 'SOCCER', season,
    window: { start: seasonStart, end: new Date(seasonEnd.getTime() + 86_400_000) } })
  if (!schedule) return blocked
  const competition = schedule.filter(game => game.competition === soccer.competition && game.seasonType === 'regular')
  const byId = new Map(competition.map(game => [game.gameId, game]))
  if (byId.size !== competition.length || new Set(soccer.assignments.map(row => row.gameId)).size !== soccer.assignments.length) return blocked

  const inPeriod = (game: ScheduleGame) => {
    const start = game.startTime ? Date.parse(game.startTime) : NaN
    return start >= startsAt.getTime() && start < endsAt.getTime()
  }
  const resolved = soccer.assignments.map(binding => ({ ...binding, match: resolvePublishedMatch(binding.gameId, byId) }))
  if (resolved.some(row => row.period === week &&
    (!row.match || (!postponedOrCanceled(row.match) && !Number.isFinite(Date.parse(row.match.startTime ?? '')))))) return blocked
  const assignedIds = resolved.flatMap(row => row.match && !postponedOrCanceled(row.match) && inPeriod(row.match) ? [row.match.gameId] : [])
  const slate = competition.filter(game => !isReplacedSoccerFixture(game) && !postponedOrCanceled(game) && inPeriod(game))
  const expectedIds = new Set(assignedIds)
  // A scheduled match moved into this window must resolve back to a frozen fixture.
  if (!slate.length || expectedIds.size !== assignedIds.length || slate.length !== expectedIds.size ||
    slate.some(game => !expectedIds.has(game.gameId))) return blocked

  const [bridge, names, proofs] = await Promise.all([
    bridgeRosterIdsToGameLogIds(db, ['SOCCER'], [...new Set(players.map(player => player.playerId))]),
    readDailyTeamNames(db, 'SOCCER'),
    readStatCoverage(db, 'SOCCER', season, week, startsAt, endsAt),
  ])
  if (bridge.ambiguous.length) throw new Error('Tournament soccer boxes have an ambiguous player identity.')
  const team = (value: string | null | undefined) => dailyTeamCode('SOCCER', value, names)
  const rows = await db.playerGameStat.findMany({ where: { sportType: 'SOCCER', season, source,
    providerGameId: { in: [...expectedIds] }, playerId: { in: bridge.gameLogIds } } })
  const finalProofs = new Map(proofs.filter(proof =>
    proof.kind === 'game' && proof.source === source && proof.identitySpace === 'canonical',
  ).map(proof => [proof.periodId, { ...proof, players: new Set(proof.participantIds) }]))
  const correctionsReady = slate.every(game => {
    const proof = finalProofs.get(game.gameId)
    const kickoff = new Date(game.startTime!)
    const homeTeam = team(game.homeTeam), awayTeam = team(game.awayTeam)
    return !!proof && !!homeTeam && !!awayTeam && homeTeam !== awayTeam &&
      proof.startTime.getTime() === kickoff.getTime() &&
      proof.gameKeys.includes(coverageGameKey({ homeTeam, awayTeam, startTime: kickoff }, value => value)) &&
      statCoverageCorrectionsReady(proof, now)
  })
  const boxes = new Map<string, typeof rows>()
  for (const row of rows) {
    const id = bridge.rosterIdFor(row.playerId)
    const game = row.providerGameId && byId.get(row.providerGameId)
    const raw = row.normalizedStatMap as { gameStartTimeUtc?: string; seasonType?: string } | null
    // Soccer IDs can retain a date from before the move. Bind to the played kickoff in the box.
    if (!id || !game || raw?.seasonType !== 'regular' || Date.parse(raw.gameStartTimeUtc ?? '') !== Date.parse(game.startTime ?? '')) continue
    const key = JSON.stringify([id, game.gameId])
    boxes.set(key, [...(boxes.get(key) ?? []), row])
  }
  const missing = new Set<string>()
  const eligible: HistoricalPeriod['eligible'] = []
  const contributions: HistoricalPeriod['contributions'] = []
  const knownTeams = new Set(competition.flatMap(game => [team(game.homeTeam), team(game.awayTeam)]).filter(Boolean))
  for (const player of players) {
    const club = team(player.team)
    if (!knownTeams.has(club)) { missing.add(player.playerId); continue }
    const matches = slate.filter(game => club === team(game.homeTeam) || club === team(game.awayTeam))
    if (matches.length) eligible.push(player)
    for (const game of matches) {
      const box = boxes.get(JSON.stringify([player.playerId, game.gameId])) ?? []
      const row = box.length === 1 ? box[0] : undefined
      const stats = row && normalizeSoccerGameStats(row.normalizedStatMap).stats
      const receipt = finalProofs.get(game.gameId)
      if (!row || team(row.team) !== club || stats?.minutes_played == null || (receipt && !receipt.players.has(row.playerId))) {
        missing.add(player.playerId)
        continue
      }
      const gameStartsAt = Date.parse(game.startTime!)
      if (gameStartsAt <= now.getTime()) contributions.push({ player, stats, gameId: game.gameId, gameStartsAt })
    }
  }
  return { contributions, eligible, missingPlayerIds: [...missing], correctionsReady, end: endsAt,
    slateFinal: correctionsReady && now >= endsAt && slate.every(game => normalizeGameStatus(game.status) === 'final'),
  }
}
