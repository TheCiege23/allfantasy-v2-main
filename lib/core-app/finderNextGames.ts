import { normalizeGameStatus } from '@/lib/sports/gameStatus'
import { dailyTeamCode, NOT_PLAYED, opponentLabel, selectDailyNextGames, type DailyGameRow } from './dailyNextGames'
import type { SectionState } from './leagueHome'
import type { PlayerCardDailySchedule, PlayerCardGame } from './playerCard'
import type { PlayerGame } from './playerGame'

/**
 * Player Finder's next games for the sports that play by DATE: NBA, NHL, MLB and college basketball.
 *
 * ⚠ THESE SPORTS HAVE NO USABLE WEEK NUMBER. Their feeds write week 0 on every row, so asking "his game in
 * week N", which is right for football, answered "no game on the schedule for DENVER NUGGETS in week 0" for
 * every basketball and hockey player while 740 of their games sat on file (measured 2026-12-30).
 *
 * The upcoming list is the league player card's own (`selectDailyNextGames`), so the two cards cannot
 * disagree. What this adds is the game being played right now, which is no longer one of his next games and
 * would otherwise vanish from the screen at tip-off.
 *
 * PURE. The rows come from finderNextGamesLoad.ts.
 */
export type FinderNextGames = PlayerCardDailySchedule & {
  /** The game his club is playing now. Null between games. */
  live: PlayerCardGame | null
}

/**
 * Soccer plays by date too and is NOT here: its players carry a club NUMBER ("12") where the schedule
 * carries a club name, so a game could not be matched to him without guessing.
 */
const DATED_SPORTS = new Set(['NBA', 'NHL', 'MLB', 'NCAAB'])

export function isDatedGamesSport(sport: string | null | undefined): boolean {
  return DATED_SPORTS.has(String(sport ?? '').trim().toUpperCase())
}

const HOUR = 3_600_000
/** After this long a game with no final score on file is over anyway. */
const LONGEST_GAME_MS: Record<string, number> = { NBA: 4 * HOUR, NHL: 4 * HOUR, MLB: 5 * HOUR, NCAAB: 4 * HOUR }
/** Rows of one game sit this close together whatever feed they came from. A second game that day does not. */
const SAME_GAME_MS = 2 * HOUR

function liveGame(rows: readonly DailyGameRow[], sport: string, club: string, now: Date): PlayerCardGame | null {
  const longest = LONGEST_GAME_MS[sport] ?? 4 * HOUR
  const started = rows
    .flatMap((r) => {
      const at = r.startTime?.getTime()
      if (at == null || !Number.isFinite(at)) return []
      const age = now.getTime() - at
      const status = normalizeGameStatus(r.status)
      if (age <= 0 || age > longest || status === 'cancelled' || status === 'postponed' || NOT_PLAYED.test(String(r.status ?? ''))) return []
      const home = dailyTeamCode(sport, r.homeTeam)
      const away = dailyTeamCode(sport, r.awayTeam)
      if (home === club && away !== club) return [{ row: r, at, home: true, opponent: r.awayTeam }]
      if (away === club && home !== club) return [{ row: r, at, home: false, opponent: r.homeTeam }]
      return []
    })
    .sort((a, b) => b.at - a.at)
  const latest = started[0]
  if (!latest) return null
  // One row per feed, and feeds refresh at different speeds: any of them calling it over settles it.
  const over = started.some((g) => latest.at - g.at <= SAME_GAME_MS && normalizeGameStatus(g.row.status) === 'final')
  if (over) return null
  return { startTime: new Date(latest.at).toISOString(), opponent: opponentLabel(sport, latest.opponent), home: latest.home }
}

/** His club's game now and its next ones. Null when we hold no club for him. */
export function selectFinderNextGames(
  rows: readonly DailyGameRow[],
  args: { sport: string; team: string | null | undefined; now: Date },
): FinderNextGames | null {
  const sport = args.sport.trim().toUpperCase()
  const club = dailyTeamCode(sport, args.team)
  if (!club) return null
  const { games, gamesThisWeek } = selectDailyNextGames(rows, { sport, team: args.team, now: args.now })
  return { kind: 'daily', games, gamesThisWeek, live: liveGame(rows, sport, club, args.now) }
}

/** The one game the rest of the card is about: the one on now, else the next. */
export function gameFromNextGames(
  next: SectionState<FinderNextGames>,
  week: { season: number; week: number } | null,
): SectionState<PlayerGame> {
  if (!next.available) return next
  const game = next.data.live ?? next.data.games[0]
  if (!game) return { available: false, reason: NO_DATED_GAME_REASON }
  return {
    available: true,
    data: {
      kickoff: game.startTime,
      opponent: game.opponent,
      home: game.home,
      // Carried for the shape only: these feeds store no real week, and no screen prints it for these sports.
      week: week?.week ?? 0,
      season: week?.season ?? new Date(game.startTime).getUTCFullYear(),
      preseason: false,
    },
  }
}

export const NO_CLUB_REASON = 'no team on file for him, so there is no game to find'
export const NO_DATED_GAME_REASON = 'no upcoming game is on file for his club'
