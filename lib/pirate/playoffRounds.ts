import type { Prisma } from '@prisma/client'
import { CHAMPIONSHIP_ROUND_WHERE, playoffRoundWeeks, readChampionshipLength } from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths, readStoredPlayoffSeries } from '@/lib/playoff-runtime/playoffSeries'

type RoundsDb = Prisma.TransactionClient

type PlayoffGame = {
  homeRosterId: string | null
  awayRosterId: string | null
  status: string
  winnerRosterId: string | null
  metadata: unknown
}

type PiratePlayoffRound = { roundNumber: number; weeks: number[]; games: PlayoffGame[] }

type PiratePlayoffSeason = { id: string; playoffStartWeek: number; totalWeeks: number }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The title rounds in order, with the weeks each is played over. Before the bracket is drawn they carry no games. */
export async function readPiratePlayoffRounds(season: PiratePlayoffSeason, db: RoundsDb): Promise<PiratePlayoffRound[]> {
  const [owner, drawn] = await Promise.all([
    db.redraftSeason.findUnique({
      where: { id: season.id }, select: { league: { select: { playoffWeeksPerRound: true, settings: true } } },
    }),
    db.redraftPlayoffRound.findMany({
      where: { seasonId: season.id, roundNumber: CHAMPIONSHIP_ROUND_WHERE },
      orderBy: { roundNumber: 'asc' },
      select: { roundNumber: true, matchups: {
        select: { homeRosterId: true, awayRosterId: true, status: true, winnerRosterId: true, metadata: true },
      } },
    }),
  ])
  const settings = owner?.league?.settings
  const weeksOf = (roundNumber: number, finalRoundNumber: number | null) => playoffRoundWeeks({
    playoffStartWeek: season.playoffStartWeek, roundNumber, finalRoundNumber,
    weeksPerRound: owner?.league?.playoffWeeksPerRound,
    championshipLength: readChampionshipLength(settings), seriesLengths: readPlayoffSeriesLengths(settings),
  })
  if (drawn.length) {
    const last = drawn[drawn.length - 1].roundNumber
    return drawn.map((round) => ({ roundNumber: round.roundNumber, weeks: weeksOf(round.roundNumber, last), games: round.matchups }))
  }
  const planned: PiratePlayoffRound[] = []
  for (let roundNumber = 1; ; roundNumber += 1) {
    const weeks = weeksOf(roundNumber, null)
    if (weeks[0] > season.totalWeeks) return planned
    planned.push({ roundNumber, weeks, games: [] })
  }
}

function isDecided(game: PlayoffGame): boolean {
  return game.status === 'final' || Boolean(game.winnerRosterId)
}

function hasSealed(game: PlayoffGame, week: number): boolean {
  const sealed = record(record(game.metadata).live).sealedWeeks
  return Array.isArray(sealed) && sealed.includes(week)
}

/**
 * The playoff week managers can act on now.
 *
 * 🛑 THE STORED WEEK MOVES TO THE NEXT ROUND AT THAT ROUND'S FIRST KICKOFF (`scoreActivePlayoffRound`), which is
 * the moment locks close. Read as it stands, locks never opened for any playoff week after the first. So a round
 * whose games are all decided opens the next round, and a finished week inside a longer round opens the week after
 * it: the regular season's rule, where a week is over when its games are final.
 */
export function openPiratePlayoffWeek(currentWeek: number, rounds: PiratePlayoffRound[]): number {
  const index = rounds.findIndex((round) => round.weeks.includes(currentWeek))
  if (index < 0) return currentWeek
  const { weeks, games } = rounds[index]
  const played = games.filter((game) => game.homeRosterId && game.awayRosterId && game.status !== 'bye')
  if (!played.length) return currentWeek
  if (played.every(isDecided)) return rounds[index + 1]?.weeks[0] ?? currentWeek
  const midRound = currentWeek < weeks[weeks.length - 1]
  return midRound && played.every((game) => isDecided(game) || hasSealed(game, currentWeek)) ? currentWeek + 1 : currentWeek
}

/** A best-of series is won on games, so the team that took it can have scored fewer points. */
export function piratePlayoffResult(game: { homeScore: number | null; awayScore: number | null; metadata: unknown }) {
  const series = readStoredPlayoffSeries(game.metadata)
  return series?.winnerRosterId
    ? { homeScore: series.homeWins, awayScore: series.awayWins, decidedWeek: series.clinchedWeek }
    : { homeScore: game.homeScore, awayScore: game.awayScore, decidedWeek: null }
}
