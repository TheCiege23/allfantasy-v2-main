import { rosterIdOf, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { sleeperTitlePath } from '@/lib/core-app/playoffBracketStatus'

/**
 * DOES THIS TEAM'S LINEUP MATTER THIS WEEK? — the gate on every lineup alert in the fantasy playoffs.
 *
 * Owner, 2026-12-19: "Notifications and push notifications should not go out unless the user's team is
 * actively playing this week in a playoff game. If the team is on a bye or in a consolation game, there is
 * no importance to them changing their live lineup." The alerts were reading the roster and nothing else,
 * so a first-round bye, a team knocked out last week and a toilet-bowl team were all told to fix a lineup.
 *
 *   regular_season  before the league's first playoff week — every lineup counts, as always.
 *   playing         a game on the TITLE PATH this week (`sleeperTitlePath`) → alert.
 *   bye             the team's next title-path game is in a LATER round → quiet.
 *   out             lost a title-path game, or never on it: consolation, toilet bowl, placement games,
 *                   missed the playoffs, or the season is over → quiet.
 *   unknown         nothing here can say (no bracket, no round type, two claimed teams) → alert, as before.
 *
 * ⚠ WHICH ROUND IS "THIS WEEK" COMES FROM THE LEAGUE'S SETTINGS, NOT FROM THE BRACKET'S FILL. A bye team's
 * round-2 game names it from the start; only the week tells you that round 2 is NEXT week. Sleeper's
 * `playoff_round_type`: 0 one week a round, 1 a two-week final, 2 two weeks a round — the reading
 * `decision-os/trade/importedPlayoffRules.ts` already uses.
 *
 * ⚠ THE STORED BRACKET CAN LAG A WEEK, SO A PENDING SEAT FAILS OPEN. Brackets are re-synced on import, not on
 * a schedule (measured 2026-12-19: 238 of 1,089 refreshed in 24h). If last week's game is still undecided in
 * storage, this week's seat it feeds is empty — so a team that played the feeder counts as PLAYING. Without
 * that, a stale bracket would silence a team in its semifinal, which is the one alert worth sending.
 *
 * ⚠ THE 3RD-PLACE GAME COUNTS AS PLAYING; EVERY OTHER PLACEMENT GAME (5th, 7th…) COUNTS AS "OUT". Owner,
 * 2026-12-19, asked whether a 3rd-place team should still be alerted: "Yes" — leagues pay for 3rd. The 3rd-place
 * game is the `p: 3` game, fed by the LOSERS of the semifinals, and it is played the week of the final.
 *
 * ⚠ SLEEPER LEAVES SOME FEEDER LINKS OUT, AND THE GAPS ARE FILLED BY COUNTING — see `inferredFeeders`.
 *
 * Pure.
 */
export type PlayoffStake = 'regular_season' | 'playing' | 'bye' | 'out' | 'unknown'

/** Quiet only on a positive reading. `unknown` and no reading at all keep the alert. */
export function playoffAlertAllowed(stake: PlayoffStake | null | undefined): boolean {
  return stake !== 'bye' && stake !== 'out'
}

/** The bracket round played in `week`, or null for an unknown round type. Past the final reads finalRound + 1. */
export function bracketRoundForWeek(week: number, startWeek: number, roundType: number, finalRound: number): number | null {
  const offset = week - startWeek
  if (offset < 0) return 0
  let round: number
  if (roundType === 0) round = offset + 1
  else if (roundType === 2) round = Math.floor(offset / 2) + 1
  else if (roundType === 1) round = offset + 1 <= finalRound ? offset + 1 : offset === finalRound ? finalRound : finalRound + 1
  else return null
  return Math.min(round, finalRound + 1)
}

const positiveInt = (value: unknown): number | null => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

export function playoffStakeForWeek(input: {
  week: number
  /** Sleeper `playoff_start_week`; 0 or missing is "no playoffs configured" → unknown. */
  playoffStartWeek: unknown
  /** Sleeper `playoff_round_type`; missing reads as 0, Sleeper's default. */
  roundType: unknown
  /** The winners bracket (`storedBracketGames`). */
  games: readonly SleeperBracketGame[]
  rosterId: number | null
}): PlayoffStake {
  const week = positiveInt(input.week)
  const start = positiveInt(input.playoffStartWeek)
  if (week == null || start == null) return 'unknown'
  if (week < start) return 'regular_season'
  const me = input.rosterId
  if (me == null) return 'unknown'
  const title = sleeperTitlePath(input.games)
  if (!title) return 'unknown'
  const { final } = title
  const inferred = inferredFeeders(input.games, title.path)
  const path = [...title.path, ...inferred.games]
  // A bracket with no team in it yet is not a reading — it says nothing about who is in.
  if (!path.some((g) => rosterIdOf(g.t1) != null || rosterIdOf(g.t2) != null)) return 'unknown'
  if (path.some((g) => positiveInt(g.r) == null)) return 'unknown'
  const finalRound = positiveInt(final.r)!
  const roundType = input.roundType == null || input.roundType === '' ? 0 : Number(input.roundType)
  const round = bracketRoundForWeek(week, start, roundType, finalRound)
  if (round == null) return 'unknown'
  if (round > finalRound) return 'out'

  const inGame = (g: SleeperBracketGame) => rosterIdOf(g.t1) === me || rosterIdOf(g.t2) === me
  const mine = path.filter(inGame)
  // The 3rd-place game, ahead of "lost a title-path game": everyone in it lost a semifinal.
  const third = input.games.filter((g) => g.p === 3 && g.r === round)
  const loserFeedsMe = (seat: unknown, from: SleeperBracketGame['t1_from']) =>
    rosterIdOf(seat) == null && from?.l != null &&
    mine.some((g) => g.m === from.l && rosterIdOf(g.w) !== me)
  if (third.some((g) => inGame(g) || loserFeedsMe(g.t1, g.t1_from) || loserFeedsMe(g.t2, g.t2_from))) return 'playing'
  if (mine.some((g) => rosterIdOf(g.w) != null && rosterIdOf(g.w) !== me)) return 'out'
  if (mine.some((g) => g.r === round)) return 'playing'
  // A seat this round fed by a game this team played and has not (as stored) lost — see the header.
  const feedsMe = (seat: unknown, from: SleeperBracketGame['t1_from']) =>
    rosterIdOf(seat) == null && from?.w != null &&
    mine.some((g) => g.m === from.w && (rosterIdOf(g.w) == null || rosterIdOf(g.w) === me))
  if (path.some((g) => g.r === round && (feedsMe(g.t1, g.t1_from) || feedsMe(g.t2, g.t2_from)))) return 'playing'
  // The same stale-bracket rule for a feeder found by counting, which carries no link to follow.
  if (inferred.games.some((g) => inGame(g) && rosterIdOf(g.w) == null && (g.r ?? 0) + 1 === round)) return 'playing'
  if (mine.some((g) => (g.r ?? 0) > round)) return 'bye'
  // An empty title-path seat that counting could not fill: the walk stopped short of the games before it,
  // so a team missing from the path may be playing in one of them (see `inferredFeeders`).
  if (inferred.unfilled > 0) return 'unknown'
  return 'out'
}

/**
 * 🛑 SLEEPER LEAVES SOME FEEDER LINKS OUT, AND THEN THE TITLE PATH STOPS SHORT. Measured on production
 * 2026-12-19, a 6-team `playoff_start_week: 15` league (8ae91ca1) stored round 2 as `{team1: 7, team2: null,
 * team2From: null}` — the bye team seated, the other seat empty, nothing saying which round-1 game fills it —
 * while its final and 3rd-place game DID carry `{w: 3}` / `{l: 3}`. Our importer keeps every link Sleeper
 * sends (`toPlainBracket`); these were never sent. `sleeperTitlePath` follows links, so round 1 never joined
 * the path, and both round-1 teams — PLAYING that week — read as "never on the title path → out".
 *
 * The gap is closed by COUNTING, and only when the count is unambiguous: if round R of the path has N empty
 * seats with no link, and round R − 1 holds exactly N undecided games that are not on the path, not a
 * placement game and not fed by a loser, those N games fill those N seats — in Sleeper's winners bracket
 * nothing else can. A round-(R − 1) game whose winner already sits in a round-R path game is on the path too.
 * Any other count is left alone and reported as `unfilled`, which the caller turns into `unknown` — the alert
 * still goes, because silencing a team that is playing is the one failure this gate must never have.
 */
function inferredFeeders(all: readonly SleeperBracketGame[], titlePath: readonly SleeperBracketGame[]): { games: SleeperBracketGame[]; unfilled: number } {
  const path = new Set(titlePath)
  const added: SleeperBracketGame[] = []
  const emptySeats = (g: SleeperBracketGame) =>
    (rosterIdOf(g.t1) == null && g.t1_from?.w == null ? 1 : 0) + (rosterIdOf(g.t2) == null && g.t2_from?.w == null ? 1 : 0)
  const fromLoser = (g: SleeperBracketGame) => g.t1_from?.l != null || g.t2_from?.l != null
  let unfilled = 0
  const rounds = [...new Set(titlePath.map((g) => g.r).filter((r): r is number => positiveInt(r) != null))].sort((a, b) => b - a)
  for (let i = 0; i < rounds.length; i++) {
    const round = rounds[i]!
    const here = [...path].filter((g) => g.r === round)
    const seats = here.reduce((n, g) => n + emptySeats(g), 0)
    const seated = new Set(here.flatMap((g) => [rosterIdOf(g.t1), rosterIdOf(g.t2)]).filter((id): id is number => id != null))
    const candidates = all.filter((g) => g.r === round - 1 && !path.has(g) && g.p == null && !fromLoser(g))
    const decidedIn = candidates.filter((g) => rosterIdOf(g.w) != null && seated.has(rosterIdOf(g.w)!))
    const pending = candidates.filter((g) => rosterIdOf(g.w) == null)
    if (seats === 0 && decidedIn.length === 0) continue
    if (seats !== pending.length || decidedIn.length + pending.length !== candidates.length) {
      unfilled += seats
      continue
    }
    for (const g of candidates) { path.add(g); added.push(g) }
    // A newly added round may itself have unlinked seats: look at it next.
    if (candidates.length > 0 && !rounds.includes(round - 1)) rounds.splice(i + 1, 0, round - 1)
  }
  return { games: added, unfilled }
}

