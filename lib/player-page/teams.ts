import { proTeamKey } from '@/lib/draft-room/proTeamKey'
import { COPY_LEAGUE_MLB_TEAMS, COPY_LEAGUE_NBA_TEAMS, COPY_LEAGUE_NHL_TEAMS } from '@/lib/league/copyLeagueTeamTables'
import { getTeamInfo } from '@/lib/team-abbrev'

/**
 * Club names for the public player pages. Pure.
 *
 * Feeds spell a club several ways ("SAC", "Sacramento Kings", "sacramento kings"), so a game and a player
 * are only ever joined on `clubKey`. An unknown spelling is null, never a guess: a club we cannot name is a
 * page that says nothing about a game, which is better than a page about somebody else's game.
 */
const TABLES: Record<string, readonly { name: string }[]> = {
  NBA: COPY_LEAGUE_NBA_TEAMS,
  NHL: COPY_LEAGUE_NHL_TEAMS,
  MLB: COPY_LEAGUE_MLB_TEAMS,
}

export function clubKey(sport: string, team: string | null | undefined): string | null {
  if (!team) return null
  if (sport === 'NFL') return getTeamInfo(team)?.canonical ?? null
  return proTeamKey(sport, team)
}

/** "Philadelphia Eagles". Null for a club this sport does not have. */
export function clubName(sport: string, team: string | null | undefined): string | null {
  if (!team) return null
  if (sport === 'NFL') return getTeamInfo(team)?.fullName ?? null
  const key = proTeamKey(sport, team)
  if (!key) return null
  return TABLES[sport]?.find((t) => proTeamKey(sport, t.name) === key)?.name ?? null
}

/** Nicknames of two words; every other club's nickname is the last word of its name. */
const TWO_WORD = /(?:Trail Blazers|Red Wings|Maple Leafs|Golden Knights|Blue Jackets|Red Sox|White Sox|Blue Jays)$/

/** "Eagles", "76ers", "Trail Blazers". */
export function clubNickname(fullName: string): string {
  return TWO_WORD.exec(fullName)?.[0] ?? fullName.split(' ').pop() ?? fullName
}
