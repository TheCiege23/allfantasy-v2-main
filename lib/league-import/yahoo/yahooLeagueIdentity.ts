/**
 * When two Yahoo keys name the same league, and which team keys belong to which kind.
 *
 * Yahoo names a league `<game>.l.<number>`. The game is either Yahoo's number for one sport in one
 * season (`470.l.424242`) or the sport's own code, meaning "this season's" (`nfl.l.424242`). A league
 * imported through a Yahoo account is stored the first way, because that is how Yahoo answers. A PASTED
 * league can only be stored the second way: the pages a person copies carry the league's number and
 * nothing about the game.
 *
 * 🛑 SO ONE LEAGUE HAD TWO NAMES, and every "is this league already here?" lookup compares the name. A
 * manager who pasted a league and later connected Yahoo got the league a second time (production,
 * 2026-12-22), and a league mate who connected would have got a third.
 *
 * 🛑 THE NUMBER ALONE IS NOT THE LEAGUE. Yahoo hands the same numbers out again in every sport and every
 * season, so league 5 of 2026 and league 5 of 2027 are strangers. Nothing here compares numbers without
 * the sport and season beside them, and two DIFFERENT game numbers are never the same league.
 *
 * Pure.
 */

type YahooLeagueKeyParts = {
  /** Yahoo's game: a number for one sport in one season, or a sport's code. Lower case. */
  game: string
  /** The league's own number within that game. */
  number: string
  /** The game is Yahoo's numbered one, so the key means the same league for good. */
  dated: boolean
}

export function parseYahooLeagueKey(key: string | null | undefined): YahooLeagueKeyParts | null {
  const match = String(key ?? '').trim().match(/^([a-z]+|\d+)\.l\.(\d+)$/i)
  if (!match) return null
  const game = match[1]!.toLowerCase()
  return { game, number: match[2]!, dated: /^\d+$/.test(game) }
}

/** The undated spelling of a league of this sport: `NFL` + `424242` is `nfl.l.424242`. */
export function undatedYahooLeagueKey(sport: string, leagueNumber: string): string {
  return `${sport.trim().toLowerCase()}.l.${leagueNumber}`
}

/** `470.l.424242.t.7`: a team as Yahoo itself names it. */
export function isDatedYahooTeamKey(key: string | null | undefined): boolean {
  return /^\d+\.l\.\d+\.t\.\d+$/.test(String(key ?? '').trim())
}

/**
 * `nfl.l.424242.t.7`: a team as a PASTED league names it. The number is the team's place in the standings
 * on the day it was pasted, NOT Yahoo's number for the team, so it can never be turned into Yahoo's key by
 * swapping the game: see `matchYahooTeams`.
 */
export function isPastedYahooTeamKey(key: string | null | undefined): boolean {
  return /^[a-z]+\.l\.\d+\.t\.\d+$/i.test(String(key ?? '').trim())
}
