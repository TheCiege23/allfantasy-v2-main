import type { RookieOrderTeam } from './rookieOrderEngine'

export type DecidedGame = { home: string; away: string; homeScore: number; awayScore: number }

const winPct = (t: RookieOrderTeam) => {
  const games = t.wins + t.losses + t.ties
  return games > 0 ? (t.wins + 0.5 * t.ties) / games : 0
}

/** Each team's win rate in the games the tied teams played against each other, or null when it cannot split them. */
function headToHead(tied: readonly RookieOrderTeam[], games: readonly DecidedGame[]): Map<string, number> | null {
  const row = new Map(tied.map((t) => [t.teamId, { points: 0, played: 0 }]))
  for (const game of games) {
    const home = row.get(game.home)
    const away = row.get(game.away)
    if (!home || !away) continue
    const result = game.homeScore > game.awayScore ? 1 : game.homeScore < game.awayScore ? 0 : 0.5
    home.played++
    away.played++
    home.points += result
    away.points += 1 - result
  }
  const rows = [...row.values()]
  // With three or more tied, a team that met the others more often would get an unfair comparison.
  if (!rows[0]?.played || rows.some((r) => r.played !== rows[0].played)) return null
  return new Map([...row].map(([id, r]) => [id, r.points / r.played]))
}

/**
 * The commissioner's standings order, WORST team first: record, then head-to-head among the teams that
 * are tied, then points for. The team that lost the matchup, or scored less, counts as worse.
 */
export function worstFirstByStandings(teams: readonly RookieOrderTeam[], games: readonly DecidedGame[]): RookieOrderTeam[] {
  const groups = new Map<number, RookieOrderTeam[]>()
  for (const team of teams) {
    const pct = winPct(team)
    groups.set(pct, [...(groups.get(pct) ?? []), team])
  }
  return [...groups.entries()].sort(([a], [b]) => a - b).flatMap(([, tied]) => {
    const versus = tied.length > 1 ? headToHead(tied, games) : null
    return tied.sort((a, b) =>
      (versus ? versus.get(a.teamId)! - versus.get(b.teamId)! : 0) ||
      a.pointsFor - b.pointsFor ||
      (a.teamId < b.teamId ? -1 : 1))
  })
}
